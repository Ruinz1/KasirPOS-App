<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Satu kali edit bon. `changes` berisi daftar perubahan:
 *   [{type: added|removed|quantity|price|note|field, label, before, after}]
 */
class OrderEdit extends Model
{
    public const SOURCES = [
        'kasir_bayar' => 'Kasir (saat bayar)',
        'kasir' => 'Kasir (mode edit)',
        'antrian' => 'Papan antrian',
        'detail' => 'Detail pesanan',
    ];

    protected $fillable = [
        'order_id', 'store_id', 'user_id', 'user_name', 'source', 'reason',
        'changes', 'total_before', 'total_after', 'payment_status_before',
    ];

    protected $casts = [
        'changes' => 'array',
        'total_before' => 'float',
        'total_after' => 'float',
    ];

    public function order()
    {
        return $this->belongsTo(Order::class);
    }
}
