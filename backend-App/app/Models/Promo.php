<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Carbon\CarbonInterface;

/**
 * Promo menu (harga khusus / beli X gratis Y), berlaku di outlet terpilih.
 * Perhitungannya ada di App\Services\PromoEngine.
 */
class Promo extends Model
{
    public const TYPE_SPECIAL_PRICE = 'special_price';
    public const TYPE_BUY_GET = 'buy_get';

    public const MODE_AUTO = 'auto';
    public const MODE_MANUAL = 'manual';

    /** Kuota harian dihitung per porsi promo, atau per nota yang memakai promo. */
    public const QUOTA_PORTION = 'portion';
    public const QUOTA_ORDER = 'order';

    protected $fillable = [
        'owner_id',
        'name',
        'description',
        'type',
        'apply_mode',
        'verification_note',
        'start_date',
        'end_date',
        'daily_quota',
        'quota_unit',
        'buy_qty',
        'free_qty',
        'max_per_order',
        'is_active',
    ];

    protected $casts = [
        'start_date' => 'date:Y-m-d',
        'end_date' => 'date:Y-m-d',
        'daily_quota' => 'integer',
        'buy_qty' => 'integer',
        'free_qty' => 'integer',
        'max_per_order' => 'integer',
        'is_active' => 'boolean',
    ];

    public function stores(): BelongsToMany
    {
        return $this->belongsToMany(Store::class, 'promo_store');
    }

    public function menuItems(): BelongsToMany
    {
        return $this->belongsToMany(MenuItem::class, 'promo_menu_items')
            ->withoutGlobalScope('store')
            ->withPivot('promo_price');
    }

    public function hasOrderQuota(): bool
    {
        return $this->daily_quota !== null && $this->quota_unit === self::QUOTA_ORDER;
    }

    /** Promo aktif di outlet `$storeId` pada tanggal `$date`. */
    public function scopeRunningAt(Builder $query, int $storeId, CarbonInterface $date): Builder
    {
        $day = $date->toDateString();

        return $query->where('is_active', true)
            ->whereDate('start_date', '<=', $day)
            ->whereDate('end_date', '>=', $day)
            ->whereHas('stores', fn ($q) => $q->where('stores.id', $storeId));
    }

    /** Status untuk ditampilkan: aktif / terjadwal / berakhir / nonaktif. */
    public function statusAt(CarbonInterface $date): string
    {
        if (!$this->is_active) {
            return 'inactive';
        }
        $day = $date->copy()->startOfDay();
        if ($this->start_date->gt($day)) {
            return 'scheduled';
        }
        if ($this->end_date->lt($day)) {
            return 'ended';
        }
        return 'active';
    }
}
