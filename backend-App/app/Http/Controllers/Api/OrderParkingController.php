<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\ParkingTicket;
use App\Models\Store;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Parkir yang ikut ditagih di bon (langsung dari kasir).
 * Dipakai bila kendaraan menyusul setelah pesanan dibuat — mis. teman
 * datang belakangan ke meja yang sama. Hanya untuk bon yang belum lunas,
 * karena biayanya ditambahkan ke tagihan.
 */
class OrderParkingController extends Controller
{
    public function store(Request $request, Order $order)
    {
        $validated = $request->validate([
            'vehicles' => 'required|array|min:1|max:30',
            'vehicles.*.vehicle_type' => 'required|in:motor,mobil',
            'vehicles.*.is_ojol' => 'nullable|boolean',
            'vehicles.*.plate_number' => 'nullable|string|max:20',
        ]);

        if ($error = $this->guard($request, $order)) {
            return $error;
        }

        $store = Store::findOrFail($order->store_id);
        if (!$store->hasFeature('parking')) {
            return response()->json(['message' => 'Fitur parkir tidak aktif di toko ini.'], 422);
        }

        DB::transaction(function () use ($validated, $order, $store, $request) {
            $added = 0;
            foreach ($validated['vehicles'] as $vehicle) {
                $ticket = ParkingTicket::issue($store, $request->user()->id, $vehicle + [
                    'order_id' => $order->id,
                    'table_id' => $order->table_id,
                ]);
                $added += $ticket->fee;
            }
            $this->adjust($order, $added);
        });

        return response()->json($order->fresh(['parkingTickets', 'payments']), 201);
    }

    public function destroy(Request $request, Order $order, ParkingTicket $ticket)
    {
        if ($ticket->order_id !== $order->id) {
            return response()->json(['message' => 'Karcis bukan milik bon ini.'], 404);
        }
        if ($error = $this->guard($request, $order)) {
            return $error;
        }

        DB::transaction(function () use ($order, $ticket) {
            $fee = (int) $ticket->fee;
            $ticket->delete();
            $this->adjust($order, -$fee);
        });

        return response()->json($order->fresh(['parkingTickets', 'payments']));
    }

    private function guard(Request $request, Order $order)
    {
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        if ($order->status === 'cancelled') {
            return response()->json(['message' => 'Bon ini sudah dibatalkan.'], 422);
        }
        if ($order->payment_status === 'paid') {
            return response()->json([
                'message' => 'Bon sudah lunas. Kendaraan baru dicetak lewat menu Parkir (dibayar terpisah).',
            ], 422);
        }
        return null;
    }

    private function adjust(Order $order, int $delta): void
    {
        if ($delta === 0) {
            return;
        }
        $order->parking_fee = max(0, (int) $order->parking_fee + $delta);
        $order->total = (float) $order->total + $delta;
        $order->save();
    }
}
