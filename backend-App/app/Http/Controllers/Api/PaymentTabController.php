<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Order;
use Illuminate\Http\Request;

/**
 * Tab Pembayaran — layar khusus pelunasan.
 *
 * Berbeda dari halaman Kasir (yang fokus membuat pesanan baru), layar ini
 * fokus pada pesanan yang SUDAH ada: melihat mana yang belum lunas, mana yang
 * punya tambahan belum dibayar, lalu melunasinya atau menambah pesanan.
 *
 * Endpoint ini sengaja terpisah dari OrderController@index yang serbaguna &
 * berat: di sini datanya dibatasi hari ini + kolom yang benar-benar dipakai,
 * supaya layar ini ringan walau sering dibuka saat jam ramai.
 */
class PaymentTabController extends Controller
{
    /**
     * Daftar pesanan hari ini beserta status bayarnya.
     *
     * Status yang dikirim ke frontend per pesanan:
     *   - unpaid      : pesanan pokok belum dibayar
     *   - addon_due   : pokok sudah dibayar, TAPI ada tambahan yang belum dibayar
     *   - paid        : pokok & semua tambahan sudah lunas
     */
    public function index(Request $request)
    {
        $user = $request->user();
        $storeId = $request->input('store_id', $user->store_id);

        if ($user->role === 'admin' && $request->filled('store_id')) {
            $storeId = $request->input('store_id');
        }

        // Rentang tanggal ditulis sebagai rentang (bukan whereDate) agar bisa
        // memakai index orders_store_status_created_idx.
        $orders = Order::with([
                'items.menuItem:id,name,price,category,kitchen_category_id',
                'items.menuItem.kitchenCategory:id,name,color,sort_order',
                'batches.items.menuItem:id,name,price,category,kitchen_category_id',
                'table:id,table_number,capacity',
                'user:id,name',
            ])
            ->where('store_id', $storeId)
            ->where('status', 'completed')
            ->where('created_at', '>=', today())
            ->where('created_at', '<', today()->copy()->addDay())
            ->orderBy('created_at', 'desc')
            ->get();

        $payload = $orders->map(function (Order $order) {
            $batches = $order->batches ?? collect();
            $unpaidBatches = $batches->where('payment_status', 'pending');

            $orderPaid = $order->payment_status === 'paid';
            $status = !$orderPaid
                ? 'unpaid'
                : ($unpaidBatches->isNotEmpty() ? 'addon_due' : 'paid');

            // Sisa tagihan = pokok (bila belum bayar) + semua tambahan belum bayar.
            $outstanding = 0.0;
            if (!$orderPaid) {
                $outstanding += (float) $order->total;
            }
            foreach ($unpaidBatches as $b) {
                $outstanding += (float) ($b->total ?: $b->subtotal);
            }

            return [
                'id' => $order->id,
                'daily_number' => $order->daily_number,
                'customer_name' => $order->customer_name,
                'order_type' => $order->order_type,
                'table' => $order->table,
                'created_at' => $order->created_at,
                'total' => (float) $order->total,
                'subtotal' => (float) $order->subtotal,
                'discount_amount' => (float) $order->discount_amount,
                'promo_discount' => (float) $order->promo_discount,
                // Dipakai nota: rincian pajak & kembalian
                'tax_amount' => (float) $order->tax_amount,
                'tax_percentage' => (float) $order->tax_percentage,
                'tax_inclusive' => (bool) $order->tax_inclusive,
                'paid_amount' => (float) $order->paid_amount,
                'change_amount' => (float) $order->change_amount,
                'parking_fee' => (int) $order->parking_fee,
                'delivery_fee' => (int) $order->delivery_fee,
                'cashier_name' => $order->user?->name,
                'payment_status' => $order->payment_status,
                'payment_method' => $order->payment_method,
                'queue_status' => $order->queue_status,
                'items' => $order->items,
                'batches' => $batches->values(),
                // Ringkasan siap pakai untuk UI, supaya frontend tidak perlu
                // menghitung ulang aturan yang sama di beberapa tempat.
                'pay_state' => $status,
                'outstanding' => round($outstanding),
                'unpaid_batch_count' => $unpaidBatches->count(),
            ];
        });

        return response()->json([
            'orders' => $payload,
            'summary' => [
                'unpaid' => $payload->where('pay_state', 'unpaid')->count(),
                'addon_due' => $payload->where('pay_state', 'addon_due')->count(),
                'paid' => $payload->where('pay_state', 'paid')->count(),
                'outstanding_total' => round($payload->sum('outstanding')),
            ],
        ]);
    }
}
