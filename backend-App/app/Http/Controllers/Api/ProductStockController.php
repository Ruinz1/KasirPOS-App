<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MenuItem;
use App\Models\ProductStockMovement;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Pencatatan barang untuk produk retail / apotek:
 * stok masuk, stok keluar, stok opname, dan kartu stok.
 */
class ProductStockController extends Controller
{
    /**
     * Ubah stok produk.
     * type = in     : tambah stok (barang datang), quantity = jumlah masuk
     *        out    : kurangi stok (rusak/hilang/kedaluwarsa), quantity = jumlah keluar
     *        adjust : stok opname, quantity = stok fisik hasil hitung
     */
    public function adjust(Request $request, MenuItem $menuItem)
    {
        if (!$request->user()->hasPermission('manage_inventory') && !$request->user()->hasPermission('manage_menu')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'type' => 'required|in:in,out,adjust',
            'quantity' => 'required|numeric|min:0',
            'note' => 'nullable|string|max:255',
            // Harga modal terbaru (opsional, saat stok masuk)
            'cost_price' => 'nullable|numeric|min:0',
            'expired_at' => 'nullable|date',
        ]);

        if ($menuItem->uses_ingredients || $menuItem->parent_id) {
            return response()->json(['message' => 'Stok item ini dihitung dari resep / item induk, tidak bisa diubah langsung.'], 422);
        }
        if ($menuItem->track_stock === false) {
            return response()->json(['message' => 'Item ini tidak melacak stok (layanan/jasa).'], 422);
        }

        $quantity = (float) $validated['quantity'];
        if ($validated['type'] !== 'adjust' && $quantity <= 0) {
            return response()->json(['message' => 'Jumlah harus lebih dari 0'], 422);
        }

        $movement = DB::transaction(function () use ($menuItem, $validated, $quantity) {
            $item = MenuItem::whereKey($menuItem->id)->lockForUpdate()->firstOrFail();
            $before = (float) $item->stock;

            $after = match ($validated['type']) {
                'in' => $before + $quantity,
                'out' => $before - $quantity,
                'adjust' => $quantity,
            };

            if ($after < 0) {
                abort(422, 'Stok tidak cukup. Stok saat ini: ' . $before);
            }

            if (isset($validated['cost_price'])) {
                $item->cost_price = $validated['cost_price'];
            }
            if (!empty($validated['expired_at'])) {
                $item->expired_at = $validated['expired_at'];
            }

            $item->stock = $after;
            MenuItem::$stockContext = [
                'type' => $validated['type'],
                'note' => $validated['note'] ?? null,
            ];
            try {
                $item->save();
            } finally {
                MenuItem::$stockContext = null;
            }

            // Kartu stok untuk opname tanpa selisih tetap dicatat agar ada jejaknya.
            if ($after === $before) {
                ProductStockMovement::create([
                    'store_id' => $item->store_id,
                    'menu_item_id' => $item->id,
                    'user_id' => auth()->id(),
                    'type' => $validated['type'],
                    'quantity' => 0,
                    'stock_before' => $before,
                    'stock_after' => $after,
                    'cost_price' => $item->cost_price,
                    'note' => $validated['note'] ?? null,
                ]);
            }

            return $item;
        });

        return response()->json($movement->fresh());
    }

    /**
     * Kartu stok satu produk.
     */
    public function movements(Request $request, MenuItem $menuItem)
    {
        if (!$request->user()->hasPermission('view_inventory') && !$request->user()->hasPermission('manage_menu')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $query = ProductStockMovement::with('user:id,name')
            ->where('menu_item_id', $menuItem->id)
            ->orderByDesc('created_at')
            ->orderByDesc('id');

        if ($request->filled('from')) {
            $query->whereDate('created_at', '>=', $request->input('from'));
        }
        if ($request->filled('to')) {
            $query->whereDate('created_at', '<=', $request->input('to'));
        }

        return response()->json([
            'movements' => $query->limit(300)->get(),
            'types' => ProductStockMovement::TYPES,
        ]);
    }
}
