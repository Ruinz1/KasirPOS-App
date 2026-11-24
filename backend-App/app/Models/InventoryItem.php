<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Facades\Auth;

use App\Traits\BelongsToStore;

class InventoryItem extends Model
{
    use BelongsToStore;

    protected $fillable = [
        'name',
        'type',
        'current_stock',
        'unit',
        'price_per_unit',
        'min_stock',
        'total_price',
        'category',
        'store_id',
        'owner_id',      // Pemilik usaha (pengelompok semua outlet)
        'is_shared',     // true = stok bersama untuk semua outlet owner
        'status',        // For equipment: Baik, Rusak, Maintenance, etc.
        'description',   // Additional notes/description
        'quantity',      // Jumlah unit untuk equipment
    ];

    /**
     * Stok inventori punya 2 cakupan:
     *  - is_shared = false : stok khusus outlet (store_id) tempat item dibuat.
     *  - is_shared = true  : stok bersama ("gudang besar") milik owner. Satu
     *                        jumlah stok dipakai & dikurangi oleh semua outlet.
     *
     * Scope 'store' dari trait diganti agar outlet juga melihat stok bersama.
     */
    protected static function booted(): void
    {
        static::addGlobalScope('store', function (Builder $builder) {
            if (!Auth::check()) {
                return;
            }
            $user = Auth::user();
            if (!$user->store_id && !$user->isAllStoresMode()) {
                return; // admin sistem tanpa toko: lihat semua
            }

            $storeIds = $user->scopedStoreIds() ?: [0];
            $ownerId = $user->businessOwnerId();
            $table = $builder->getModel()->getTable();

            $builder->where(function (Builder $q) use ($table, $storeIds, $ownerId) {
                $q->whereIn("{$table}.store_id", $storeIds);
                if ($ownerId) {
                    $q->orWhere(function (Builder $s) use ($table, $ownerId) {
                        $s->where("{$table}.is_shared", true)
                          ->where("{$table}.owner_id", $ownerId);
                    });
                }
            });
        });

        static::creating(function (InventoryItem $item) {
            if (!Auth::check()) {
                return;
            }
            $user = Auth::user();
            if (!$item->owner_id) {
                $item->owner_id = $user->businessOwnerId();
            }
            // Item yang ditambah dari mode Semua Outlet otomatis jadi stok bersama.
            if ($user->isAllStoresMode()) {
                $item->is_shared = true;
            }
        });
    }

    public static function allowsCreateInAllStoresMode(): bool
    {
        return true;
    }

    /**
     * Get the store that owns the inventory item.
     */
    public function store()
    {
        return $this->belongsTo(Store::class);
    }

    protected $casts = [
        'current_stock' => 'decimal:2',
        'price_per_unit' => 'decimal:2',
        'min_stock' => 'decimal:2',
        'total_price' => 'decimal:2',
        'quantity' => 'integer',
        'is_shared' => 'boolean',
    ];

    /**
     * Get menu ingredients that use this inventory item
     */
    public function menuIngredients(): HasMany
    {
        return $this->hasMany(MenuIngredient::class);
    }

    /**
     * Scope for stock items only
     */
    public function scopeStocks($query)
    {
        return $query->where('type', 'stock');
    }

    /**
     * Scope for equipment items only
     */
    public function scopeEquipment($query)
    {
        return $query->where('type', 'equipment');
    }

    /**
     * Calculate total value of this inventory item
     */
    public function calculateValue(): float
    {
        if ($this->type === 'stock') {
            return $this->current_stock * $this->price_per_unit;
        }
        return $this->total_price ?? 0;
    }

    /**
     * Check if stock is low
     */
    public function isLowStock(): bool
    {
        if ($this->type === 'equipment') {
            return false;
        }
        return $this->current_stock <= $this->min_stock;
    }

    /**
     * Get stock status
     */
    public function getStockStatus(): string
    {
        if ($this->type === 'equipment') {
            return 'N/A';
        }

        if ($this->current_stock <= 0) {
            return 'critical';
        }

        if ($this->current_stock <= $this->min_stock) {
            return 'warning';
        }

        return 'good';
    }
}
