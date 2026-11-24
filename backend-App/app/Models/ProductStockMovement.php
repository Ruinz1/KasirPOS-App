<?php

namespace App\Models;

use App\Traits\BelongsToStore;
use Illuminate\Database\Eloquent\Model;

/**
 * Kartu stok produk (menu_items yang stoknya dicatat langsung, bukan dari resep).
 */
class ProductStockMovement extends Model
{
    use BelongsToStore;

    public const TYPES = [
        'in' => 'Stok Masuk',
        'out' => 'Stok Keluar',
        'adjust' => 'Stok Opname',
        'sale' => 'Terjual',
        'return' => 'Batal / Retur',
        'edit' => 'Ubah Manual',
    ];

    protected $fillable = [
        'store_id', 'menu_item_id', 'user_id', 'type', 'quantity',
        'stock_before', 'stock_after', 'cost_price', 'note',
    ];

    protected $casts = [
        'quantity' => 'float',
        'stock_before' => 'float',
        'stock_after' => 'float',
        'cost_price' => 'float',
    ];

    /**
     * Riwayat stok tetap boleh tercatat saat owner di mode Semua Outlet
     * (store_id selalu diisi eksplisit dari produknya).
     */
    public static function allowsCreateInAllStoresMode(): bool
    {
        return true;
    }

    public function menuItem()
    {
        return $this->belongsTo(MenuItem::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class)->withoutGlobalScope('store');
    }
}
