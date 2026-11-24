<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\Store;
use App\Models\StoreRole;
use App\Models\User;
use App\Services\AuditLogger;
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

        return response()->json([
            'outlet' => $outlet,
            'user' => $owner->fresh(),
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

    private function ownerOrFail(Request $request): User
    {
        $user = $request->user();
        abort_unless($user->isOwner(), 403, 'Hanya owner yang dapat mengelola outlet.');
        return $user;
    }
}
