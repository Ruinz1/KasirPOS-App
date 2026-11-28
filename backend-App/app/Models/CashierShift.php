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
        'ledger',
        'shift_label',
        'cash_taken',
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
        'ledger' => 'boolean',
        'cash_taken' => 'decimal:2',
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
    private function legacyShiftData(): array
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
        // Hanya belanja yang dibayar pakai uang laci kasir (dulu semua belanja
        // yang dicatat kasir selama shift ikut memotong laci).
        $shoppingExpenses = (float) DailyShopping::withoutGlobalScopes()
            ->where('cashier_shift_id', $this->id)
            ->where('paid_from_cash', true)
            ->sum('total_price');

        // Kas seharusnya = modal + penjualan tunai (sudah bersih) - belanja dari laci.
        // Kembalian TIDAK dikurangi lagi: penjualan tunai di atas sudah nilai tagihan,
        // bukan uang yang diserahkan pelanggan (dulu kembalian terpotong dua kali).
        $expectedCash = (float) $this->opening_cash + $cashSales - $shoppingExpenses;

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
    /**
     * Rekap uang shift. Shift baru (ledger) dihitung dari uang yang benar-benar
     * MASUK ke laci selama shift ini — termasuk pelunasan "Bayar Nanti" dari
     * shift sebelumnya — bukan dari nota yang dibuat di rentang waktunya.
     */
    public function calculateShiftData(): array
    {
        return $this->ledger ? $this->ledgerShiftData() : $this->legacyShiftData();
    }

    private function ledgerShiftData(): array
    {
        $salesBy = ['cash' => 0.0, 'qris' => 0.0, 'card' => 0.0];
        $change = 0.0;
        $add = function (string $method, float $amount) use (&$salesBy) {
            if (isset($salesBy[$method])) {
                $salesBy[$method] += $amount;
            }
        };

        // 1) Nota yang dilunasi di shift ini (bukan bayar per orang)
        $paidOrders = Order::withoutGlobalScopes()
            ->where('paid_shift_id', $this->id)
            ->where('status', '!=', 'cancelled')
            ->where('payment_status', 'paid')
            ->whereDoesntHave('payments')
            ->get();
        $batchBilled = OrderItemBatch::whereIn('order_id', $paidOrders->pluck('id'))
            ->where('paid_via_split', false)
            ->get()
            ->groupBy('order_id')
            ->map(fn ($rows) => $rows->sum(fn ($b) => (float) ($b->total ?: $b->subtotal)));
        foreach ($paidOrders as $order) {
            $base = (float) $order->total - (float) ($batchBilled[$order->id] ?? 0);
            foreach ($order->paymentBreakdown($base) as $method => $amount) {
                $add($method, $amount);
            }
            if (in_array('cash', [$order->payment_method, $order->second_payment_method], true)) {
                $change += (float) $order->change_amount;
            }
        }

        // 2) Bayar per orang yang diterima di shift ini
        $payments = OrderPayment::where('cashier_shift_id', $this->id)
            ->whereHas('order', fn ($q) => $q->withoutGlobalScopes()->where('status', '!=', 'cancelled'))
            ->get();
        foreach ($payments as $p) {
            $add($p->method, (float) $p->amount);
            $change += (float) $p->change_amount;
        }

        // 3) Pesanan tambahan yang dibayar terpisah di shift ini
        $batches = OrderItemBatch::where('paid_shift_id', $this->id)
            ->where('payment_status', 'paid')
            ->where('paid_via_split', false)
            ->whereHas('order', fn ($q) => $q->withoutGlobalScopes()->where('status', '!=', 'cancelled'))
            ->get();
        foreach ($batches as $b) {
            $add((string) $b->payment_method, (float) ($b->total ?: $b->subtotal));
            if ($b->payment_method === 'cash') {
                $change += (float) $b->change_amount;
            }
        }

        // Nota yang dibuat di shift ini
        $created = Order::withoutGlobalScopes()
            ->where('cashier_shift_id', $this->id)
            ->where('status', '!=', 'cancelled')
            ->with('payments')
            ->get();
        $paylater = $created->where('payment_status', 'pending')
            ->sum(fn ($o) => max(0, (float) $o->total - (float) $o->payments->sum('amount')));

        // Belanja yang dibayar pakai uang laci kasir di shift ini
        $shopping = (float) DailyShopping::withoutGlobalScopes()
            ->where('cashier_shift_id', $this->id)
            ->where('paid_from_cash', true)
            ->sum('total_price');

        $received = $salesBy['cash'] + $salesBy['qris'] + $salesBy['card'];

        return [
            'total_transactions' => $created->count(),
            'paid_transactions' => $paidOrders->count() + $payments->pluck('order_id')->unique()->count() + $batches->count(),
            'total_revenue' => $received,
            'cash_sales' => $salesBy['cash'],
            // Informasi saja: nilai penjualan tunai di atas sudah bersih (tanpa kembalian)
            'cash_change' => $change,
            'qris_sales' => $salesBy['qris'],
            'card_sales' => $salesBy['card'],
            'paylater_sales' => $paylater,
            'shopping_expenses' => $shopping,
            // Uang tunai yang seharusnya ada di laci
            'expected_cash' => (float) $this->opening_cash + $salesBy['cash'] - $shopping,
        ];
    }

    /** Shift yang sedang terbuka milik user ini di outlet aktifnya. */
    public static function activeFor(User $user): ?self
    {
        return static::withoutGlobalScopes()
            ->where('user_id', $user->id)
            ->where('status', 'open')
            ->when($user->store_id, fn ($q) => $q->where('store_id', $user->store_id))
            ->latest('opened_at')
            ->first();
    }

    /** Shift yang sedang terbuka di sebuah outlet (siapa pun kasirnya). */
    public static function openInStore(?int $storeId): ?self
    {
        if (!$storeId) {
            return null;
        }
        return static::withoutGlobalScopes()->with('user:id,name')
            ->where('store_id', $storeId)->where('status', 'open')
            ->latest('opened_at')->first();
    }
}
