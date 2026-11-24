<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MenuItem;
use App\Models\MenuIngredient;
use App\Services\AuditLogger;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class MenuController extends Controller
{
    /**
     * Display a listing of menu items
     */
    public function index(Request $request)
    {
        $query = MenuItem::with(['menuIngredients.inventoryItem', 'parent', 'kitchenCategory']);

        if ($request->filled('search')) {
            $search = $request->search;
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', '%' . $search . '%')
                  ->orWhere('sku', $search)
                  ->orWhere('barcode', $search);
            });
        }

        if ($request->has('category')) {
            $query->where('category', $request->category);
        }

        if ($request->filled('kitchen_category_id')) {
            $query->where('kitchen_category_id', $request->kitchen_category_id);
        }

        // Admin can filter by store_id
        if ($request->has('store_id') && $request->user()->role === 'admin') {
            $query->where('store_id', $request->store_id);
        }

        // Urutan sesuai pengaturan owner (Atur Urutan di halaman Menu), lalu nama.
        $items = $query->orderBy('sort_order')->orderBy('name')->get();

        // Add calculated fields
        $items->each(function ($item) {
            $item->cogs = $item->calculateCOGS();
            $item->profit = $item->calculateProfit();
            $item->margin = $item->calculateMargin();
        });

        return response()->json($items);
    }

    /**
     * Store a newly created menu item
     */
    public function store(Request $request)
    {
        if (!$request->user()->hasPermission('manage_menu')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'category' => 'required|string|max:255',
            'kitchen_category_id' => 'nullable|integer|exists:kitchen_categories,id',
            'price' => 'required|numeric|min:0',
            'discount_percentage' => 'nullable|numeric|min:0|max:100',
            'uses_ingredients' => 'nullable|boolean',
            'status' => 'nullable|in:ready,kosong,pending',
            'stock' => 'nullable|numeric|min:0',
            'sku' => 'nullable|string|max:64',
            'barcode' => 'nullable|string|max:64',
            'unit' => 'nullable|string|max:30',
            'cost_price' => 'nullable|numeric|min:0',
            'min_stock' => 'nullable|numeric|min:0',
            'track_stock' => 'nullable|boolean',
            'expired_at' => 'nullable|date',
            'image' => 'nullable|string',
            'variants' => 'nullable|array',
            'variants.*.name' => 'required|string|max:255',
            'variants.*.price' => 'required|numeric|min:0',
            'variants.*.status' => 'required|in:ready,kosong,pending',
            'variants.*.stock_deduction' => 'nullable|numeric|min:0',
            'ingredients' => 'nullable|array',
            'ingredients.*.inventory_item_id' => 'nullable|exists:inventory_items,id',
            'ingredients.*.amount' => 'nullable|numeric|min:0',
            'ingredients.*.role' => 'nullable|in:fixed,option,optional',
            'ingredients.*.is_default' => 'nullable|boolean',
            'ingredients.*.label' => 'nullable|string|max:100',
            'store_id' => 'nullable|exists:stores,id',
            'parent_id' => 'nullable|exists:menu_items,id',
            'portion_value' => 'nullable|numeric|min:0.01',
        ]);
        
        // Validate ingredients based on uses_ingredients flag
        $usesIngredients = $validated['uses_ingredients'] ?? true;
        if ($usesIngredients && (!isset($validated['ingredients']) || count($validated['ingredients']) === 0)) {
            return response()->json(['message' => 'Ingredients are required when uses_ingredients is true'], 422);
        }
        
        // If admin didn't provide store_id, use current user's store_id (if any)
        if (!isset($validated['store_id']) && $request->user()->store_id) {
            $validated['store_id'] = $request->user()->store_id;
        }

        DB::beginTransaction();
        try {
            // Menu baru ditaruh paling bawah di kategorinya.
            $nextSort = (int) MenuItem::where('category', $validated['category'])
                ->when($validated['store_id'] ?? null, fn ($q, $sid) => $q->where('store_id', $sid))
                ->max('sort_order') + 1;

            $menuItem = MenuItem::create([
                'name' => $validated['name'],
                'category' => $validated['category'],
                'sort_order' => $nextSort,
                'kitchen_category_id' => $validated['kitchen_category_id'] ?? null,
                'price' => $validated['price'],
                'discount_percentage' => $validated['discount_percentage'] ?? 0,
                'uses_ingredients' => $validated['uses_ingredients'] ?? true,
                'status' => $validated['status'] ?? 'ready',
                'stock' => isset($validated['stock']) ? $validated['stock'] : null,
                'image' => $validated['image'] ?? null,
                'store_id' => $validated['store_id'] ?? null,
                'variants' => $validated['variants'] ?? null,
                'parent_id' => $validated['parent_id'] ?? null,
                'portion_value' => $validated['portion_value'] ?? 1.0,
                'sku' => $validated['sku'] ?? null,
                'barcode' => $validated['barcode'] ?? null,
                'unit' => $validated['unit'] ?? null,
                'cost_price' => $validated['cost_price'] ?? null,
                'min_stock' => $validated['min_stock'] ?? null,
                'track_stock' => $validated['track_stock'] ?? true,
                'expired_at' => $validated['expired_at'] ?? null,
            ]);

            // Stok awal produk masuk kartu stok.
            if (!$menuItem->uses_ingredients && $menuItem->track_stock !== false && (float) $menuItem->stock > 0) {
                \App\Models\ProductStockMovement::create([
                    'store_id' => $menuItem->store_id,
                    'menu_item_id' => $menuItem->id,
                    'user_id' => $request->user()->id,
                    'type' => 'in',
                    'quantity' => (float) $menuItem->stock,
                    'stock_before' => 0,
                    'stock_after' => (float) $menuItem->stock,
                    'cost_price' => $menuItem->cost_price,
                    'note' => 'Stok awal',
                ]);
            }

            // Only create ingredients if uses_ingredients is true
            if (($validated['uses_ingredients'] ?? true) && isset($validated['ingredients'])) {
                foreach ($validated['ingredients'] as $ingredient) {
                    // Lewati baris tak valid: tanpa inventory & tanpa label (tak ada gunanya).
                    $hasInventory = !empty($ingredient['inventory_item_id']);
                    $hasLabel = !empty($ingredient['label']);
                    if (!$hasInventory && !$hasLabel) {
                        continue;
                    }

                    MenuIngredient::create([
                        'menu_item_id' => $menuItem->id,
                        'inventory_item_id' => $ingredient['inventory_item_id'] ?? null,
                        'amount' => $ingredient['amount'] ?? 0,
                        'role' => $ingredient['role'] ?? 'fixed',
                        'is_default' => array_key_exists('is_default', $ingredient) ? (bool)$ingredient['is_default'] : true,
                        'label' => $ingredient['label'] ?? null,
                    ]);
                }
            }

            DB::commit();

            $menuItem->load('menuIngredients.inventoryItem');
            return response()->json($menuItem, 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['message' => 'Failed to create menu item', 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Display the specified menu item
     */
    public function show(MenuItem $menuItem)
    {
        $menuItem->load('menuIngredients.inventoryItem');
        $menuItem->cogs = $menuItem->calculateCOGS();
        $menuItem->profit = $menuItem->calculateProfit();
        
        return response()->json($menuItem);
    }

    /**
     * Update the specified menu item
     */
    public function update(Request $request, MenuItem $menuItem)
    {
        if (!$request->user()->hasPermission('manage_menu')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'name' => 'sometimes|string|max:255',
            'category' => 'sometimes|string|max:255',
            'kitchen_category_id' => 'nullable|integer|exists:kitchen_categories,id',
            'price' => 'sometimes|numeric|min:0',
            'discount_percentage' => 'nullable|numeric|min:0|max:100',
            'uses_ingredients' => 'nullable|boolean',
            'status' => 'nullable|in:ready,kosong,pending',
            'stock' => 'nullable|numeric|min:0',
            'sku' => 'nullable|string|max:64',
            'barcode' => 'nullable|string|max:64',
            'unit' => 'nullable|string|max:30',
            'cost_price' => 'nullable|numeric|min:0',
            'min_stock' => 'nullable|numeric|min:0',
            'track_stock' => 'nullable|boolean',
            'expired_at' => 'nullable|date',
            'image' => 'nullable|string',
            'variants' => 'nullable|array',
            'variants.*.name' => 'required|string|max:255',
            'variants.*.price' => 'required|numeric|min:0',
            'variants.*.status' => 'required|in:ready,kosong,pending',
            'variants.*.stock_deduction' => 'nullable|numeric|min:0',
            'ingredients' => 'sometimes|array',
            'ingredients.*.inventory_item_id' => 'nullable|exists:inventory_items,id',
            'ingredients.*.amount' => 'nullable|numeric|min:0',
            'ingredients.*.role' => 'nullable|in:fixed,option,optional',
            'ingredients.*.is_default' => 'nullable|boolean',
            'ingredients.*.label' => 'nullable|string|max:100',
            'parent_id' => 'nullable|exists:menu_items,id',
            'portion_value' => 'nullable|numeric|min:0.01',
        ]);

        $oldPrice = (float) $menuItem->price;
        $oldName = $menuItem->name;

        // Stok yang diubah lewat form edit tercatat sebagai "Ubah Manual" di kartu stok.
        MenuItem::$stockContext = ['type' => 'edit', 'note' => 'Diubah dari form ' . ($menuItem->uses_ingredients ? 'menu' : 'produk')];

        $productFields = [];
        foreach (['sku', 'barcode', 'unit', 'cost_price', 'min_stock', 'expired_at'] as $field) {
            if (array_key_exists($field, $validated)) {
                $productFields[$field] = $validated[$field];
            }
        }
        if (array_key_exists('track_stock', $validated) && $validated['track_stock'] !== null) {
            $productFields['track_stock'] = (bool) $validated['track_stock'];
        }

        DB::beginTransaction();
        try {
            $menuItem->update($productFields + [
                'name' => $validated['name'] ?? $menuItem->name,
                'category' => $validated['category'] ?? $menuItem->category,
                'kitchen_category_id' => array_key_exists('kitchen_category_id', $validated)
                    ? $validated['kitchen_category_id']
                    : $menuItem->kitchen_category_id,
                'price' => $validated['price'] ?? $menuItem->price,
                'discount_percentage' => $validated['discount_percentage'] ?? $menuItem->discount_percentage,
                'uses_ingredients' => $validated['uses_ingredients'] ?? $menuItem->uses_ingredients,
                'status' => $validated['status'] ?? $menuItem->status,
                'stock' => array_key_exists('stock', $validated) ? $validated['stock'] : $menuItem->stock,
                'image' => $validated['image'] ?? $menuItem->image,
                'variants' => array_key_exists('variants', $validated) ? $validated['variants'] : $menuItem->variants,
                'parent_id' => array_key_exists('parent_id', $validated) ? $validated['parent_id'] : $menuItem->parent_id,
                'portion_value' => $validated['portion_value'] ?? $menuItem->portion_value,
            ]);

            // Only update ingredients if uses_ingredients is true
            if (isset($validated['ingredients'])) {
                // Delete existing ingredients
                $menuItem->menuIngredients()->delete();

                // Create new ingredients only if uses_ingredients is true
                $usesIngredients = $validated['uses_ingredients'] ?? $menuItem->uses_ingredients;
                
                if ($usesIngredients) {
                    if (count($validated['ingredients']) === 0) {
                        // Rollback and return error
                        DB::rollBack();
                        return response()->json(['message' => 'Ingredients are required when uses_ingredients is true'], 422);
                    }
                    
                    foreach ($validated['ingredients'] as $ingredient) {
                        // Lewati baris tak valid: tanpa inventory & tanpa label.
                        $hasInventory = !empty($ingredient['inventory_item_id']);
                        $hasLabel = !empty($ingredient['label']);
                        if (!$hasInventory && !$hasLabel) {
                            continue;
                        }

                        MenuIngredient::create([
                            'menu_item_id' => $menuItem->id,
                            'inventory_item_id' => $ingredient['inventory_item_id'] ?? null,
                            'amount' => $ingredient['amount'] ?? 0,
                            'role' => $ingredient['role'] ?? 'fixed',
                            'is_default' => array_key_exists('is_default', $ingredient) ? (bool)$ingredient['is_default'] : true,
                            'label' => $ingredient['label'] ?? null,
                        ]);
                    }
                }
            }

            DB::commit();

            // Audit: catat perubahan harga menu
            $newPrice = (float) $menuItem->price;
            if (isset($validated['price']) && $newPrice !== $oldPrice) {
                AuditLogger::log(
                    $request,
                    'menu.ubah_harga',
                    "Ubah harga menu \"{$oldName}\" dari Rp " . number_format($oldPrice, 0, ',', '.') . " menjadi Rp " . number_format($newPrice, 0, ',', '.'),
                    'MenuItem',
                    $menuItem->id,
                    ['price' => $oldPrice],
                    ['price' => $newPrice],
                    $menuItem->store_id,
                );
            }

            $menuItem->load('menuIngredients.inventoryItem');
            return response()->json($menuItem);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['message' => 'Failed to update menu item', 'error' => $e->getMessage()], 500);
        } finally {
            MenuItem::$stockContext = null;
        }
    }

    /**
     * Remove the specified menu item
     */
    public function destroy(Request $request, MenuItem $menuItem)
    {
        if (!$request->user()->hasPermission('manage_menu')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        AuditLogger::log(
            $request,
            'menu.hapus',
            "Hapus menu \"{$menuItem->name}\" (kategori: {$menuItem->category}, harga: Rp " . number_format((float) $menuItem->price, 0, ',', '.') . ")",
            'MenuItem',
            $menuItem->id,
            ['name' => $menuItem->name, 'category' => $menuItem->category, 'price' => $menuItem->price],
            null,
            $menuItem->store_id,
        );

        $menuItem->delete();

        return response()->json(['message' => 'Menu item deleted successfully']);
    }
}
