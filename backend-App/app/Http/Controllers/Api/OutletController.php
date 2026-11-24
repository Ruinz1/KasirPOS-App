<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\Store;
use App\Models\StoreRole;
use App\Models\User;
use App\Models\MenuItem;
use App\Services\AuditLogger;
use App\Services\MenuCopier;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Multi outlet / cabang milik owner.
 *
 * Owner bisa membuka outlet baru (dengan jenis usaha masing-masing),
 * berpindah outlet aktif, atau melihat gabungan "Semua Outlet".
 */
class OutletController extends Controller
{
    /**
     * Daftar outlet milik owner + ringkasan hari ini.
     */
    public function index(Request $request)
    {
        $owner = $this->ownerOrFail($request);

        $outlets = Store::where('owner_id', $owner->id)
            ->withCount(['users' => fn ($q) => $q->withoutGlobalScope('store')->where('role', 'karyawan')])
            ->orderBy('created_at')
            ->get();

        $ids = $outlets->pluck('id');
        $today = Order::withoutGlobalScope('store')
            ->whereIn('store_id', $ids)
            ->whereDate('created_at', today())
            ->where('status', '!=', 'cancelled')
            ->select('store_id', DB::raw('COUNT(*) as orders_count'), DB::raw('SUM(total) as revenue'))
            ->groupBy('store_id')
            ->get()
            ->keyBy('store_id');

        $outlets->each(function (Store $outlet) use ($today) {
            $row = $today->get($outlet->id);
            $outlet->today_orders = (int) ($row->orders_count ?? 0);
            $outlet->today_revenue = (float) ($row->revenue ?? 0);
        });

        return response()->json([
            'outlets' => $outlets,
            'active_store_id' => $owner->store_id,
            'view_all_stores' => (bool) $owner->view_all_stores,
            'business_types' => Store::businessTypeOptions(),
        ]);
    }

