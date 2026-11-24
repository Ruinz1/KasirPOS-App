<?php

namespace App\Models;

use App\Support\PermissionCatalog;
use Illuminate\Database\Eloquent\Model;

/**
 * Role usaha buatan owner (mis. Kasir, Supervisor, Staf Gudang).
 * Berlaku untuk semua outlet milik owner yang sama.
 */
class StoreRole extends Model
{
    protected $fillable = ['owner_id', 'name', 'description', 'permissions'];

    protected $casts = [
        'permissions' => 'array',
    ];

    public function owner()
    {
        return $this->belongsTo(User::class, 'owner_id');
    }

    public function users()
    {
        // Tanpa scope outlet: role dipakai lintas outlet milik owner.
        return $this->hasMany(User::class, 'store_role_id')->withoutGlobalScope('store');
    }

    /**
     * Buat role bawaan bila owner belum punya role sama sekali.
     */
    public static function ensureDefaultsFor(int $ownerId): void
    {
        if (static::where('owner_id', $ownerId)->exists()) {
            return;
        }
        foreach (PermissionCatalog::DEFAULT_ROLES as $role) {
            static::create($role + ['owner_id' => $ownerId]);
        }
    }
}
