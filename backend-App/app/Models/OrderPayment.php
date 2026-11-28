<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Pembayaran per orang (bayar per menu): satu baris = satu orang dengan
 * menu-menu yang dibayarnya dan metode bayarnya sendiri.
 */
class OrderPayment extends Model
{
    protected $fillable = [
        'order_id',
        'store_id',
        'payer_label',
        'method',
        'amount',
        'received',
        'change_amount',
        'items',
        'items_subtotal',
        'extra_amount',
        'user_id',
        'cashier_shift_id',
    ];

    protected $casts = [
        'items' => 'array',
        'amount' => 'float',
        'received' => 'float',
        'change_amount' => 'float',
        'items_subtotal' => 'float',
        'extra_amount' => 'float',
    ];

    public function order()
    {
        return $this->belongsTo(Order::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