    /**
     * Buka outlet baru. Owner langsung dipindahkan ke outlet baru tsb.
     */
    public function store(Request $request)
    {
        $owner = $this->ownerOrFail($request);

        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'business_type' => ['required', Rule::in(Store::businessTypeKeys())],
            'location' => 'nullable|string',
            // Salin pengaturan pajak dari outlet lain (opsional)
            'copy_settings_from' => 'nullable|integer',
            // Salin semua menu dari outlet lain (opsional)
            'copy_menu_from' => 'nullable|integer',
        ]);

        $config = Store::BUSINESS_TYPES[$validated['business_type']];
        $data = [
            'name' => $validated['name'],
            'business_type' => $validated['business_type'],
            'location' => $validated['location'] ?? null,
            'owner_id' => $owner->id,
            'queue_enabled' => $config['queue_default'],
        ];

        if (!empty($validated['copy_settings_from'])) {
            $source = Store::where('owner_id', $owner->id)->find($validated['copy_settings_from']);
            if ($source) {
                $data += $source->only([
                    'tax_enabled', 'tax_percentage', 'tax_name', 'tax_inclusive',
                    'delivery_base_fee', 'delivery_fee_per_km', 'delivery_max_km',
                ]);
            }
        }

        $outlet = DB::transaction(function () use ($data, $owner) {
            $outlet = Store::create($data);
            $owner->forceFill(['store_id' => $outlet->id, 'view_all_stores' => false])->save();
            User::flushOutletCache();
            StoreRole::ensureDefaultsFor($owner->id);
            return $outlet;
        });

        AuditLogger::log($request, 'outlet.buka', "Buka outlet baru \"{$outlet->name}\" ({$outlet->business_type_label})", 'Store', $outlet->id, null, null, $outlet->id);

        $copyResult = null;
        if (!empty($validated['copy_menu_from'])) {
            $source = Store::where('owner_id', $owner->id)->find($validated['copy_menu_from']);
            if ($source) {
                $copyResult = (new MenuCopier($source, $outlet))->copy();
                $this->logCopy($request, $source, $outlet, $copyResult);
            }
        }

        return response()->json([
            'outlet' => $outlet,
            'user' => $owner->fresh(),
            'menu_copy' => $copyResult,
        ], 201);
    }

    /**
     * Pindah outlet aktif, atau masuk mode "Semua Outlet".
     * Body: { store_id: number } atau { all: true }
     */
    public function switch(Request $request)
    {
        $owner = $this->ownerOrFail($request);

        $validated = $request->validate([
            'store_id' => 'nullable|integer',
            'all' => 'nullable|boolean',
        ]);

        if ($request->boolean('all')) {
            $owner->forceFill(['view_all_stores' => true])->save();
        } else {
            $storeId = $validated['store_id'] ?? null;
            abort_unless($storeId && Store::where('owner_id', $owner->id)->whereKey($storeId)->exists(), 422, 'Outlet tidak ditemukan.');
            $owner->forceFill(['store_id' => $storeId, 'view_all_stores' => false])->save();
        }

        User::flushOutletCache();

        return response()->json(['user' => $owner->fresh()]);
    }

    /**
     * Menu outlet sumber untuk dipilih saat menyalin. `exists` = sudah ada menu
     * bernama sama di outlet tujuan (default dilewati supaya tidak dobel).
     */
    public function menuItems(Request $request, int $outlet)
    {
        $owner = $this->ownerOrFail($request);
        $source = Store::where('owner_id', $owner->id)->findOrFail($outlet);
        $targetId = (int) $request->input('target_store_id', $owner->store_id);

        $existing = MenuItem::withoutGlobalScopes()->where('store_id', $targetId)
            ->pluck('name')->map(fn ($n) => mb_strtolower(trim($n)))->flip();

        $items = MenuItem::withoutGlobalScopes()
            ->where('store_id', $source->id)
            ->withCount('menuIngredients')
            ->orderBy('category')->orderBy('sort_order')->orderBy('name')
            ->get(['id', 'name', 'category', 'price', 'image', 'uses_ingredients', 'parent_id', 'status'])
            ->map(fn ($m) => [
                'id' => $m->id,
                'name' => $m->name,
                'category' => $m->category,
                'price' => (float) $m->price,
                'image' => $m->image,
                'uses_ingredients' => (bool) $m->uses_ingredients,
                'ingredients_count' => (int) $m->menu_ingredients_count,
                'parent_id' => $m->parent_id,
                'exists' => $existing->has(mb_strtolower(trim($m->name))),
            ]);

        return response()->json(['source' => $source->only(['id', 'name', 'business_type']), 'items' => $items]);
    }

    /**
     * Salin menu dari outlet lain ke outlet aktif (atau target_store_id).
     */
    public function copyMenu(Request $request)
    {
        $owner = $this->ownerOrFail($request);
        $validated = $request->validate([
            'source_store_id' => 'required|integer',
            'target_store_id' => 'nullable|integer',
            'menu_item_ids' => 'nullable|array',
            'menu_item_ids.*' => 'integer',
            'include_stock' => 'nullable|boolean',
            'skip_existing' => 'nullable|boolean',
        ]);

        $targetId = $validated['target_store_id'] ?? ($owner->view_all_stores ? null : $owner->store_id);
        abort_unless($targetId, 422, 'Pilih outlet tujuan terlebih dahulu.');
        abort_if((int) $targetId === (int) $validated['source_store_id'], 422, 'Outlet sumber dan tujuan tidak boleh sama.');

        $source = Store::where('owner_id', $owner->id)->find($validated['source_store_id']);
        $target = Store::where('owner_id', $owner->id)->find($targetId);
        abort_unless($source && $target, 422, 'Outlet tidak ditemukan.');

        // Data menu dibuat atas nama outlet tujuan, bukan mode "Semua Outlet".
        $wasAll = (bool) $owner->view_all_stores;
        if ($wasAll) {
            $owner->forceFill(['view_all_stores' => false])->saveQuietly();
            User::flushOutletCache();
        }
        try {
            $result = (new MenuCopier(
                $source,
                $target,
                (bool) ($validated['include_stock'] ?? false),
                (bool) ($validated['skip_existing'] ?? true),
            ))->copy($validated['menu_item_ids'] ?? null);
        } finally {
            if ($wasAll) {
                $owner->forceFill(['view_all_stores' => true])->saveQuietly();
                User::flushOutletCache();
            }
        }

        $this->logCopy($request, $source, $target, $result);

        return response()->json($result + ['source' => $source->name, 'target' => $target->name]);
    }

    private function logCopy(Request $request, Store $source, Store $target, array $result): void
    {
        AuditLogger::log(
            $request,
            'menu.salin_outlet',
            "Salin {$result['copied']} menu dari \"{$source->name}\" ke \"{$target->name}\"" . ($result['skipped'] ? " ({$result['skipped']} dilewati karena sudah ada)" : ''),
            'Store',
            $target->id,
            null,
            $result,
            $target->id,
        );
    }

    private function ownerOrFail(Request $request): User
    {
        $user = $request->user();
        abort_unless($user->isOwner(), 403, 'Hanya owner yang dapat mengelola outlet.');
        return $user;
    }
}
