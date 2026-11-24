<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use App\Traits\BelongsToStore;

class MenuItem extends Model
{
    use BelongsToStore;
    
    protected $fillable = [
        'name',
        'sku',
        'barcode',
        'category',
        'sort_order',
        'unit',
        'kitchen_category_id',
        'price',
        'cost_price',
        'discount_percentage',
        'uses_ingredients',
        'status',
        'stock',
        'min_stock',
        'track_stock',
        'expired_at',
        'parent_id',
        'portion_value',
        'image',
        'store_id',
        'variants',
    ];

    protected $casts = [
        'price' => 'decimal:2',
        'discount_percentage' => 'decimal:2',
        'uses_ingredients' => 'boolean',
        'stock' => 'float',
        'sort_order' => 'integer',
        'min_stock' => 'float',
        'cost_price' => 'float',
        'track_stock' => 'boolean',
        'expired_at' => 'date:Y-m-d',
        'portion_value' => 'float',
        'variants' => 'array',
    ];

    protected $appends = ['current_stock'];

    /**
     * Kategori dapur selalu ikut dimuat: tabelnya kecil (satu baris per kategori)
     * dan dipakai di banyak tempat (nota dapur, papan antrian, kasir), jadi lebih
     * aman dimuat otomatis daripada menambah eager-load di tiap pemanggilan.
     */
    protected $with = ['kitchenCategory'];

    /**
     * Konteks perubahan stok berikutnya untuk kartu stok (diisi controller
     * sebelum save). Null = perubahan dari transaksi kasir.
     * @var array{type:string, note?:string|null}|null
     */
    public static ?array $stockContext = null;

    /**
     * Stok dicatat langsung di menu/produk ini (bukan dari resep bahan) dan
     * produk ini memang punya stok (bukan layanan/jasa).
     */
    public function tracksMenuStock(): bool
    {
        return !$this->uses_ingredients && $this->track_stock !== false;
    }

    protected static function booted()
    {
        // Kartu stok: catat setiap perubahan stok produk.
        static::updated(function (MenuItem $menuItem) {
            if (!$menuItem->wasChanged('stock') || $menuItem->uses_ingredients) {
                return;
            }
            try {
                $before = (float) $menuItem->getRawOriginal('stock');
                $after = (float) $menuItem->stock;
                $context = static::$stockContext ?? [
                    'type' => $after < $before ? 'sale' : 'return',
                    'note' => 'Transaksi kasir',
                ];
                ProductStockMovement::create([
                    'store_id' => $menuItem->store_id,
                    'menu_item_id' => $menuItem->id,
                    'user_id' => \Illuminate\Support\Facades\Auth::id(),
                    'type' => $context['type'],
                    'quantity' => abs($after - $before),
                    'stock_before' => $before,
                    'stock_after' => $after,
                    'cost_price' => $menuItem->cost_price,
                    'note' => $context['note'] ?? null,
                ]);
            } catch (\Throwable $e) {
                \Illuminate\Support\Facades\Log::warning('Gagal mencatat kartu stok: ' . $e->getMessage());
            }
        });

        static::saving(function ($menuItem) {
            // Automatically update status based on stock
            if ($menuItem->tracksMenuStock()) {
                if ($menuItem->stock <= 0) {
                    $menuItem->status = 'kosong';
                } else if ($menuItem->stock > 0 && $menuItem->status === 'kosong') {
                    $menuItem->status = 'ready';
                }
            }
        });
    }

    /**
     * Get the parent menu item (for shared stock)
     */
    /**
     * Kategori dapur (Bakso, Nasi Goreng, dst) untuk pengelompokan di nota dapur
     * & papan antrian. Null berarti belum dikelompokkan.
     */
    public function kitchenCategory()
    {
        return $this->belongsTo(KitchenCategory::class, 'kitchen_category_id');
    }

    public function parent()
    {
        return $this->belongsTo(MenuItem::class, 'parent_id');
    }

    /**
     * Get child menu items (that share this stock)
     */
    public function children()
    {
        return $this->hasMany(MenuItem::class, 'parent_id');
    }

    /**
     * Get ingredients for this menu item
     */
    public function ingredients(): BelongsToMany
    {
        return $this->belongsToMany(InventoryItem::class, 'menu_ingredients')
            ->withPivot('amount')
            ->withTimestamps();
    }

    /**
     * Get menu ingredients (pivot records)
     */
    public function menuIngredients(): HasMany
    {
        return $this->hasMany(MenuIngredient::class);
    }

    /**
     * Get order items for this menu item
     */
    public function orderItems(): HasMany
    {
        return $this->hasMany(OrderItem::class);
    }

