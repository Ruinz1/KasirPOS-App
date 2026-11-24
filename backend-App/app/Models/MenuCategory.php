<?php

namespace App\Models;

use App\Traits\BelongsToStore;
use Illuminate\Database\Eloquent\Model;

/**
 * Kategori menu per outlet: urutan tampil & gambar di kasir.
 * Nama kategori dicocokkan dengan menu_items.category (teks).
 */
class MenuCategory extends Model
{
    use BelongsToStore;

    protected $fillable = ['store_id', 'name', 'sort_order', 'image'];

    protected $casts = ['sort_order' => 'integer'];

    /**
     * Pastikan setiap kategori yang dipakai menu punya baris di tabel ini
     * (kategori baru otomatis ditaruh paling bawah).
     */
    public static function syncForStore(int $storeId): void
    {
        $used = MenuItem::withoutGlobalScope('store')->where('store_id', $storeId)
            ->whereNotNull('category')->where('category', '!=', '')
            ->distinct()->pluck('category');
        $existing = static::withoutGlobalScope('store')->where('store_id', $storeId)->pluck('name')
            ->map(fn ($n) => mb_strtolower($n))->all();
        $next = (int) static::withoutGlobalScope('store')->where('store_id', $storeId)->max('sort_order');

        foreach ($used as $name) {
            if (in_array(mb_strtolower($name), $existing, true)) {
                continue;
            }
            static::withoutGlobalScope('store')->create([
                'store_id' => $storeId,
                'name' => $name,
                'sort_order' => ++$next,
            ]);
            $existing[] = mb_strtolower($name);
        }
    }
}
