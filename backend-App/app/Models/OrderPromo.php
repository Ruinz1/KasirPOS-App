<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Promo yang dipakai sebuah pesanan (jejak audit & laporan). */
class OrderPromo extends Model
{
    protected $fillable = [
        'order_id',
        'promo_id',
        'promo_name',
        'units',
        'discount_amount',
        'verified_by',
        'reference',
    ];

    protected $casts = [
        'units' => 'integer',
        'discount_amount' => 'decimal:2',
    ];

    public function order(): BelongsTo
    {
        return $this->belongsTo(Order::class);
    }

    public function promo(): BelongsTo
    {
        return $this->belongsTo(Promo::class);
    }

    public function verifier(): BelongsTo
    {
        return $this->belongsTo(User::class, 'verified_by');
    }
}
