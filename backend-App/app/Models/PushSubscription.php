<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Perangkat yang berlangganan notifikasi push (HP/laptop). */
class PushSubscription extends Model
{
    protected $fillable = ['user_id', 'endpoint_hash', 'endpoint', 'p256dh', 'auth', 'device', 'last_used_at'];

    protected $hidden = ['p256dh', 'auth', 'endpoint'];

    protected $casts = ['last_used_at' => 'datetime'];

    public static function hashEndpoint(string $endpoint): string
    {
        return hash('sha256', $endpoint);
    }
}
