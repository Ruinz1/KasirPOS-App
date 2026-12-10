<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

use App\Traits\BelongsToStore;

class Order extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'user_id',
        'cashier_shift_id',
        'paid_shift_id',
        'customer_name',
        'customer_notes',
        'member_id',
        'points_earned',
        'points_redeemed',
        'total',
        'subtotal',
        'promo_discount',
        'tax_percentage',
        'tax_amount',
        'tax_inclusive',
        'cogs',
        'profit',
        'payment_method',
        'second_payment_method',
        'paid_amount',
        'second_paid_amount',
        'payment_status',
        'order_type',
        'payment_proof',
        'change_amount',
        'initial_cash',
        'daily_number',
        'status',
        'edit_count',
        'last_edited_at',
        'entry_source',
        'entered_at',
        'manual_reference',
        'manual_reason',
        'queue_status',
        'drink_queue_status',
        'notes',
        'hold_reason',
        'drink_hold_reason',
        'queue_completed_at',
        'store_id',
        'table_id',
        'wa_points_status',
        'wa_points_sent_at',
        'delivery_fee',
        'parking_fee',
        'customer_latitude',
        'customer_longitude',
        'delivery_distance_km',
        'customer_address',
    ];

    protected $casts = [
        'entered_at' => 'datetime',
        'last_edited_at' => 'datetime',
        'payment_proof' => 'array',
        'subtotal' => 'float',
        'promo_discount' => 'float',
        'tax_percentage' => 'float',
        'tax_amount' => 'float',
        'tax_inclusive' => 'boolean',
        'delivery_fee' => 'integer',
        'parking_fee' => 'integer',
        'customer_latitude' => 'float',
        'customer_longitude' => 'float',
        'delivery_distance_km' => 'float',
    ];

    /**
     * Get the store that the order belongs to.
     */
    public function store()
    {
        return $this->belongsTo(Store::class);
    }
    
    /**
     * Get the user (kasir) who created this order
     */
    public function user(): BelongsTo
    {
        // Tanpa filter toko: bon bisa dibuat oleh Super Admin (tidak terikat toko)
        // atau karyawan yang sudah pindah outlet — namanya tetap harus tampil.
        return $this->belongsTo(User::class)->withoutGlobalScopes();
    }

    /**
     * Get order items
     */
    public function items(): HasMany
    {
        return $this->hasMany(OrderItem::class);
    }

    /**
     * Get addon batches (tambahan pesanan setelah pesanan awal) — masing-masing
     * punya status antrian (queue_status/drink_queue_status/hold) independen.
     */
    public function batches(): HasMany
    {
        return $this->hasMany(OrderItemBatch::class);
    }

    /**
     * Get the table assigned to this order
     */
    /** Riwayat edit bon (terbaru dulu). */
    public function edits(): HasMany
    {
        return $this->hasMany(OrderEdit::class)->latest()->orderByDesc('id');
    }

    /** Pembayaran per orang (bayar per menu). */
    /** Promo yang dipakai pesanan ini (jejak audit). */
    public function orderPromos(): HasMany
    {
        return $this->hasMany(OrderPromo::class);
    }

    public function payments(): HasMany
    {
        return $this->hasMany(OrderPayment::class)->orderBy('id');
    }

    /** Kendaraan yang parkirnya ikut ditagih di bon ini. */
    public function parkingTickets(): HasMany
    {
        return $this->hasMany(ParkingTicket::class);
    }

    /**
     * Rincian uang masuk per metode bayar untuk tagihan induk (tanpa batch
     * tambahan yang dibayar terpisah). Dipakai rekap shift & laporan.
     *
     *  - Bayar per orang : jumlah per metode dari order_payments.
     *  - Split 2 metode  : metode kedua = second_paid_amount, sisanya metode pertama.
     *  - Biasa           : seluruh tagihan ke metode pertama.
     *
     * @return array<string, float>
     */
    public function paymentBreakdown(?float $baseTotal = null): array
    {
        $baseTotal ??= (float) $this->total;

        $payments = $this->relationLoaded('payments') ? $this->payments : $this->payments()->get();
        if ($payments->isNotEmpty()) {
            return $payments->groupBy('method')->map(fn ($rows) => (float) $rows->sum('amount'))->all();
        }

        if (!$this->payment_method) {
            return [];
        }

        if ($this->second_payment_method && (float) $this->second_paid_amount > 0) {
            $second = min((float) $this->second_paid_amount, $baseTotal);
            $out = [$this->payment_method => $baseTotal - $second];
            $out[$this->second_payment_method] = ($out[$this->second_payment_method] ?? 0) + $second;
            return $out;
        }

        return [$this->payment_method => $baseTotal];
    }

    public function table(): BelongsTo
    {
        return $this->belongsTo(Table::class);
    }

    /**
     * Get the member associated with this order
     */
    public function member(): BelongsTo
    {
        return $this->belongsTo(Member::class);
    }

    /**
     * Calculate totals for this order
     */
    public function calculateTotals(): void
    {
        $itemsTotal = 0;
        $cogs = 0;

        foreach ($this->items as $item) {
            $itemsTotal += $item->price * $item->quantity;

            $menuItem = $item->menuItem;
            if ($menuItem) {
                $cogs += $menuItem->calculateCOGS() * $item->quantity;
            }
        }

        // Ongkir kena pajak juga, jadi ikut masuk dasar pengenaan pajak.
        $gross = $itemsTotal + (float)($this->delivery_fee ?? 0);

        if ($this->tax_inclusive) {
            // Harga menu SUDAH termasuk pajak: yang ditagih sama dengan harga menu,
            // pajaknya dikeluarkan dari dalam harga tersebut.
            $taxAmount = $this->extractTaxFrom($gross);
            $this->tax_amount = $taxAmount;
            $this->subtotal = $gross - $taxAmount;
            $this->total = $gross;
        } else {
            // Harga menu belum termasuk pajak: pajak ditambahkan di atas harga.
            $taxAmount = $this->computeTaxOn($gross);
            $this->tax_amount = $taxAmount;
            $this->subtotal = $gross;
            $this->total = $gross + $taxAmount;
        }

        // Biaya parkir ikut ditagih tapi bukan penjualan: tidak kena pajak dan
        // tidak masuk subtotal/laba.
        $this->total = (float) $this->total + (int) ($this->parking_fee ?? 0);

        $this->cogs = $cogs;
        // Pajak adalah titipan untuk negara, bukan pendapatan toko, jadi laba
        // dihitung dari nilai sebelum pajak.
        $this->profit = (float)$this->subtotal - $cogs;
    }

    /**
     * Keluarkan pajak yang sudah terkandung di dalam sebuah harga (mode inclusive).
     * Memakai tarif yang tersimpan di pesanan ini bila ada.
     */
    public function extractTaxFrom(float $grossAmount): float
    {
        $percentage = (float)($this->tax_percentage ?? 0);

        if ($percentage <= 0) {
            $store = $this->store;
            if (!$store) {
                return 0.0;
            }
            $percentage = $store->effectiveTaxPercentage();
            $this->tax_percentage = $percentage;
        }

        if ($percentage <= 0 || $grossAmount <= 0) {
            return 0.0;
        }

        return round($grossAmount * $percentage / (100 + $percentage));
    }

    /**
     * Hitung pajak memakai tarif yang tersimpan di pesanan ini bila ada
     * (snapshot saat transaksi), kalau belum ada pakai tarif toko saat ini.
     */
    public function computeTaxOn(float $subtotal): float
    {
        $percentage = (float)($this->tax_percentage ?? 0);

        if ($percentage <= 0) {
            $store = $this->store;
            if (!$store) {
                return 0.0;
            }
            $percentage = $store->effectiveTaxPercentage();
            $this->tax_percentage = $percentage;
        }

        if ($percentage <= 0 || $subtotal <= 0) {
            return 0.0;
        }

        return round($subtotal * $percentage / 100);
    }
}
