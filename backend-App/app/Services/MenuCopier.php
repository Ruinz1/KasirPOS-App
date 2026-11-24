<?php

namespace App\Services;

use App\Models\InventoryItem;
use App\Models\KitchenCategory;
use App\Models\MenuCategory;
use App\Models\MenuIngredient;
use App\Models\MenuItem;
use App\Models\Store;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Salin menu dari satu outlet ke outlet lain milik owner yang sama.
 *
 * Yang ikut disalin:
 *  - Menu (harga, diskon, varian, kategori, urutan, SKU/barcode, satuan, harga modal).
 *  - Gambar menu & kategori → file disalin (bukan dipakai bersama), supaya
 *    mengganti gambar di satu outlet tidak menghapus gambar outlet lain.
 *  - Urutan & gambar kategori menu, kategori dapur (dicocokkan per nama).
 *  - Menu turunan (stok bersama induk) → induknya ikut disalin.
 *  - Resep / bahan:
 *      · bahan stok bersama (gudang owner) → dipakai langsung;
 *      · bahan khusus outlet → dicocokkan dengan bahan bernama sama di outlet
 *        tujuan, kalau belum ada dibuatkan baru dengan stok 0.
 *  - Stok menu hanya ikut bila diminta (default 0, karena stok fisiknya beda).
 */
class MenuCopier
{
    private array $stats = [
        'copied' => 0,
        'skipped' => 0,
        'skipped_names' => [],
        'ingredients_created' => 0,
        'ingredients_matched' => 0,
        'kitchen_categories_created' => 0,
        'menu_categories_created' => 0,
        'images_copied' => 0,
    ];

    /** @var array<int,int> source menu id => target menu id */
    private array $menuMap = [];
    /** @var array<int,int> source inventory id => target inventory id */
    private array $inventoryMap = [];
    /** @var array<int,int|null> */
    private array $kitchenMap = [];

    public function __construct(
        private Store $source,
        private Store $target,
        private bool $includeStock = false,
        private bool $skipExisting = true,
    ) {
    }

    /**
     * @param int[]|null $menuIds menu sumber yang dipilih (null = semua)
     */
    public function copy(?array $menuIds = null): array
    {
        $all = MenuItem::withoutGlobalScopes()
            ->with(['menuIngredients'])
            ->where('store_id', $this->source->id)
            ->get()
            ->keyBy('id');

        $selected = $menuIds === null ? $all : $all->only($menuIds);

        // Menu turunan butuh induknya (stok bersama) — ikutkan otomatis.
        foreach ($selected->values() as $item) {
            if ($item->parent_id && $all->has($item->parent_id) && !$selected->has($item->parent_id)) {
                $selected->put($item->parent_id, $all->get($item->parent_id));
            }
        }

        $existing = MenuItem::withoutGlobalScopes()
            ->where('store_id', $this->target->id)
            ->get()
            ->keyBy(fn ($m) => $this->key($m->name));

        DB::transaction(function () use ($selected, $existing) {
            // Induk dulu, baru turunannya.
            $ordered = $selected->sortBy(fn ($m) => $m->parent_id ? 1 : 0);

            foreach ($ordered as $src) {
                $match = $existing->get($this->key($src->name));
                if ($match && $this->skipExisting) {
                    $this->menuMap[$src->id] = $match->id;
                    $this->stats['skipped']++;
                    $this->stats['skipped_names'][] = $src->name;
                    continue;
                }
                $this->copyMenu($src);
            }

            $this->copyMenuCategories($selected->pluck('category')->filter()->unique()->values()->all());
            MenuCategory::syncForStore($this->target->id);
        });

        $this->stats['skipped_names'] = array_slice($this->stats['skipped_names'], 0, 20);
        return $this->stats;
    }

    private function copyMenu(MenuItem $src): void
    {
        $copy = new MenuItem();
        // Atribut mentah (JSON varian dsb. tetap apa adanya, tidak di-encode ulang).
        $copy->setRawAttributes(collect($src->getAttributes())->except([
            'id', 'created_at', 'updated_at', 'store_id', 'parent_id', 'kitchen_category_id', 'image', 'stock', 'expired_at',
        ])->all());

        $copy->store_id = $this->target->id;
        $copy->parent_id = $src->parent_id ? ($this->menuMap[$src->parent_id] ?? null) : null;
        $copy->kitchen_category_id = $this->kitchenCategoryId($src->kitchen_category_id);
        $copy->image = $this->copyImage($src->image, 'menu-images');
        $copy->stock = $this->includeStock ? $src->stock : 0;
        $copy->expired_at = $this->includeStock ? $src->expired_at : null;
        if (!$this->includeStock && $src->tracksMenuStock()) {
            $copy->status = 'kosong';
        }
        $copy->save();

        $this->menuMap[$src->id] = $copy->id;
        $this->stats['copied']++;

        foreach ($src->menuIngredients as $ing) {
            $inventoryId = $this->inventoryId($ing->inventory_item_id);
            if (!$inventoryId) {
                continue;
            }
            MenuIngredient::create([
                'menu_item_id' => $copy->id,
                'inventory_item_id' => $inventoryId,
                'amount' => $ing->amount,
                'role' => $ing->role,
                'is_default' => $ing->is_default,
                'label' => $ing->label,
            ]);
        }
    }

