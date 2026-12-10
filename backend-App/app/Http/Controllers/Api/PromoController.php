<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MenuItem;
use App\Models\Order;
use App\Models\Promo;
use App\Models\Store;
use App\Services\AuditLogger;
use App\Services\PromoEngine;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Kelola promo (owner / izin "Kelola Menu & Harga") dan endpoint promo untuk
 * kasir (promo aktif + preview harga keranjang).
 */
class PromoController extends Controller
{
    public function __construct(private PromoEngine $engine)
    {
    }

    // ─── Akses ────────────────────────────────────────────────────────────

    /** Outlet yang promonya boleh dikelola user ini. */
    private function manageableStoreIds(Request $request): array
    {
        $user = $request->user();
        if ($user->isAdmin()) {
            return Store::pluck('id')->map(fn ($id) => (int) $id)->all();
        }
        if (!$user->hasPermission('manage_menu')) {
            return [];
        }
        return $user->accessibleStoreIds();
    }

    /** Promo boleh diubah bila SEMUA outletnya bisa dikelola user ini. */
    private function canManage(Request $request, Promo $promo): bool
    {
        $allowed = $this->manageableStoreIds($request);
        $storeIds = $promo->stores->pluck('id')->map(fn ($id) => (int) $id)->all();
        return $storeIds && !array_diff($storeIds, $allowed);
    }

    /** Outlet untuk transaksi kasir: admin boleh menunjuk outlet, lainnya outlet aktif. */
    private function posStoreId(Request $request): ?int
    {
        $user = $request->user();
        $storeId = $request->input('store_id');
        if ($storeId && ($user->isAdmin() || in_array((int) $storeId, $user->accessibleStoreIds(), true))) {
            return (int) $storeId;
        }
        return $user->store_id ? (int) $user->store_id : null;
    }

    // ─── Kelola promo ────────────────────────────────────────────────────