    /**
     * Calculate discounted price
     */
    public function getDiscountedPrice(): float
    {
        if ($this->discount_percentage > 0) {
            $discountAmount = ($this->price * $this->discount_percentage) / 100;
            return $this->price - $discountAmount;
        }
        return $this->price;
    }

    /**
     * Calculate discount amount
     */
    public function getDiscountAmount(): float
    {
        if ($this->discount_percentage > 0) {
            return ($this->price * $this->discount_percentage) / 100;
        }
        return 0;
    }

    /**
     * Calculate COGS (Cost of Goods Sold) for this menu item
     */
    public function calculateCOGS(): float
    {
        // Produk retail/apotek: HPP = harga modal per unit.
        if (!$this->uses_ingredients) {
            return (float) ($this->cost_price ?? 0);
        }

        $cogs = 0;

        foreach ($this->menuIngredients as $ingredient) {
            $inventoryItem = $ingredient->inventoryItem;
            if (!($inventoryItem && $inventoryItem->type === 'stock')) {
                continue;
            }

            // Estimasi menu: bahan fixed + opsi/optional yang default terpilih.
            // (COGS aktual per pesanan dihitung dari snapshot deduction di OrderController.)
            $role = $ingredient->role ?? 'fixed';
            if (($role === 'option' || $role === 'optional') && !$ingredient->is_default) {
                continue;
            }

            $cogs += $ingredient->amount * $inventoryItem->price_per_unit;
        }

        return $cogs;
    }

    /**
     * Calculate profit per unit (after discount)
     */
    public function calculateProfit(): float
    {
        return $this->getDiscountedPrice() - $this->calculateCOGS();
    }

    /**
     * Calculate profit margin percentage (after discount)
     */
    public function calculateMargin(): float
    {
        $discountedPrice = $this->getDiscountedPrice();
        if ($discountedPrice == 0) {
            return 0;
        }
        return ($this->calculateProfit() / $discountedPrice) * 100;
    }

    /**
     * Get effective stock (handles parent/child logic and ingredient-based stock)
     */
    public function getCurrentStockAttribute()
    {
        // If this item uses ingredients, calculate stock based on available inventory
        if ($this->uses_ingredients) {
            $minStock = null;      // gate dari bahan fixed (paling membatasi)
            $optionBest = null;    // porsi terbaik di antara opsi Tipe
            $hasOptions = false;

            // We need to ensure ingredients are loaded to avoid N+1 if possible,
            // but here we just access the relationship. Controller should handle eager loading.
            foreach ($this->menuIngredients as $ingredient) {
                $inventoryItem = $ingredient->inventoryItem;

                // Only consider 'stock' type inventory (ignore equipment, etc.)
                if (!($inventoryItem && $inventoryItem->type === 'stock' && $ingredient->amount > 0)) {
                    continue;
                }

                $possible = floor($inventoryItem->current_stock / $ingredient->amount);
                $role = $ingredient->role ?? 'fixed';

                if ($role === 'optional') {
                    // Bahan opsional tidak membatasi ketersediaan menu.
                    continue;
                }

                if ($role === 'option') {
                    // Grup Tipe: menu tersedia selama ada >=1 tipe berstok.
                    $hasOptions = true;
                    if ($optionBest === null || $possible > $optionBest) {
                        $optionBest = $possible;
                    }
                    continue;
                }

                // fixed
                if ($minStock === null || $possible < $minStock) {
                    $minStock = $possible;
                }
            }

            // Gabungkan gate bahan fixed dengan gate grup Tipe (jika ada).
            if ($hasOptions) {
                if ($minStock === null || $optionBest < $minStock) {
                    $minStock = $optionBest;
                }
            }

            // If ingredients are defined but none found or loaded, default to 0
            // If no ingredients are defined at all, technically stock is 0 (can't make it)
            return (float)($minStock ?? 0);
        }

        // Layanan / jasa tanpa stok
        if ($this->getAttribute('track_stock') === false) {
            return null;
        }

        if ($this->parent_id) {
            return $this->parent ? (float)$this->parent->stock : 0;
        }
        return (float)$this->stock;
    }

    /**
     * Get status attribute (overrides DB value for ingredient-based items)
     */
    public function getStatusAttribute($value)
    {
        if ($this->getAttribute('uses_ingredients')) {
            // Avoid infinite loop if current_stock uses status (it doesn't)
            return $this->getCurrentStockAttribute() > 0 ? 'ready' : 'kosong';
        }

        if ($this->getAttribute('track_stock') === false) {
            return $value === 'kosong' ? 'ready' : $value;
        }

        $currentStock = $this->getCurrentStockAttribute();
        if ($currentStock <= 0) {
            return 'kosong';
        } else if ($currentStock > 0 && $value === 'kosong') {
            return 'ready';
        }

        return $value;
    }
}