    private function inventoryId(?int $sourceInventoryId): ?int
    {
        if (!$sourceInventoryId) {
            return null;
        }
        if (array_key_exists($sourceInventoryId, $this->inventoryMap)) {
            return $this->inventoryMap[$sourceInventoryId];
        }

        $src = InventoryItem::withoutGlobalScopes()->find($sourceInventoryId);
        if (!$src) {
            return $this->inventoryMap[$sourceInventoryId] = null;
        }

        // Stok bersama (gudang owner) atau memang milik outlet tujuan: pakai langsung.
        if ($src->is_shared || (int) $src->store_id === (int) $this->target->id) {
            return $this->inventoryMap[$sourceInventoryId] = $src->id;
        }

        $match = InventoryItem::withoutGlobalScopes()
            ->where('store_id', $this->target->id)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower(trim($src->name))])
            ->when($src->unit, fn ($q) => $q->where('unit', $src->unit))
            ->first();
        if ($match) {
            $this->stats['ingredients_matched']++;
            return $this->inventoryMap[$sourceInventoryId] = $match->id;
        }

        $new = new InventoryItem();
        $new->setRawAttributes(collect($src->getAttributes())->except([
            'id', 'created_at', 'updated_at', 'store_id', 'current_stock', 'total_price',
        ])->all());
        $new->store_id = $this->target->id;
        $new->owner_id = $this->target->owner_id;
        $new->is_shared = false;
        $new->current_stock = 0;
        $new->total_price = 0;
        $new->save();
        $this->stats['ingredients_created']++;

        return $this->inventoryMap[$sourceInventoryId] = $new->id;
    }

    private function kitchenCategoryId(?int $sourceId): ?int
    {
        if (!$sourceId) {
            return null;
        }
        if (array_key_exists($sourceId, $this->kitchenMap)) {
            return $this->kitchenMap[$sourceId];
        }
        $src = KitchenCategory::withoutGlobalScopes()->find($sourceId);
        if (!$src) {
            return $this->kitchenMap[$sourceId] = null;
        }
        $match = KitchenCategory::withoutGlobalScopes()
            ->where('store_id', $this->target->id)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($src->name)])
            ->first();
        if (!$match) {
            $match = new KitchenCategory();
            $match->forceFill([
                'store_id' => $this->target->id,
                'name' => $src->name,
                'color' => $src->color,
                'sort_order' => $src->sort_order,
            ])->save();
            $this->stats['kitchen_categories_created']++;
        }
        return $this->kitchenMap[$sourceId] = $match->id;
    }

    /** Salin urutan & gambar kategori menu yang belum ada di outlet tujuan. */
    private function copyMenuCategories(array $names): void
    {
        $existing = MenuCategory::withoutGlobalScopes()->where('store_id', $this->target->id)
            ->pluck('name')->map(fn ($n) => mb_strtolower($n))->all();

        $sources = MenuCategory::withoutGlobalScopes()->where('store_id', $this->source->id)
            ->orderBy('sort_order')->get()
            ->filter(fn ($c) => in_array(mb_strtolower($c->name), array_map('mb_strtolower', $names), true));

        $next = (int) MenuCategory::withoutGlobalScopes()->where('store_id', $this->target->id)->max('sort_order');
        foreach ($sources as $cat) {
            if (in_array(mb_strtolower($cat->name), $existing, true)) {
                continue;
            }
            $new = new MenuCategory();
            $new->forceFill([
                'store_id' => $this->target->id,
                'name' => $cat->name,
                'sort_order' => ++$next,
                'image' => $this->copyImage($cat->image, 'menu-categories'),
            ])->save();
            $this->stats['menu_categories_created']++;
        }
    }

    private function copyImage(?string $path, string $dir): ?string
    {
        if (!$path) {
            return null;
        }
        // URL luar / data lama: tidak dihapus aplikasi, aman dipakai bersama.
        if (str_starts_with($path, 'http') || str_starts_with($path, 'data:')) {
            return $path;
        }
        $disk = Storage::disk('public');
        if (!$disk->exists($path)) {
            return null;
        }
        $ext = pathinfo($path, PATHINFO_EXTENSION);
        $newPath = trim(dirname($path) !== '.' ? dirname($path) : $dir, '/') . '/' . Str::random(32) . ($ext ? ".{$ext}" : '');
        $disk->copy($path, $newPath);
        $this->stats['images_copied']++;
        return $newPath;
    }

    private function key(string $name): string
    {
        return mb_strtolower(trim($name));
    }
}
