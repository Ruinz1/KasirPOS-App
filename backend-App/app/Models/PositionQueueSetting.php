<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use App\Traits\BelongsToStore;

/**
 * Visibilitas papan antrian untuk satu jabatan karyawan (positions bebas-teks
 * di users.positions). Lihat migrasi 2026_11_06_000001 untuk penjelasan lengkap
 * kedua mode (kitchen_categories vs restrict_to_own_orders).
 */
class PositionQueueSetting extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'store_id',
        'position_name',
        'restrict_to_own_orders',
    ];

    protected $casts = [
        'restrict_to_own_orders' => 'boolean',
    ];

    public function store()
    {
        return $this->belongsTo(Store::class);
    }

    public function kitchenCategories(): BelongsToMany
    {
        return $this->belongsToMany(
            KitchenCategory::class,
            'position_setting_categories',
            'setting_id',
            'kitchen_category_id'
        );
    }
}
