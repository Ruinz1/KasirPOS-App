<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ParkingTicket;
use App\Models\Store;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class ParkingTicketController extends Controller
{
    /**
     * Daftar karcis parkir (default: yang masih aktif/belum keluar).
     */
    public function index(Request $request)
    {
        $user = $request->user();
        $query = ParkingTicket::query();

        if ($request->has('store_id') && $user->role === 'admin') {
            $query->where('store_id', $request->store_id);
        } elseif ($user->store_id) {
            $query->where('store_id', $user->store_id);
        }

        if ($request->has('status')) {
            $query->where('status', $request->status);
        } else {
            $query->where('status', 'active');
        }

        $tickets = $query
            ->with(['table:id,table_number', 'order:id,daily_number,customer_name,payment_status'])
            ->orderBy('created_at', 'desc')
            ->get();

        return response()->json($tickets);
    }

    /**
     * Cetak karcis parkir baru (kendaraan masuk).
     */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'vehicle_type' => 'required|in:motor,mobil',
            'is_ojol' => 'nullable|boolean',
            'plate_number' => 'nullable|string|max:20',
        ]);

        $user = $request->user();
        $storeId = $user->store_id;

        if (!$storeId) {
            return response()->json(['message' => 'Toko belum dikonfigurasi'], 404);
        }

        $store = Store::findOrFail($storeId);

        DB::beginTransaction();
        try {
            $ticket = ParkingTicket::issue($store, $user->id, $validated);

            DB::commit();

            $ticket->load('checkedInBy');
            return response()->json($ticket, 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal membuat karcis parkir',
                'error' => $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Kendaraan keluar / karcis dibayar & selesai.
     */
    public function checkout(Request $request, ParkingTicket $parkingTicket)
    {
        if ($parkingTicket->status === 'checked_out') {
            return response()->json(['message' => 'Karcis ini sudah diselesaikan'], 422);
        }

        $parkingTicket->status = 'checked_out';
        $parkingTicket->checked_out_by = $request->user()->id;
        $parkingTicket->checked_out_at = now();
        $parkingTicket->save();

        return response()->json($parkingTicket);
    }

    /**
     * Statistik parkir harian (jumlah tiket & total pendapatan).
     */
    public function statistics(Request $request)
    {
        $user = $request->user();
        $query = ParkingTicket::query();

        if ($request->has('store_id') && $user->role === 'admin') {
            $query->where('store_id', $request->store_id);
        } elseif ($user->store_id) {
            $query->where('store_id', $user->store_id);
        }

        $date = $request->get('date', now()->toDateString());
        $query->whereDate('created_at', $date);

        $tickets = $query->get();

        return response()->json([
            'date' => $date,
            'total_tickets' => $tickets->count(),
            'total_motor' => $tickets->where('vehicle_type', 'motor')->count(),
            'total_mobil' => $tickets->where('vehicle_type', 'mobil')->count(),
            'total_revenue' => $tickets->where('status', 'checked_out')->sum('fee'),
            'total_ojol' => $tickets->where('is_ojol', true)->count(),
            // Parkir yang ikut ditagih di bon kasir (bukan karcis terpisah)
            'total_from_orders' => $tickets->whereNotNull('order_id')->count(),
            'active_now' => $tickets->where('status', 'active')->count(),
        ]);
    }
}