    public function index(Request $request)
    {
        $allowed = $this->manageableStoreIds($request);
        if (!$allowed) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $promos = Promo::query()
            ->whereHas('stores', fn ($q) => $q->whereIn('stores.id', $allowed))
            ->with(['stores:id,name', 'menuItems:id,name,price,store_id'])
            ->orderByDesc('is_active')
            ->orderByDesc('end_date')
            ->get();

        // Pemakaian hari ini per promo per outlet (porsi & total potongan).
        $usage = DB::table('order_items')
            ->join('orders', 'orders.id', '=', 'order_items.order_id')
            ->whereIn('order_items.promo_id', $promos->pluck('id'))
            ->whereDate('orders.created_at', today())
            ->where(fn ($q) => $q->whereNull('orders.status')->orWhere('orders.status', '!=', 'cancelled'))
            ->groupBy('order_items.promo_id', 'orders.store_id')
            ->selectRaw('order_items.promo_id, orders.store_id, SUM(order_items.quantity) as units,
                COUNT(DISTINCT orders.id) as orders,
                SUM((COALESCE(order_items.original_price, order_items.price) - order_items.price) * order_items.quantity) as discount')
            ->get();

        $totals = DB::table('order_promos')
            ->join('orders', 'orders.id', '=', 'order_promos.order_id')
            ->whereIn('order_promos.promo_id', $promos->pluck('id'))
            ->where(fn ($q) => $q->whereNull('orders.status')->orWhere('orders.status', '!=', 'cancelled'))
            ->groupBy('order_promos.promo_id')
            ->selectRaw('order_promos.promo_id, COUNT(DISTINCT order_promos.order_id) as orders, SUM(order_promos.units) as units, SUM(order_promos.discount_amount) as discount')
            ->get()
            ->keyBy('promo_id');

        $now = now();
        $data = $promos->map(function (Promo $promo) use ($usage, $totals, $now) {
            $row = $promo->toArray();
            $row['status'] = $promo->statusAt($now);
            $row['menu_items'] = $promo->menuItems->map(fn ($m) => [
                'id' => $m->id,
                'name' => $m->name,
                'price' => (float) $m->price,
                'store_id' => $m->store_id,
                'promo_price' => $m->pivot->promo_price !== null ? (float) $m->pivot->promo_price : null,
            ])->values();
            $row['today'] = $usage->where('promo_id', $promo->id)->map(fn ($u) => [
                'store_id' => (int) $u->store_id,
                'units' => (int) $u->units,
                'orders' => (int) $u->orders,
                'discount' => (float) $u->discount,
            ])->values();
            $total = $totals->get($promo->id);
            $row['totals'] = [
                'orders' => (int) ($total->orders ?? 0),
                'units' => (int) ($total->units ?? 0),
                'discount' => (float) ($total->discount ?? 0),
            ];
            return $row;
        });

        return response()->json($data);
    }

    /** Pilihan outlet & menu untuk form promo. */
    public function options(Request $request)
    {
        $allowed = $this->manageableStoreIds($request);
        if (!$allowed) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $stores = Store::whereIn('id', $allowed)->orderBy('name')->get(['id', 'name']);
        $menus = MenuItem::withoutGlobalScope('store')
            ->whereIn('store_id', $allowed)
            ->orderBy('name')
            ->get(['id', 'name', 'price', 'discount_percentage', 'store_id', 'category']);

        return response()->json([
            'stores' => $stores,
            'menu_items' => $menus->map(fn ($m) => [
                'id' => $m->id,
                'name' => $m->name,
                'price' => (float) $m->price,
                'final_price' => (float) $m->getDiscountedPrice(),
                'store_id' => $m->store_id,
                'category' => $m->category,
            ])->values(),
        ]);
    }

    private function validatePromo(Request $request): array
    {
        $validated = $request->validate([
            'name' => 'required|string|max:100',
            'description' => 'nullable|string|max:1000',
            'type' => ['required', Rule::in([Promo::TYPE_SPECIAL_PRICE, Promo::TYPE_BUY_GET])],
            'apply_mode' => ['required', Rule::in([Promo::MODE_AUTO, Promo::MODE_MANUAL])],
            'verification_note' => 'nullable|string|max:255',
            'start_date' => 'required|date',
            'end_date' => 'required|date|after_or_equal:start_date',
            'daily_quota' => 'nullable|integer|min:1|max:100000',
            'quota_unit' => ['nullable', Rule::in([Promo::QUOTA_PORTION, Promo::QUOTA_ORDER])],
            'buy_qty' => 'required_if:type,buy_get|nullable|integer|min:1|max:50',
            'free_qty' => 'required_if:type,buy_get|nullable|integer|min:1|max:50',
            'max_per_order' => 'nullable|integer|min:1|max:100',
            'is_active' => 'boolean',
            'store_ids' => 'required|array|min:1',
            'store_ids.*' => 'integer',
            'menu_items' => 'required|array|min:1',
            'menu_items.*.id' => 'required|integer',
            'menu_items.*.promo_price' => 'required_if:type,special_price|nullable|numeric|min:0',
        ], [
            'store_ids.required' => 'Pilih minimal satu outlet.',
            'menu_items.required' => 'Pilih minimal satu menu.',
            'menu_items.*.promo_price.required_if' => 'Isi harga promo untuk setiap menu.',
        ]);

        $allowed = $this->manageableStoreIds($request);
        $storeIds = array_values(array_unique(array_map('intval', $validated['store_ids'])));
        if (array_diff($storeIds, $allowed)) {
            abort(response()->json(['message' => 'Ada outlet yang tidak bisa Anda kelola.'], 403));
        }

        // Menu harus milik outlet yang dipilih.
        $menuIds = array_map(fn ($m) => (int) $m['id'], $validated['menu_items']);
        $menus = MenuItem::withoutGlobalScope('store')->whereIn('id', $menuIds)->get()->keyBy('id');
        foreach ($validated['menu_items'] as $m) {
            $menu = $menus->get((int) $m['id']);
            if (!$menu || !in_array((int) $menu->store_id, $storeIds, true)) {
                abort(response()->json(['message' => 'Ada menu yang bukan milik outlet terpilih.'], 422));
            }
            if ($validated['type'] === Promo::TYPE_SPECIAL_PRICE
                && (float) $m['promo_price'] >= (float) $menu->getDiscountedPrice()) {
                abort(response()->json([
                    'message' => "Harga promo {$menu->name} harus lebih murah dari harga normalnya.",
                ], 422));
            }
        }

        $validated['store_ids'] = $storeIds;
        return $validated;
    }

    private function save(Promo $promo, array $validated, Request $request): Promo
    {
        $isBuyGet = $validated['type'] === Promo::TYPE_BUY_GET;

        DB::transaction(function () use ($promo, $validated, $isBuyGet, $request) {
            $promo->fill([
                'name' => $validated['name'],
                'description' => $validated['description'] ?? null,
                'type' => $validated['type'],
                'apply_mode' => $validated['apply_mode'],
                'verification_note' => $validated['apply_mode'] === Promo::MODE_MANUAL
                    ? ($validated['verification_note'] ?? null) : null,
                'start_date' => $validated['start_date'],
                'end_date' => $validated['end_date'],
                'daily_quota' => $validated['daily_quota'] ?? null,
                'quota_unit' => $validated['quota_unit'] ?? Promo::QUOTA_PORTION,
                'buy_qty' => $isBuyGet ? $validated['buy_qty'] : null,
                'free_qty' => $isBuyGet ? $validated['free_qty'] : null,
                'max_per_order' => $isBuyGet ? ($validated['max_per_order'] ?? null) : null,
                'is_active' => $validated['is_active'] ?? true,
            ]);
            if (!$promo->exists) {
                $firstStore = Store::find($validated['store_ids'][0]);
                $promo->owner_id = $firstStore?->owner_id ?? $request->user()->businessOwnerId();
            }
            $promo->save();

            $promo->stores()->sync($validated['store_ids']);
            $promo->menuItems()->sync(collect($validated['menu_items'])->mapWithKeys(fn ($m) => [
                (int) $m['id'] => ['promo_price' => $isBuyGet ? null : $m['promo_price']],
            ])->all());
        });

        return $promo->fresh(['stores:id,name', 'menuItems:id,name,price,store_id']);
    }

    public function store(Request $request)
    {
        $validated = $this->validatePromo($request);
        $promo = $this->save(new Promo(), $validated, $request);

        AuditLogger::log($request, 'promo.create', "Membuat promo {$promo->name}", 'Promo', $promo->id);

        return response()->json($promo, 201);
    }

    public function update(Request $request, Promo $promo)
    {
        $promo->load('stores');
        if (!$this->canManage($request, $promo)) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        // Hanya ubah status aktif (tombol on/off di daftar promo).
        if ($request->keys() === ['is_active']) {
            $promo->update(['is_active' => $request->boolean('is_active')]);
            return response()->json($promo->fresh(['stores:id,name']));
        }

        $validated = $this->validatePromo($request);
        $promo = $this->save($promo, $validated, $request);

        AuditLogger::log($request, 'promo.update', "Mengubah promo {$promo->name}", 'Promo', $promo->id);

        return response()->json($promo);
    }

    public function destroy(Request $request, Promo $promo)
    {
        $promo->load('stores');
        if (!$this->canManage($request, $promo)) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        // Riwayat di nota tetap aman: order_items menyimpan nama promo & harga.
        AuditLogger::log($request, 'promo.delete', "Menghapus promo {$promo->name}", 'Promo', $promo->id);
        $promo->delete();

        return response()->json(['message' => 'Promo dihapus']);
    }

    // ─── Untuk kasir ─────────────────────────────────────────────────────

    /** Promo yang berlaku hari ini di outlet kasir (untuk badge menu & pilihan promo manual). */
    public function active(Request $request)
    {
        $storeId = $this->posStoreId($request);
        if (!$storeId) {
            return response()->json([]);
        }

        $promos = Promo::query()
            ->runningAt($storeId, now())
            ->with(['menuItems' => fn ($q) => $q->where('menu_items.store_id', $storeId)->select('menu_items.id')])
            ->orderBy('name')
            ->get();

        $used = $this->engine->usedToday($promos, $storeId, now());

        return response()->json($promos->map(fn (Promo $p) => [
            'id' => $p->id,
            'name' => $p->name,
            'description' => $p->description,
            'type' => $p->type,
            'apply_mode' => $p->apply_mode,
            'verification_note' => $p->verification_note,
            'end_date' => $p->end_date?->toDateString(),
            'buy_qty' => $p->buy_qty,
            'free_qty' => $p->free_qty,
            'max_per_order' => $p->max_per_order,
            'daily_quota' => $p->daily_quota,
            'quota_unit' => $p->quota_unit,
            'remaining_today' => $p->daily_quota === null ? null : max(0, $p->daily_quota - ($used[$p->id] ?? 0)),
            'menu_items' => $p->menuItems->map(fn ($m) => [
                'id' => $m->id,
                'promo_price' => $m->pivot->promo_price !== null ? (float) $m->pivot->promo_price : null,
            ])->values(),
        ])->values());
    }

    /**
     * Hitung harga keranjang dengan promo, tanpa menyimpan apa pun.
     * Hasilnya sama dengan yang akan tersimpan saat pesanan dibuat (kecuali
     * kuota keburu dipakai kasir lain di antaranya).
     */
    public function preview(Request $request)
    {
        $validated = $request->validate([
            'store_id' => 'nullable|integer',
            'order_id' => 'nullable|integer',
            'auto_only' => 'nullable|boolean',
            'items' => 'present|array|max:200',
            'items.*.menu_item_id' => 'required|integer',
            'items.*.quantity' => 'required|integer|min:1',
            'items.*.additional_price' => 'nullable|numeric',
            'items.*.is_bonus' => 'nullable|boolean',
            'promo_ids' => 'nullable|array',
            'promo_ids.*' => 'integer',
            // Porsi gratis pilihan kasir: promo_id => daftar menu_item_id.
            'free_choices' => 'nullable|array',
            'free_choices.*' => 'array|max:50',
            'free_choices.*.*' => 'integer',
        ]);

        $storeId = $this->posStoreId($request);
        if (!$storeId || empty($validated['items'])) {
            return response()->json(['lines' => [], 'applied' => [], 'discount' => 0, 'messages' => [], 'quota' => [], 'choices' => []]);
        }

        // Edit / tambah pesanan: hitung di hari pesanan dibuat, dan porsi
        // pesanan itu sendiri tidak dihitung sebagai kuota terpakai (edit).
        $at = now();
        $excludeOrderId = null;
        $currentOrderId = null;
        $manualPromoIds = $validated['promo_ids'] ?? [];
        if (!empty($validated['order_id'])) {
            $order = Order::withoutGlobalScope('store')->find($validated['order_id']);
            if ($order && (int) $order->store_id === $storeId) {
                $at = $order->created_at->copy();
                $currentOrderId = $order->id;
                if (empty($validated['auto_only'])) {
                    $excludeOrderId = $order->id;
                    // Edit pesanan tanpa pilihan promo baru: promo manual yang
                    // sudah dipakai tetap berlaku (sama seperti saat disimpan).
                    if (!$request->has('promo_ids')) {
                        $manualPromoIds = $order->orderPromos()->whereNotNull('verified_by')
                            ->pluck('promo_id')->filter()->values()->all();
                    }
                }
            }
        }

        $result = $this->engine->evaluate(
            $storeId,
            PromoEngine::linesFromItems($validated['items']),
            $manualPromoIds,
            $at,
            $excludeOrderId,
            false,
            !empty($validated['auto_only']),
            $currentOrderId,
            $validated['free_choices'] ?? [],
        );

        return response()->json($result);
    }
}
