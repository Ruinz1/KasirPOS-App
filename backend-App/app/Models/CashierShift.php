<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

use App\Traits\BelongsToStore;
use App\Models\OrderItemBatch;

class CashierShift extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'user_id',
        'store_id',
        'opened_at',
        'closed_at',
        'opening_cash',
        'closing_cash',
        'expected_cash',
        'cash_sales',
        'cash_change',
        'qris_sales',
        'card_sales',
        'discrepancy',
        'total_transactions',
        'total_revenue',
        'notes_open',
        'notes_close',
        'adjustments',
        'status',
    ];

    protected $casts = [
        'opened_at' => 'datetime',
        'closed_at' => 'datetime',
        'opening_cash' => 'decimal:2',
        'closing_cash' => 'decimal:2',
        'expected_cash' => 'decimal:2',
        'cash_sales' => 'decimal:2',
        'cash_change' => 'decimal:2',
        'qris_sales' => 'decimal:2',
        'card_sales' => 'decimal:2',
        'discrepancy' => 'decimal:2',
        'total_revenue' => 'decimal:2',
        'adjustments' => 'array',
    ];

    /**
     * Get the user (kasir) who owns this shift
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * Get the daily shopping records associated with this shift
     */
    public function dailyShoppings(): \Illuminate\Database\Eloquent\Relations\HasMany
    {
        return $this->hasMany(DailyShopping::class);
    }

    /**
     * Scope: only open shifts
     */
    public function scopeOpen($query)
    {
        return $query->where('status', 'open');
    }

    /**
     * Scope: only closed shifts
     */
    public function scopeClosed($query)
    {
        return $query->where('status', 'closed');
    }

    /**
     * Calculate shift data from orders made during this shift period.
     * This considers orders by the same user, same store, between opened_at and now/closed_at.
     */
    public function calculateShiftData(): array
    {
        $endTime = $this->closed_at ?? now();

        // Get all completed orders during this shift, by this user, in this store
        $orders = Order::withoutGlobalScope('store')
            ->where('store_id', $this->store_id)
            ->where('user_id', $this->user_id)
            ->where('status', 'completed')
            ->where('created_at', '>=', $this->opened_at)
            ->where('created_at', '<=', $endTime)
            ->get();

        $totalTransactions = $orders->count();
        $totalRevenue = $orders->sum('total');

        // Tagihan tambahan dibayar terpisah dengan metodenya sendiri, jadi nilainya
        // dikeluarkan dari total order agar tidak terhitung dua kali di metode induk.
        // Yang dikeluarkan harus nilai TERTAGIH batch (subtotal + pajak), sebab
        // $order->total juga sudah termasuk pajak batch tersebut.
        // Batch yang ikut dibayar per orang sudah terhitung di order_payments.
        $batches = OrderItemBatch::whereIn('order_id', $orders->pluck('id'))
            ->where('paid_via_split', false)
            ->get();
        $batchBilled = fn ($batch) => (float) ($batch->total ?: $batch->subtotal);
        $batchBilledByOrder = $batches->groupBy('order_id')->map(
            fn ($rows) => $rows->sum($batchBilled)
        );
        $orderBaseTotal = fn ($order) => (float) $order->total
            - (float) ($batchBilledByOrder[$order->id] ?? 0);

        $paidBatches = $batches->where('payment_status', 'paid');
        $batchSalesBy = fn ($method) => $paidBatches->where('payment_method', $method)->sum($batchBilled);

        // Uang per metode bayar dari tagihan induk tiap order. Order::paymentBreakdown
        // menangani bayar biasa, split 2 metode, dan bayar per orang (order_payments).
        // Split 2 metode dulu menghitung metode pertama sebesar total penuh sehingga
        // bagian metode kedua terhitung dua kali — sekarang metode pertama = sisa.
        $orders->loadMissing('payments');
        $salesBy = ['cash' => 0.0, 'qris' => 0.0, 'card' => 0.0];
        foreach ($orders as $order) {
            // Bayar nanti tanpa pembayaran apa pun dihitung di paylater
            if (!$order->payment_method && $order->payments->isEmpty()) {
                continue;
            }
            foreach ($order->paymentBreakdown($orderBaseTotal($order)) as $method => $amount) {
                if (isset($salesBy[$method])) {
                    $salesBy[$method] += $amount;
                }
            }
        }

        $cashOrders = $orders->where('payment_method', 'cash');
        $cashSales = $salesBy['cash'] + $batchSalesBy('cash');

        // Cash change: kembalian dari pembayaran cash (order induk + tambahan tunai).
        // Bayar per orang menyimpan kembalian per orang & nilai bon sudah bersih (change_amount 0).
        $cashChange = $cashOrders->sum('change_amount')
            + $paidBatches->where('payment_method', 'cash')->sum('change_amount');

        $qrisSales = $salesBy['qris'] + $batchSalesBy('qris');
        $cardSales = $salesBy['card'] + $batchSalesBy('card');

        // Paylater sales (payment_method is null or payment_status is pending)
        // Paylater: order induk belum dibayar + tagihan tambahan yang belum dibayar
        // (bon yang baru dibayar sebagian per orang: hanya sisanya yang paylater)
        $paylaterSales = $orders->whereNull('payment_method')
                ->sum(fn ($o) => max(0, $orderBaseTotal($o) - (float) $o->payments->sum('amount')))
            + $batches->where('payment_status', 'pending')->sum($batchBilled);

        // Daily Shopping (belanja) expenses associated with this shift
        $shoppingExpenses = DailyShopping::where('cashier_shift_id', $this->id)
            ->orWhere(function ($query) use ($endTime) {
                $query->whereNull('cashier_shift_id')
                    ->where('store_id', $this->store_id)
                    ->where('user_id', $this->user_id)
                    ->where('created_at', '>=', $this->opened_at)
                    ->where('created_at', '<=', $endTime);
            })
            ->sum('total_price');

        // Expected cash = opening + cash received - change given - shopping expenses
        $expectedCash = $this->opening_cash + $cashSales - $cashChange - $shoppingExpenses;

        return [
            'total_transactions' => $totalTransactions,
            'total_revenue' => $totalRevenue,
            'cash_sales' => $cashSales,
            'cash_change' => $cashChange,
            'qris_sales' => $qrisSales,
            'card_sales' => $cardSales,
            'paylater_sales' => $paylaterSales,
            'shopping_expenses' => $shoppingExpenses,
            'expected_cash' => $expectedCash,
        ];
    }
}
