<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\InventoryItem;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class InventoryController extends Controller
{
    /**
     * Display a listing of inventory items
     */
    public function index(Request $request)
    {
        $query = InventoryItem::with('store:id,name');

        // Filter cakupan stok: shared (bersama semua outlet) / outlet (khusus outlet)
        if ($request->input('scope') === 'shared') {
            $query->where('is_shared', true);
        } elseif ($request->input('scope') === 'outlet') {
            $query->where('is_shared', false);
        }

        // Filter by type if provided
        if ($request->has('type')) {
            $query->where('type', $request->type);
        }

        // Search by name
        if ($request->has('search')) {
            $query->where('name', 'like', '%' . $request->search . '%');
        }

        // Admin can filter by store_id
        if ($request->has('store_id') && $request->user()->role === 'admin') {
            $query->where('store_id', $request->store_id);
        }

        $items = $query->orderBy('created_at', 'desc')->get();

        // Add calculated fields
        $items->each(function ($item) {
            $item->value = $item->calculateValue();
            $item->stock_status = $item->getStockStatus();
            $item->is_low_stock = $item->isLowStock();
        });

        return response()->json($items);
    }

    /**
     * Store a newly created inventory item
     */
    public function store(Request $request)
    {
        // Check if user has permission
        if (!$request->user()->hasPermission('manage_inventory')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'type' => 'required|in:stock,equipment',
            'category' => 'required|string|max:255',
            
            // Stock fields (required if type is stock)
            'current_stock' => 'required_if:type,stock|nullable|numeric|min:0',
            'unit' => 'required_if:type,stock|nullable|string',
            'price_per_unit' => 'nullable|numeric|min:0',
            'min_stock' => 'required_if:type,stock|nullable|numeric|min:0',
            
            // Total price (required for both stock and equipment)
            'total_price' => 'required|numeric|min:0',
            'store_id' => 'nullable|exists:stores,id',
            
            // Equipment fields
            'status' => 'nullable|string|max:255',        // Baik, Rusak, Maintenance
            'description' => 'nullable|string',           // Keterangan
            'quantity' => 'nullable|integer|min:1',       // Jumlah unit
            'is_shared' => 'nullable|boolean',            // Stok bersama semua outlet
        ]);

        $validated['is_shared'] = $request->boolean('is_shared');
        
        // Calculate price_per_unit from total_price for stock items
        if ($validated['type'] === 'stock' && isset($validated['total_price']) && isset($validated['current_stock']) && $validated['current_stock'] > 0) {
            $validated['price_per_unit'] = $validated['total_price'] / $validated['current_stock'];
        }
        
        // If admin didn't provide store_id, use current user's store_id
        if (!isset($validated['store_id']) && $request->user()->store_id) {
            $validated['store_id'] = $request->user()->store_id;
        }

        $item = InventoryItem::create($validated);

        return response()->json($item->load('store:id,name'), 201);
    }

    /**
     * Display the specified inventory item
     */
    public function show(InventoryItem $inventoryItem)
    {
        $inventoryItem->value = $inventoryItem->calculateValue();
        $inventoryItem->stock_status = $inventoryItem->getStockStatus();
        
        return response()->json($inventoryItem);
    }

    /**
     * Update the specified inventory item
     */
    public function update(Request $request, InventoryItem $inventoryItem)
    {
        // Check if user has permission
        if (!$request->user()->hasPermission('manage_inventory')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'name' => 'sometimes|string|max:255',
            'type' => 'sometimes|in:stock,equipment',
            'category' => 'sometimes|string|max:255',
            'current_stock' => 'nullable|numeric|min:0',
            'unit' => 'nullable|string',
            'price_per_unit' => 'nullable|numeric|min:0',
            'min_stock' => 'nullable|numeric|min:0',
            'total_price' => 'nullable|numeric|min:0',
            'store_id' => 'nullable|exists:stores,id',
            'status' => 'nullable|string|max:255',
            'description' => 'nullable|string',
            'quantity' => 'nullable|integer|min:1',
            'is_shared' => 'nullable|boolean',
        ]);

        if ($request->has('is_shared')) {
            $validated['is_shared'] = $request->boolean('is_shared');
        }

        // Recalculate price_per_unit if total_price or current_stock changed for stock items
        $type = $validated['type'] ?? $inventoryItem->type;
        if ($type === 'stock') {
            $totalPrice = $validated['total_price'] ?? $inventoryItem->total_price;
            $currentStock = $validated['current_stock'] ?? $inventoryItem->current_stock;
            
            if ($totalPrice > 0 && $currentStock > 0) {
                $validated['price_per_unit'] = $totalPrice / $currentStock;
            }
        }

        $inventoryItem->update($validated);

        return response()->json($inventoryItem->load('store:id,name'));
    }

    /**
     * Bulk update inventory items
     */
    public function bulkUpdate(Request $request)
    {
        // Check if user has permission
        if (!$request->user()->hasPermission('manage_inventory')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'items' => 'required|array',
            'items.*.id' => 'required|exists:inventory_items,id',
            'items.*.current_stock' => 'required|numeric|min:0',
        ]);

        $updatedItems = [];
        foreach ($validated['items'] as $itemData) {
            $item = InventoryItem::find($itemData['id']);
            if ($item && $item->type === 'stock') {
                $item->current_stock = $itemData['current_stock'];
                
                // Recalculate price_per_unit if needed
                if ($item->total_price > 0 && $item->current_stock > 0) {
                    $item->price_per_unit = $item->total_price / $item->current_stock;
                }
                
                $item->save();
                $updatedItems[] = $item;
            }
        }

        return response()->json(['message' => 'Bulk update successful', 'data' => $updatedItems]);
    }

    /**
     * Remove the specified inventory item
     */
    /**
     * Impor inventori dari Excel. File dibaca di browser (template atau Excel
     * milik toko); yang dikirim ke sini baris-baris yang sudah dipetakan.
     *
     * Body: {
     *   rows: [{ row, name, type: stock|equipment, category, unit, current_stock,
     *            min_stock, price_per_unit, total_price, quantity, status,
     *            description, is_shared }],
     *   on_duplicate: skip | update | add_stock
     * }
     * Barang dicocokkan per nama + jenis (tidak membedakan huruf besar/kecil).
     */
    public function import(Request $request)
    {
        $user = $request->user();
        if (!$user->hasPermission('manage_inventory')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        if ($user->isAllStoresMode() && !$user->isOwner()) {
            return response()->json(['message' => 'Pilih outlet terlebih dahulu.'], 422);
        }

        $validated = $request->validate([
            'rows' => 'required|array|min:1|max:2000',
            'rows.*.row' => 'nullable|integer',
            'rows.*.name' => 'nullable|string|max:255',
            'rows.*.type' => 'nullable|in:stock,equipment',
            'rows.*.category' => 'nullable|string|max:255',
            'rows.*.unit' => 'nullable|string|max:50',
            'rows.*.current_stock' => 'nullable|numeric|min:0',
            'rows.*.min_stock' => 'nullable|numeric|min:0',
            'rows.*.price_per_unit' => 'nullable|numeric|min:0',
            'rows.*.total_price' => 'nullable|numeric|min:0',
            'rows.*.quantity' => 'nullable|integer|min:0',
            'rows.*.status' => 'nullable|string|max:255',
            'rows.*.description' => 'nullable|string|max:1000',
            'rows.*.is_shared' => 'nullable|boolean',
            'on_duplicate' => 'nullable|in:skip,update,add_stock',
        ]);
        $mode = $validated['on_duplicate'] ?? 'skip';

        // Barang yang sudah ada (outlet ini + stok bersama owner) — per jenis & nama.
        $existing = InventoryItem::query()->get()
            ->keyBy(fn ($i) => $i->type . '|' . mb_strtolower(trim($i->name)));

        $result = ['created' => 0, 'updated' => 0, 'skipped' => 0, 'errors' => []];
        $seen = [];

        DB::transaction(function () use ($validated, $mode, $existing, $user, &$result, &$seen) {
            foreach ($validated['rows'] as $i => $r) {
                $rowNo = $r['row'] ?? ($i + 2);
                $name = trim((string) ($r['name'] ?? ''));
                if ($name === '') {
                    $result['errors'][] = ['row' => $rowNo, 'message' => 'Nama barang kosong'];
                    continue;
                }
                $type = $r['type'] ?? 'stock';
                $key = $type . '|' . mb_strtolower($name);
                if (isset($seen[$key])) {
                    $result['errors'][] = ['row' => $rowNo, 'message' => sprintf('"%s" muncul dua kali di file (baris %s)', $name, $seen[$key])];
                    continue;
                }
                $seen[$key] = $rowNo;

                $data = $this->importRowData($type, $r);
                $match = $existing->get($key);

                if ($match) {
                    if ($mode === 'skip') {
                        $result['skipped']++;
                        continue;
                    }
                    if ($mode === 'add_stock' && $type === 'stock') {
                        $match->current_stock = (float) $match->current_stock + (float) ($data['current_stock'] ?? 0);
                        if (!empty($r['price_per_unit']) || !empty($r['total_price'])) {
                            $match->price_per_unit = $data['price_per_unit'];
                        }
                        $match->total_price = round((float) $match->current_stock * (float) $match->price_per_unit, 2);
                    } else {
                        // Perbarui hanya kolom yang memang diisi di Excel
                        foreach ($this->filledColumns($r) as $col) {
                            if (array_key_exists($col, $data)) {
                                $match->{$col} = $data[$col];
                            }
                        }
                    }
                    $match->save();
                    $result['updated']++;
                    continue;
                }

                $data['name'] = $name;
                $data['store_id'] = $user->store_id;
                $data['is_shared'] = $user->isOwner() && !empty($r['is_shared']);
                InventoryItem::create(array_filter($data, fn ($v) => $v !== null));
                $result['created']++;
            }
        });

        if ($result['created'] || $result['updated']) {
            \App\Services\AuditLogger::log(
                $request,
                'inventory.import',
                "Impor inventori dari Excel: {$result['created']} baru, {$result['updated']} diperbarui, {$result['skipped']} dilewati",
                'InventoryItem',
                null,
                null,
                ['created' => $result['created'], 'updated' => $result['updated'], 'skipped' => $result['skipped'], 'mode' => $mode],
                $user->store_id,
            );
        }

        return response()->json($result);
    }

    /** Kolom inventori yang benar-benar diisi di baris Excel. */
    private function filledColumns(array $r): array
    {
        $cols = [];
        foreach (['category', 'unit', 'current_stock', 'min_stock', 'price_per_unit', 'total_price', 'quantity', 'status', 'description'] as $c) {
            if (isset($r[$c]) && $r[$c] !== '') {
                $cols[] = $c;
            }
        }
        // Harga satuan/total saling menghitung
        if (in_array('price_per_unit', $cols) || in_array('total_price', $cols) || in_array('current_stock', $cols)) {
            $cols = array_unique(array_merge($cols, ['price_per_unit', 'total_price']));
        }
        return $cols;
    }

    /** Lengkapi satu baris impor: nilai bawaan & hitung harga satuan/total. */
    private function importRowData(string $type, array $r): array
    {
        $num = fn ($k) => isset($r[$k]) && $r[$k] !== '' ? (float) $r[$k] : null;
        $str = fn ($k) => isset($r[$k]) && trim((string) $r[$k]) !== '' ? trim((string) $r[$k]) : null;

        if ($type === 'equipment') {
            $qty = isset($r['quantity']) && $r['quantity'] !== '' ? max(1, (int) $r['quantity']) : 1;
            $unitPrice = $num('price_per_unit');
            $total = $num('total_price') ?? ($unitPrice !== null ? $unitPrice * $qty : null);
            return [
                'type' => 'equipment',
                'category' => $str('category') ?? 'Peralatan',
                'quantity' => $qty,
                'status' => $str('status') ?? 'Baik',
                'unit' => $str('unit') ?? 'unit',
                'price_per_unit' => $unitPrice ?? ($total !== null ? round($total / $qty, 2) : 0),
                'total_price' => $total ?? 0,
                'current_stock' => 0,
                'min_stock' => 0,
                'description' => $str('description'),
            ];
        }

        $stock = $num('current_stock');
        $unitPrice = $num('price_per_unit');
        $total = $num('total_price');
        if ($unitPrice === null && $total !== null && $stock) {
            $unitPrice = round($total / $stock, 2);
        }
        if ($total === null && $unitPrice !== null && $stock !== null) {
            $total = round($unitPrice * $stock, 2);
        }

        return [
            'type' => 'stock',
            'category' => $str('category') ?? 'Bahan',
            'unit' => $str('unit') ?? 'pcs',
            'current_stock' => $stock ?? 0,
            'min_stock' => $num('min_stock') ?? 0,
            'price_per_unit' => $unitPrice ?? 0,
            'total_price' => $total ?? 0,
            'description' => $str('description'),
        ];
    }

    public function destroy(Request $request, InventoryItem $inventoryItem)
    {
        // Check if user has permission
        if (!$request->user()->hasPermission('manage_inventory')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $inventoryItem->delete();

        return response()->json(['message' => 'Inventory item deleted successfully']);
    }

    /**
     * Calculate total inventory value
     */
    public function calculateTotalValue(Request $request)
    {
        $query = InventoryItem::query();
        
        if ($request->has('store_id') && $request->user()->role === 'admin') {
            $query->where('store_id', $request->store_id);
        }

        $items = $query->get();
        
        $stockValue = $items->where('type', 'stock')->sum(function ($item) {
             return $item->calculateValue();
        });
        
        $equipmentValue = $items->where('type', 'equipment')->sum(function ($item) {
             return $item->calculateValue();
        });
        
        return response()->json([
            'stock_value' => $stockValue,
            'equipment_value' => $equipmentValue,
            'total_value' => $stockValue + $equipmentValue,
        ]);
    }
}
