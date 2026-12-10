<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Order;
use App\Models\OrderItem;
use App\Models\MenuItem;
use App\Models\InventoryItem;
use App\Models\InventoryUsageLog;
use App\Models\Member;
use App\Models\Table;
use App\Models\Store;
use App\Models\OrderItemBatch;
use App\Models\OrderPromo;
use App\Models\Promo;
use App\Services\PromoEngine;
use App\Jobs\SendOrderPointsWhatsAppJob;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class OrderController extends Controller
{
    /**
     * Display a listing of orders
     */
    public function index(Request $request)
    {
        $query = Order::with(['user', 'items.menuItem', 'table', 'payments', 'parkingTickets']);
        
        // Remove default status filter so we can see all orders (including cancelled)
        // Frontend will handle the display coloring
        if ($request->has('status')) {
            $query->where('status', $request->status);
        }

        // Kasir can only see their own orders, even if they have view_reports permission
        if ($request->user()->isKasir()) {
            $query->where('user_id', $request->user()->id);
        }

        // Filter by store_id (only for admin)
        if ($request->has('store_id') && $request->user()->role === 'admin') {
            $query->where('store_id', $request->store_id);
        }

        // Filter by user_id (for owner/admin to see specific kasir's orders)
        if ($request->has('user_id') && !$request->user()->isKasir()) {
            $query->where('user_id', $request->user_id);
        }

        // Filter by date range
        // Laporan: sumber bon (system / offline / manual)
        if ($request->filled('entry_source')) {
            $query->where('entry_source', $request->input('entry_source'));
        }

        // Laporan: hanya bon yang pernah diedit
        if ($request->boolean('edited')) {
            $query->where('edit_count', '>', 0);
        }

        if ($request->has('start_date')) {
            $query->whereDate('created_at', '>=', $request->start_date);
        }
        if ($request->has('end_date')) {
            $query->whereDate('created_at', '<=', $request->end_date);
        }

        $orders = $query->orderBy('created_at', 'desc')->get();

        return response()->json($orders);
    }

    /**
     * Tentukan bahan yang benar-benar dipotong untuk sebuah item pesanan
     * berdasarkan pilihan Tipe (selected_type_id) & bahan opsional yang dihilangkan
     * (removed_ingredient_ids). Mengembalikan daftar per-unit [{inventory_item_id, amount}].
     *
     * selected_type_id & removed_ingredient_ids memakai id baris menu_ingredient
     * (bukan inventory_item_id) agar item custom tanpa stok pun bisa dipilih/dihilangkan.
     *
     * Aturan peran (dikunci per id menu_ingredient):
     *  - fixed    : selalu masuk.
     *  - option   : masuk hanya jika id == selected_type_id
     *               (fallback ke opsi is_default bila kasir tak mengirim pilihan).
     *  - optional : masuk kecuali id ada di removed_ingredient_ids.
     * Item tanpa inventory (custom) tak memotong stok — hanya info dapur/antrian.
     */
    private function resolveItemDeductions(MenuItem $menuItem, array $item): array
    {
        $deductions = [];
        if (!$menuItem->uses_ingredients) {
            return $deductions;
        }

        $selectedTypeId = isset($item['selected_type_id']) && $item['selected_type_id'] !== null
            ? (int)$item['selected_type_id']
            : null;
        $removed = array_map('intval', $item['removed_ingredient_ids'] ?? []);
        $note = (string)($item['note'] ?? '');

        // Fallback dari catatan "Tipe: X" bila id eksplisit tak dikirim
        // (mis. dari dialog edit antrian yang hanya mengirim note).
        if ($selectedTypeId === null && $note !== '' && preg_match('/Tipe:\s*([^.]+)/i', $note, $m)) {
            $typeName = mb_strtolower(trim($m[1]));
            foreach ($menuItem->menuIngredients as $ing) {
                if (($ing->role ?? 'fixed') === 'option') {
                    $name = $ing->label ?: optional($ing->inventoryItem)->name;
                    if ($name !== null && mb_strtolower(trim($name)) === $typeName) {
                        $selectedTypeId = (int)$ing->id;
                        break;
                    }
                }
            }
        }

        // Fallback dari catatan "Tanpa: A, B" bila daftar dihilangkan tak dikirim.
        if (empty($removed) && $note !== '' && preg_match('/Tanpa:\s*([^.]+)/i', $note, $m2)) {
            $removedNames = array_map(fn($s) => mb_strtolower(trim($s)), explode(',', $m2[1]));
            foreach ($menuItem->menuIngredients as $ing) {
                if (($ing->role ?? 'fixed') === 'optional') {
                    $name = $ing->label ?: optional($ing->inventoryItem)->name;
                    if ($name !== null && in_array(mb_strtolower(trim($name)), $removedNames, true)) {
                        $removed[] = (int)$ing->id;
                    }
                }
            }
        }

        // Fallback tipe default bila tetap tak diketahui.
        if ($selectedTypeId === null) {
            foreach ($menuItem->menuIngredients as $ing) {
                if (($ing->role ?? 'fixed') === 'option' && $ing->is_default) {
                    $selectedTypeId = (int)$ing->id;
                    break;
                }
            }
            if ($selectedTypeId === null) {
                foreach ($menuItem->menuIngredients as $ing) {
                    if (($ing->role ?? 'fixed') === 'option') {
                        $selectedTypeId = (int)$ing->id;
                        break;
                    }
                }
            }
        }

        foreach ($menuItem->menuIngredients as $ing) {
            $role = $ing->role ?? 'fixed';
            $rowId = (int)$ing->id;

            if ($role === 'option' && $rowId !== $selectedTypeId) {
                continue; // hanya tipe terpilih
            }
            if ($role === 'optional' && in_array($rowId, $removed, true)) {
                continue; // dihilangkan oleh kasir
            }

            // Item custom (tanpa inventory) tak memotong stok.
            $inventoryItem = $ing->inventoryItem;
            if (!($inventoryItem && $inventoryItem->type === 'stock')) {
                continue;
            }

            $deductions[] = [
                'inventory_item_id' => (int)$ing->inventory_item_id,
                'amount' => (float)$ing->amount,
            ];
        }

        return $deductions;
    }

    /** Buffer sementara untuk usage logs yang akan di-flush setelah OrderItem dibuat */
    private array $pendingUsageLogs = [];

    /**
     * Flush pending usage logs ke DB, diikat ke order & order_item.
     */
    private function flushUsageLogs(int $storeId, int $orderId, int $orderItemId): void
    {
        $today = now()->toDateString();
        foreach ($this->pendingUsageLogs as $log) {
            InventoryUsageLog::create(array_merge($log, [
                'store_id'      => $storeId,
                'order_id'      => $orderId,
                'order_item_id' => $orderItemId,
                'usage_date'    => $today,
            ]));
        }
        $this->pendingUsageLogs = [];
    }

    /**
     * Cek ketersediaan lalu potong stok bahan untuk item pesanan yang pakai bahan.
     * Mengembalikan ['deductions' => [...per-unit...], 'cogs' => cogsPerUnit].
     * Melempar exception bila stok kurang.
     */
    private function applyIngredientDeductions(MenuItem $menuItem, array $item): array
    {
        $quantity = (int)$item['quantity'];
        $deductions = $this->resolveItemDeductions($menuItem, $item);

        // Cek semua ketersediaan dulu sebelum memotong.
        foreach ($deductions as $d) {
            $ing = $menuItem->menuIngredients->firstWhere('inventory_item_id', $d['inventory_item_id']);
            $inventoryItem = $ing ? $ing->inventoryItem : null;
            if ($inventoryItem && $inventoryItem->current_stock < ($d['amount'] * $quantity)) {
                throw new \Exception("Insufficient stock for {$inventoryItem->name}");
            }
        }

        // Potong stok & hitung COGS aktual.
        $cogsPerUnit = 0;
        foreach ($deductions as $d) {
            $ing = $menuItem->menuIngredients->firstWhere('inventory_item_id', $d['inventory_item_id']);
            $inventoryItem = $ing ? $ing->inventoryItem : null;
            if (!$inventoryItem) {
                continue;
            }
            $totalDeducted = $d['amount'] * $quantity;
            $inventoryItem->current_stock -= $totalDeducted;
            $inventoryItem->save();
            $cogsPerUnit += $d['amount'] * (float)$inventoryItem->price_per_unit;

            // Catat ke usage log (context order)
            $this->pendingUsageLogs[] = [
                'inventory_item_id' => $inventoryItem->id,
                'quantity_used'     => $totalDeducted,
                'unit'              => $inventoryItem->unit,
                'price_per_unit'    => (float)$inventoryItem->price_per_unit,
                'cost_amount'       => round($totalDeducted * (float)$inventoryItem->price_per_unit, 2),
                'usage_type'        => 'order',
            ];
        }

        return ['deductions' => $deductions, 'cogs' => $cogsPerUnit];
    }

    /**
     * Kembalikan stok dari sebuah OrderItem saat pesanan diedit/dihapus.
     * Pakai snapshot ingredient_deductions bila ada; jika tidak (data lama),
     * fallback ke semua menuIngredients (perilaku lama).
     */
    private function restoreOrderItemStock(OrderItem $orderItem): void
    {
        $menuItem = $orderItem->menuItem;
        if (!$menuItem) {
            return;
        }
        $quantity = (int)$orderItem->quantity;

        // Menu berbasis stok menu-level (bukan bahan)
        if (!$menuItem->uses_ingredients) {
            $stockItem = $menuItem->parent ?: $menuItem;
            $perUnit = $menuItem->parent
                ? $menuItem->portion_value
                : ((float)$orderItem->variant_stock_deduction ?: 1);
            if ($menuItem->tracksMenuStock()) {
                $stockItem->stock += $quantity * $perUnit;
                $stockItem->save();
            }
            return;
        }

        // Menu berbasis bahan: pakai snapshot bila tersedia.
        $snapshot = $orderItem->ingredient_deductions;
        if (is_array($snapshot) && count($snapshot) > 0) {
            foreach ($snapshot as $d) {
                $inventoryItem = InventoryItem::find($d['inventory_item_id'] ?? null);
                if ($inventoryItem && $inventoryItem->type === 'stock') {
                    $inventoryItem->current_stock += ((float)($d['amount'] ?? 0) * $quantity);
                    $inventoryItem->save();
                }
            }
            return;
        }

        // Fallback data lama: kembalikan semua bahan.
        foreach ($menuItem->menuIngredients as $ingredient) {
            $inventoryItem = $ingredient->inventoryItem;
            if ($inventoryItem && $inventoryItem->type === 'stock') {
                $inventoryItem->current_stock += ($ingredient->amount * $quantity);
                $inventoryItem->save();
            }
        }
    }

    /**
     * Terapkan promo ke item payload. Mengembalikan [item terpecah, hasil engine].
     * Item yang hanya sebagian porsinya kena promo dipecah jadi beberapa baris,
     * masing-masing membawa `_promo` (harga promo, nama, harga normal).
     */
    private function applyPromos(
        $storeId,
        array $items,
        array $manualPromoIds,
        \Carbon\CarbonInterface $at,
        ?int $excludeOrderId = null,
        bool $autoOnly = false,
        ?int $currentOrderId = null,
        array $freeChoices = [],
    ): array {
        if (!$storeId) {
            return [$items, null];
        }

        $result = app(PromoEngine::class)->evaluate(
            (int) $storeId,
            PromoEngine::linesFromItems($items),
            $manualPromoIds,
            $at,
            $excludeOrderId,
            true,
            $autoOnly,
            $currentOrderId,
            $freeChoices,
        );

        return [PromoEngine::expandItems($items, $result), $result];
    }

    /**
     * Catat promo yang dipakai pesanan (jejak audit). Promo manual menyimpan
     * kasir yang mengecek syaratnya; saat edit, pemeriksa lama dipertahankan.
     *
     * @param  array<int, string|null>  $references  promo_id => catatan bukti
     */
    private function recordOrderPromos(
        Order $order,
        ?array $result,
        array $references,
        int $userId,
        ?\Illuminate\Support\Collection $previous = null,
        bool $append = false,
    ): void {
        if (!$append) {
            $order->orderPromos()->delete();
        }

        foreach ($result['applied'] ?? [] as $applied) {
            if ($append) {
                $existing = $order->orderPromos()->where('promo_id', $applied['promo_id'])->first();
                if ($existing) {
                    $existing->units += $applied['units'];
                    $existing->discount_amount = (float) $existing->discount_amount + $applied['discount'];
                    $existing->save();
                    continue;
                }
            }

            $isManual = $applied['apply_mode'] === Promo::MODE_MANUAL;
            $prev = $previous?->firstWhere('promo_id', $applied['promo_id']);

            OrderPromo::create([
                'order_id' => $order->id,
                'promo_id' => $applied['promo_id'],
                'promo_name' => $applied['name'],
                'units' => $applied['units'],
                'discount_amount' => $applied['discount'],
                'verified_by' => $isManual ? ($prev->verified_by ?? $userId) : null,
                'reference' => $references[$applied['promo_id']] ?? $prev?->reference,
            ]);
        }
    }

    /**
     * Store a newly created order
     */
    public function store(Request $request)
    {
        $validated = $request->validate([
            'customer_name' => 'nullable|string|max:255',
            'member_id' => 'nullable|exists:members,id',
            'points_redeemed' => 'nullable|integer|min:0',
            'send_points_wa' => 'nullable|boolean',
            'payment_method' => 'nullable|in:cash,card,qris',
            'payment_status' => 'nullable|in:paid,pending',
            'order_type' => 'required|in:dine_in,takeaway,delivery',
            'table_id' => 'nullable|exists:tables,id',
            'paid_amount' => 'nullable|numeric|min:0',
            'initial_cash' => 'nullable|numeric|min:0',
            'items' => 'required|array|min:1',
            'items.*.menu_item_id' => 'required|exists:menu_items,id',
            'items.*.quantity' => 'required|integer|min:1',
            'items.*.note' => 'nullable|string',
            'items.*.is_takeaway' => 'boolean',
            'items.*.is_bonus' => 'nullable|boolean',
            'items.*.additional_price' => 'nullable|numeric|min:0',
            'items.*.variant_stock_deduction' => 'nullable|numeric|min:0',
            'items.*.selected_type_id' => 'nullable|integer|exists:menu_ingredients,id',
            'items.*.removed_ingredient_ids' => 'nullable|array',
            'items.*.removed_ingredient_ids.*' => 'integer',
            'store_id' => 'nullable|exists:stores,id',
            // Delivery fields
            'delivery_fee' => 'nullable|integer|min:0',
            'customer_latitude' => 'nullable|numeric|between:-90,90',
            'customer_longitude' => 'nullable|numeric|between:-180,180',
            'delivery_distance_km' => 'nullable|numeric|min:0',
            'customer_address' => 'nullable|string|max:500',
            // Catatan transaksi (mis. No. resep & nama dokter di apotek)
            'customer_notes' => 'nullable|string|max:500',
            // Tagihan dari nomor Antrian Layanan (klinik / apotek)
            'queue_ticket_id' => 'nullable|integer',
            // Bon offline (dibuat saat internet putus) — jam asli transaksi
            'offline_queued_at' => 'nullable|date',
            // Bon manual (dicatat di kertas saat sistem down, diinput belakangan)
            'entry_source' => 'nullable|in:system,manual',
            'occurred_at' => 'required_if:entry_source,manual|nullable|date',
            'manual_reference' => 'nullable|string|max:50',
            'manual_reason' => 'required_if:entry_source,manual|nullable|string|max:255',
            // Parkir langsung dari kasir: kendaraan pelanggan ikut ditagih di bon ini
            'parking' => 'nullable|array|max:30',
            'parking.*.vehicle_type' => 'required|in:motor,mobil',
            'parking.*.is_ojol' => 'nullable|boolean',
            'parking.*.plate_number' => 'nullable|string|max:20',
            // Promo manual yang dipilih kasir setelah mengecek syaratnya
            'promos' => 'nullable|array|max:10',
            'promos.*.id' => 'required|integer',
            'promos.*.reference' => 'nullable|string|max:100',
            // Porsi gratis pilihan kasir: promo_id => daftar menu_item_id.
            'free_choices' => 'nullable|array',
            'free_choices.*' => 'array|max:50',
            'free_choices.*.*' => 'integer',
        ]);

        // Tentukan sumber bon & jam transaksi aslinya.
        $entrySource = 'system';
        $occurredAt = null;
        if (($validated['entry_source'] ?? null) === 'manual') {
            $entrySource = 'manual';
            $occurredAt = \Carbon\Carbon::parse($validated['occurred_at'])->setTimezone(config('app.timezone'));
            if ($occurredAt->gt(now()->addMinutes(5))) {
                return response()->json(['message' => 'Jam transaksi manual tidak boleh di masa depan.'], 422);
            }
            if ($occurredAt->lt(now()->subDays(31)) && !$request->user()->isOwner()) {
                return response()->json(['message' => 'Bon manual lebih dari 31 hari hanya bisa diinput owner.'], 422);
            }
        } elseif (!empty($validated['offline_queued_at'])) {
            $entrySource = 'offline';
            $occurredAt = \Carbon\Carbon::parse($validated['offline_queued_at'])->setTimezone(config('app.timezone'));
            if ($occurredAt->gt(now())) {
                $occurredAt = now();
            }
        }
        
        $storeId = null;
        if (isset($validated['store_id'])) {
             // Explicitly provided (e.g. by admin)
             $storeId = $validated['store_id'];
        } elseif ($request->user()->store_id) {
             // Fallback to user's store
             $storeId = $request->user()->store_id;
        }

        // Shift kasir: bon offline/manual tidak diwajibkan (dibuat di luar jam laci),
        // tapi tetap ditempelkan ke shift yang terbuka bila ada.
        $shift = \App\Support\ShiftGuard::require($request->user(), $storeId, $entrySource === 'system');

        // Tarif pajak toko di-snapshot ke pesanan supaya nota lama tetap benar
        // walau tarif diubah setelah transaksi.
        $store = $storeId ? Store::find($storeId) : null;
        $taxPercentage = $store ? $store->effectiveTaxPercentage() : 0.0;
        // Mode pajak ikut di-snapshot: inclusive = harga menu sudah termasuk pajak.
        $taxInclusive = $store ? $store->isTaxInclusive() : false;

        // Set default payment_status if not provided
        // Jika payment_method null (Bayar Nanti), payment_status = pending
        if (empty($validated['payment_method'])) {
            $validated['payment_status'] = 'pending';
        } elseif ($validated['payment_method'] === 'qris') {
            $validated['payment_status'] = 'paid';
        } elseif (!isset($validated['payment_status'])) {
            $validated['payment_status'] = (isset($validated['paid_amount']) && $validated['paid_amount'] > 0) ? 'paid' : 'pending';
        }

        DB::beginTransaction();
        try {
            // Calculate daily_number (reset every day)
            $today = ($occurredAt ?? now())->copy()->startOfDay();
            $dailyNumber = Order::where('store_id', $storeId)
                ->whereDate('created_at', $today)
                ->count() + 1;

            // Validate & redeem points before creating order
            $member = null;
            $pointsRedeemed = (int)($validated['points_redeemed'] ?? 0);
            if (!empty($validated['member_id'])) {
                $member = Member::findOrFail($validated['member_id']);
                if ($pointsRedeemed > 0 && $member->total_points < $pointsRedeemed) {
                    throw new \Exception("Poin tidak cukup. Tersisa: {$member->total_points} poin");
                }
            }

            $order = Order::create([
                'user_id' => $request->user()->id,
                'cashier_shift_id' => $shift?->id,
                'paid_shift_id' => ($validated['payment_status'] ?? null) === 'paid' ? $shift?->id : null,
                'customer_name' => $validated['customer_name'],
                'member_id' => $validated['member_id'] ?? null,
                'points_redeemed' => $pointsRedeemed > 0 ? $pointsRedeemed : null,
                'payment_method' => $validated['payment_method'],
                'payment_status' => $validated['payment_status'],
                'order_type' => $validated['order_type'],
                'paid_amount' => $validated['paid_amount'] ?? null,
                'initial_cash' => $validated['initial_cash'] ?? null,
                'change_amount' => null, // Will be calculated after total
                'daily_number' => $dailyNumber,
                'total' => 0,
                'subtotal' => 0,
                'tax_percentage' => $taxPercentage,
                'tax_amount' => 0,
                'tax_inclusive' => $taxInclusive,
                'cogs' => 0,
                'profit' => 0,
                'store_id' => $storeId,
                // Delivery fields
                'delivery_fee' => $validated['delivery_fee'] ?? null,
                'customer_latitude' => $validated['customer_latitude'] ?? null,
                'customer_longitude' => $validated['customer_longitude'] ?? null,
                'delivery_distance_km' => $validated['delivery_distance_km'] ?? null,
                'customer_address' => $validated['customer_address'] ?? null,
                'customer_notes' => $validated['customer_notes'] ?? null,
                'entry_source' => $entrySource,
                'manual_reference' => $entrySource === 'manual' ? ($validated['manual_reference'] ?? null) : null,
                'manual_reason' => $entrySource === 'manual' ? ($validated['manual_reason'] ?? null) : null,
            ]);

            // Bon offline / manual: created_at = jam transaksi asli (laporan per hari
            // tetap benar), entered_at = kapan bon masuk ke sistem.
            if ($occurredAt) {
                $order->created_at = $occurredAt;
                $order->entered_at = now();
                $order->save();
            }

            // Hubungkan nomor antrian layanan dengan tagihan ini (satu tiket = satu tagihan)
            if (!empty($validated['queue_ticket_id'])) {
                \App\Models\QueueTicket::withoutGlobalScope('store')
                    ->where('id', $validated['queue_ticket_id'])
                    ->where('store_id', $storeId)
                    ->whereNull('order_id')
                    ->update(['order_id' => $order->id]);
            }

            // Promo: item dipecah sesuai harga promo. Baris promo dikunci selama
            // transaksi supaya dua kasir tidak memakai sisa kuota harian yang sama.
            [$orderItems, $promoResult] = $this->applyPromos(
                $storeId,
                $validated['items'],
                array_column($validated['promos'] ?? [], 'id'),
                ($occurredAt ?? now())->copy(),
                null,
                false,
                null,
                $validated['free_choices'] ?? [],
            );

            $total = 0;
            $cogs = 0;

            foreach ($orderItems as $item) {
                $menuItem = MenuItem::with(['menuIngredients.inventoryItem', 'parent'])->findOrFail($item['menu_item_id']);
                
                // Determine target item for stock (Self or Parent)
                $stockItem = $menuItem->parent ?: $menuItem;
                // Use variant_stock_deduction if provided (allows different stock cuts per variant)
                $variantStockDeduction = isset($item['variant_stock_deduction']) && $item['variant_stock_deduction'] > 0
                    ? (float)$item['variant_stock_deduction']
                    : 1.0;
                $deductionAmount = $item['quantity'] * ($menuItem->parent ? $menuItem->portion_value : $variantStockDeduction);
                
                // Check stock availability (menu-level stock)
                if ($menuItem->tracksMenuStock() && $stockItem->stock < $deductionAmount) {
                    throw new \Exception("Insufficient stock for {$menuItem->name} (Available: " . (float)$stockItem->stock . ")");
                }
                $this->assertNotExpired($menuItem);

                // Cek & potong stok bahan sesuai pilihan Tipe / bahan opsional.
                $ingredientResult = $this->applyIngredientDeductions($menuItem, $item);

                // Create order item with discounted price + additional price (variants)
                $discountedPrice = $menuItem->getDiscountedPrice();
                $additionalPrice = isset($item['additional_price']) ? (float)$item['additional_price'] : 0;
                $finalPrice = $discountedPrice + $additionalPrice;

                // Harga promo (lihat PromoEngine) menggantikan harga normal porsi ini.
                $promoSplit = $item['_promo'] ?? null;
                if ($promoSplit) {
                    $finalPrice = (float) $promoSplit['price'];
                }

                // Item bonus tukar poin: gratis (harga 0), hanya sah bila ada member yang menukar poin.
                $isBonus = !empty($item['is_bonus']);
                if ($isBonus) {
                    if (!$member || $pointsRedeemed <= 0) {
                        throw new \Exception("Item bonus hanya berlaku untuk penukaran poin member");
                    }
                    $finalPrice = 0;
                }

                $orderItem = OrderItem::create([
                    'order_id' => $order->id,
                    'menu_item_id' => $menuItem->id,
                    'quantity' => $item['quantity'],
                    'price' => $finalPrice, // Use final price with variants
                    'promo_id' => $promoSplit['promo_id'] ?? null,
                    'promo_name' => $promoSplit['promo_name'] ?? null,
                    'original_price' => $promoSplit['original_price'] ?? null,
                    'note' => $item['note'] ?? null,
                    'is_takeaway' => $item['is_takeaway'] ?? false,
                    'variant_stock_deduction' => isset($item['variant_stock_deduction']) ? (float)$item['variant_stock_deduction'] : 1.0,
                    'ingredient_deductions' => $menuItem->uses_ingredients ? $ingredientResult['deductions'] : null,
                ]);

                // Reduce menu-level stock (non-ingredient menus)
                if (!$menuItem->uses_ingredients) {
                    if ($menuItem->tracksMenuStock()) {
                        $stockItem->stock -= $deductionAmount;
                    }
                    $stockItem->save();
                } else {
                    // Flush ingredient usage logs yang sudah di-buffer
                    $this->flushUsageLogs($storeId, $order->id, $orderItem->id);
                }

                // Calculate totals using discounted price
                $itemTotal = $finalPrice * $item['quantity'];
                $itemCogs = ($menuItem->uses_ingredients ? $ingredientResult['cogs'] : $menuItem->calculateCOGS()) * $item['quantity'];
                
                $total += $itemTotal;
                $cogs += $itemCogs;
            }

            // Update order totals (termasuk ongkir untuk delivery, lalu pajak di atasnya)
            $deliveryFee = isset($validated['delivery_fee']) ? (int)$validated['delivery_fee'] : 0;
            $gross = $total + $deliveryFee;

            if ($taxInclusive) {
                // Harga menu sudah termasuk pajak: tagihan = harga menu, pajak
                // dikeluarkan dari dalamnya (harga x p / (100 + p)).
                $taxAmount = $taxPercentage > 0
                    ? round($gross * $taxPercentage / (100 + $taxPercentage))
                    : 0;
                $subtotal = $gross - $taxAmount;
                $grandTotal = $gross;
            } else {
                // Harga menu belum termasuk pajak: pajak ditambahkan di atasnya.
                $taxAmount = $taxPercentage > 0 ? round($gross * $taxPercentage / 100) : 0;
                $subtotal = $gross;
                $grandTotal = $gross + $taxAmount;
            }

            // Parkir ikut ditagih di bon ini (tidak kena pajak, bukan penjualan).
            // Ojol (Grab/Gojek) tercatat tapi gratis.
            $parkingVehicles = ($store && $store->hasFeature('parking')) ? ($validated['parking'] ?? []) : [];
            $parkingFee = 0;
            foreach ($parkingVehicles as $vehicle) {
                $parkingFee += !empty($vehicle['is_ojol']) ? 0 : $store->parkingFeeFor($vehicle['vehicle_type']);
            }
            $grandTotal += $parkingFee;

            $order->subtotal = $subtotal;
            $order->tax_percentage = $taxPercentage;
            $order->tax_amount = $taxAmount;
            $order->tax_inclusive = $taxInclusive;
            $order->parking_fee = $parkingFee;
            $order->total = $grandTotal;
            $order->cogs = $cogs;
            // Pajak bukan pendapatan toko (titipan untuk negara), jadi laba dihitung
            // dari nilai sebelum pajak.
            $order->profit = $subtotal - $cogs;
            $order->promo_discount = $promoResult['discount'] ?? 0;

            // Set paid_amount and change_amount based on payment method
            // Catatan: semua perhitungan pembayaran memakai $grandTotal (sudah termasuk pajak).
            if ($order->payment_method === 'qris' || $order->payment_method === 'card') {
                // QRIS and Card: paid_amount always equals total
                $order->paid_amount = $grandTotal;
                $order->change_amount = 0;
            } elseif ($order->payment_method === 'cash') {
                // Cash: use provided paid_amount or default to total
                if (!$order->paid_amount) {
                    $order->paid_amount = $grandTotal;
                }
                // Calculate change if paid enough
                if ($order->paid_amount >= $grandTotal) {
                    $order->change_amount = $order->paid_amount - $grandTotal;
                } else {
                    $order->change_amount = 0;
                }
            } else {
                // payment_method = null (Bayar Nanti): tidak ada pembayaran saat ini
                $order->paid_amount = null;
                $order->change_amount = null;
            }
            
            
            $order->save();

            $this->recordOrderPromos(
                $order,
                $promoResult,
                collect($validated['promos'] ?? [])->pluck('reference', 'id')->all(),
                $request->user()->id,
            );

            // Assign meja untuk dine-in sesuai pilihan meja di form kasir, baik pesanan sudah
            // lunas maupun bayar nanti. Untuk pesanan bayar nanti, meja ditandai terisi sekarang
            // lalu otomatis dikosongkan begitu pesanan dilunasi (lihat updatePayment).
            // Meja boleh sedang terisi order lain: pesanan tambahan di meja yang sama dibuat sebagai
            // nota baru terpisah, dan meja tsb dialihkan mengikuti nota terbaru ini.
            if (!empty($validated['table_id']) && $validated['order_type'] === 'dine_in') {
                $table = Table::find($validated['table_id']);
                if ($table) {
                    $order->table_id = $table->id;
                    $order->save();

                    // Meja hanya dialihkan ke nota ini jika meja belum dipegang nota lunas yang
                    // masih menunggu pengembalian nomor meja. Kalau dialihkan ke nota "bayar nanti",
                    // pelunasan nota tambahan akan mengosongkan meja sebelum nomornya dikembalikan.
                    $heldByPaidOrder = $table->status === 'occupied'
                        && $table->current_order_id
                        && $table->current_order_id != $order->id
                        && optional(Order::find($table->current_order_id))->payment_status === 'paid';

                    if (!$heldByPaidOrder) {
                        $table->status = 'occupied';
                        $table->current_order_id = $order->id;
                        $table->save();
                    }
                }
            }

            // Karcis parkir kendaraan pelanggan, ditautkan ke bon & meja
            foreach ($parkingVehicles as $vehicle) {
                \App\Models\ParkingTicket::issue($store, $request->user()->id, $vehicle + [
                    'order_id' => $order->id,
                    'table_id' => $order->table_id,
                ]);
            }

            // Handle member points
            if ($member) {
                // Redeem points (deduct)
                if ($pointsRedeemed > 0) {
                    $member->redeemPoints($pointsRedeemed, $order->id, "Redeem reward - Order #{$order->daily_number}");
                }

                // Earn points only on paid orders (Rp 10.000 = 1 poin)
                if ($order->payment_status === 'paid') {
                    $pointsEarned = (int)floor($order->total / 10000);
                    if ($pointsEarned > 0) {
                        $member->addPoints($pointsEarned, $order->id, "Belanja Rp " . number_format($order->total, 0, ',', '.') . " - Order #{$order->daily_number}");
                        $order->points_earned = $pointsEarned;
                        $order->save();
                    }
                }
            }

            DB::commit();

            if ($entrySource === 'manual') {
                \App\Services\AuditLogger::log(
                    $request,
                    'order.input_manual',
                    "Input bon manual #{$order->daily_number}" . ($order->manual_reference ? " (bon kertas {$order->manual_reference})" : '')
                        . " jam asli " . $order->created_at->format('d/m/Y H:i') . " · alasan: {$order->manual_reason} · total Rp " . number_format((float) $order->total, 0, ',', '.'),
                    'Order',
                    $order->id,
                    null,
                    ['created_at' => $order->created_at->toDateTimeString(), 'entered_at' => optional($order->entered_at)->toDateTimeString(), 'total' => $order->total],
                    $order->store_id,
                );
            }

            // Kirim template WA "poin_transaksi" bila member dapat poin ATAU menukar poin
            // (transaksi redeem-only tetap dikirimi supaya member tahu sisa poinnya).
            // Dikirim lewat queue job agar checkout kasir tidak menunggu API WhatsApp;
            // status pengiriman bisa dipoll lewat GET /orders/{order}/wa-points-status.
            $sendPointsWa = $validated['send_points_wa'] ?? true;
            if ($sendPointsWa && $member && $order->payment_status === 'paid'
                && ($order->points_earned > 0 || $pointsRedeemed > 0)) {
                $order->update(['wa_points_status' => 'queued']);
                SendOrderPointsWhatsAppJob::dispatch($order->id);
            }

            $order->load(['items.menuItem', 'user', 'member', 'parkingTickets', 'payments']);
            $data = $order->toArray();
            return response()->json($data, 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['message' => 'Failed to create order', 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Display the specified order
     */
    public function show(Request $request, Order $order)
    {
        // Kasir can only see their own orders
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $order->load(['items.menuItem', 'user', 'store', 'table', 'payments', 'parkingTickets']);

        return response()->json($order);
    }

    /**
     * Status pengiriman WhatsApp poin transaksi (dikirim async via queue job).
     * Dipoll frontend setelah checkout untuk menampilkan toast begitu job selesai.
     */
    public function waPointsStatus(Request $request, Order $order)
    {
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        return response()->json([
            'wa_points_status' => $order->wa_points_status,
            'wa_points_sent_at' => $order->wa_points_sent_at,
        ]);
    }
    /**
     * Update order (e.g. for settling pending payment)
     */
    public function update(Request $request, Order $order)
    {
        // Kasir can only update their own orders unless admin/owner
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'payment_status' => 'required|in:paid,pending',
            'payment_method' => 'sometimes|in:cash,card,qris',
            'paid_amount' => 'nullable|numeric|min:0',
            'second_payment_method' => 'nullable|in:cash,card,qris',
            'second_paid_amount' => 'nullable|numeric|min:0',
            'send_points_wa' => 'nullable|boolean',
        ]);

        if ($order->payments()->exists()) {
            return response()->json([
                'message' => 'Bon ini sedang dibayar per orang. Lanjutkan lewat "Bayar per Orang" atau hapus dulu pembayaran per orangnya.',
            ], 422);
        }

        // Uang pelunasan masuk ke laci shift yang sedang melayani (bukan shift pembuat nota)
        $payShift = $validated['payment_status'] === 'paid'
            ? \App\Support\ShiftGuard::require($request->user(), $order->store_id)
            : null;

        // Determine contexts
        $currentPaid = (float)($order->paid_amount ?? 0);
        $incomingAmount = (float)($validated['paid_amount'] ?? 0);
        $totalBill = (float)$order->total;
        
        $totalPaidAfter = 0;

        // CHECK EXPLICIT SPLIT BILL DARI REQUEST
        if ($request->has('second_paid_amount')) {
            if ($request->has('payment_method')) {
                $order->payment_method = $validated['payment_method'];
            }
            $order->paid_amount = $incomingAmount;

            if ($request->has('second_payment_method')) {
                $order->second_payment_method = $validated['second_payment_method'];
            }
            $order->second_paid_amount = (float)$validated['second_paid_amount'];

            $totalPaidAfter = $incomingAmount + (float)$validated['second_paid_amount'];
        } else {
            // AUTOMATIC ADD-ON PAYMENT LOGIC 
            if ($currentPaid > 0 && $incomingAmount < $totalBill && ($currentPaid + $incomingAmount >= $totalBill - 100)) {
                 // SPLIT PAYMENT CONTEXT (Auto fallback)
                 // Condition: Already paid something. Incoming is NOT full amount. Sum covers total.
                 
                 if ($request->has('payment_method')) {
                      $order->second_payment_method = $validated['payment_method'];
                 }
                 $order->second_paid_amount = $incomingAmount;
                 
                 // Primary payment method/amount remains untouched!
                 $totalPaidAfter = $currentPaid + $incomingAmount;
                 
            } else {
                 // FULL PAYMENT / FIRST PAYMENT / OVERWRITE CONTEXT
                 // Either first time pay, or user puts full money to overwrite previous.
                 
                 if ($request->has('payment_method')) {
                     $order->payment_method = $validated['payment_method'];
                 }
                 
                 // If this is an overwrite, we should clear secondary to avoid zombie data
                 if ($incomingAmount >= $totalBill) {
                      $order->second_payment_method = null;
                      $order->second_paid_amount = null;
                      $order->paid_amount = $incomingAmount;
                      $totalPaidAfter = $incomingAmount;
                 } else {
                      // Partial Primary Payment
                      $order->paid_amount = $incomingAmount;
                      $totalPaidAfter = $incomingAmount;
                 }
            }
        }
        
        // Update Status based on Total Paid
        $wasPending = $order->payment_status === 'pending';

        if ($validated['payment_status'] === 'paid') {
            if ($totalPaidAfter >= $totalBill) {
                $order->payment_status = 'paid';
                $order->paid_shift_id = $payShift?->id ?? $order->paid_shift_id;
                $order->change_amount = $totalPaidAfter - $totalBill;
            } else {
                $order->payment_status = 'pending';
                $order->change_amount = 0;
            }
            $order->save();
        } elseif ($validated['payment_status'] === 'pending') {
            $order->payment_status = 'pending';
            $order->change_amount = 0;
            $order->save();
        }

        // Pesanan "bayar nanti" (dine-in): begitu dilunasi, tamu selesai dan meja otomatis
        // dikosongkan. Hanya meja yang memang masih dipegang oleh pesanan ini yang dilepas,
        // supaya meja yang sudah dialihkan ke nota lain tidak ikut terkosongkan.
        if ($wasPending && $order->payment_status === 'paid' && $order->order_type === 'dine_in' && $order->table_id) {
            $table = Table::find($order->table_id);
            if ($table && $table->current_order_id == $order->id) {
                $table->status = 'available';
                $table->current_order_id = null;
                $table->save();
            }
        }

        // Earn points for member when pending order is settled
        if ($wasPending && $order->payment_status === 'paid' && $order->member_id && !$order->points_earned) {
            $member = Member::find($order->member_id);
            if ($member) {
                $pointsEarned = (int)floor($order->total / 10000);
                if ($pointsEarned > 0) {
                    $member->addPoints($pointsEarned, $order->id, "Belanja Rp " . number_format($order->total, 0, ',', '.') . " - Order #{$order->daily_number}");
                    $order->points_earned = $pointsEarned;
                    $order->save();
                }

                // Template WA dikirim bila member dapat poin ATAU pernah menukar poin di pesanan ini.
                // Dikirim async lewat queue job; status bisa dipoll lewat GET /orders/{order}/wa-points-status.
                if (($validated['send_points_wa'] ?? true)
                    && ($pointsEarned > 0 || (int) $order->points_redeemed > 0)) {
                    $order->update(['wa_points_status' => 'queued']);
                    SendOrderPointsWhatsAppJob::dispatch($order->id);
                }
            }
        }

        $order->load(['items.menuItem', 'user', 'store', 'member', 'payments', 'parkingTickets']);
        $data = $order->toArray();
        return response()->json($data);
    }

    /**
     * Update order items (Edit Order Content) - REPLACES items
     */
    public function updateItems(Request $request, Order $order)
    {
        // Kasir can only update their own orders unless admin/owner
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        // Item bon diganti total saat diedit, jadi pembagian per orang yang sudah
        // tercatat akan tidak cocok lagi.
        if ($order->payments()->exists()) {
            return response()->json([
                'message' => 'Bon ini sudah dibayar sebagian per orang. Hapus dulu pembayaran per orangnya sebelum mengedit menu.',
            ], 422);
        }

        $validated = $request->validate([
            'items' => 'required|array|min:1',
            'items.*.menu_item_id' => 'required|exists:menu_items,id',
            'items.*.quantity' => 'required|integer|min:1',
            'items.*.note' => 'nullable|string',
            'items.*.is_takeaway' => 'boolean',
            'items.*.is_bonus' => 'nullable|boolean',
            'items.*.additional_price' => 'nullable|numeric|min:0',
            'items.*.variant_stock_deduction' => 'nullable|numeric|min:0',
            'items.*.selected_type_id' => 'nullable|integer|exists:menu_ingredients,id',
            'items.*.removed_ingredient_ids' => 'nullable|array',
            'items.*.removed_ingredient_ids.*' => 'integer',
            'items.*.batch_id' => 'nullable|integer|exists:order_item_batches,id',
            'customer_name' => 'nullable|string',
            'order_type' => 'required|in:dine_in,takeaway,delivery',
            // Riwayat edit bon
            'edit_reason' => 'nullable|string|max:255',
            'edit_source' => 'nullable|string|max:30',
            'promos' => 'nullable|array|max:10',
            'promos.*.id' => 'required|integer',
            'promos.*.reference' => 'nullable|string|max:100',
            // Porsi gratis pilihan kasir: promo_id => daftar menu_item_id.
            'free_choices' => 'nullable|array',
            'free_choices.*' => 'array|max:50',
            'free_choices.*.*' => 'integer',
        ]);

        $editSnapshot = \App\Services\OrderEditRecorder::snapshot($order);

        DB::beginTransaction();
        try {
            // Restore inventory stock from OLD items (pakai snapshot bila ada)
            $order->load('items.menuItem.menuIngredients.inventoryItem', 'items.menuItem.parent');
            foreach ($order->items as $orderItem) {
                $this->restoreOrderItemStock($orderItem);
            }

            // Delete old items
            $order->items()->delete();

            // Promo dihitung ulang di hari pesanan dibuat. Promo manual tetap
            // dipakai kecuali kasir mengirim pilihan promo baru.
            $previousPromos = $order->orderPromos()->get();
            $manualPromoIds = array_key_exists('promos', $validated)
                ? array_column($validated['promos'] ?? [], 'id')
                : $previousPromos->whereNotNull('verified_by')->pluck('promo_id')->filter()->values()->all();
            [$orderItems, $promoResult] = $this->applyPromos(
                $order->store_id,
                $validated['items'],
                $manualPromoIds,
                $order->created_at->copy(),
                $order->id,
                false,
                null,
                $validated['free_choices'] ?? [],
            );

            // Insert new items and deduct stock
            $total = 0;
            $cogs = 0;

            foreach ($orderItems as $item) {
                $menuItem = MenuItem::with(['menuIngredients.inventoryItem', 'parent'])->findOrFail($item['menu_item_id']);
                
                // Determine target item for stock (Self or Parent)
                $stockItem = $menuItem->parent ?: $menuItem;
                $variantStockDeduction = isset($item['variant_stock_deduction']) && $item['variant_stock_deduction'] > 0
                    ? (float)$item['variant_stock_deduction']
                    : 1.0;
                $deductionAmount = $item['quantity'] * ($menuItem->parent ? $menuItem->portion_value : $variantStockDeduction);
                
                // Check stock availability (menu-level stock)
                if ($menuItem->tracksMenuStock() && $stockItem->stock < $deductionAmount) {
                    throw new \Exception("Insufficient stock for {$menuItem->name} (Available: " . (float)$stockItem->stock . ")");
                }
                $this->assertNotExpired($menuItem);

                // Cek & potong stok bahan sesuai pilihan Tipe / bahan opsional.
                $ingredientResult = $this->applyIngredientDeductions($menuItem, $item);

                $discountedPrice = $menuItem->getDiscountedPrice();
                $additionalPrice = isset($item['additional_price']) ? (float)$item['additional_price'] : 0;
                $finalPrice = $discountedPrice + $additionalPrice;

                // Harga promo (lihat PromoEngine) menggantikan harga normal porsi ini.
                $promoSplit = $item['_promo'] ?? null;
                if ($promoSplit) {
                    $finalPrice = (float) $promoSplit['price'];
                }

                // Pertahankan harga 0 untuk item bonus tukar poin milik pesanan ini.
                if (!empty($item['is_bonus']) && (int)$order->points_redeemed > 0) {
                    $finalPrice = 0;
                }

                // Pertahankan batch asal item agar kartu antrian tambahan tidak jadi yatim
                // saat pesanan diedit dari papan antrian.
                $itemBatchId = $item['batch_id'] ?? null;

                OrderItem::create([
                    'order_id' => $order->id,
                    'menu_item_id' => $menuItem->id,
                    'quantity' => $item['quantity'],
                    'price' => $finalPrice,
                    'note' => $item['note'] ?? null,
                    'is_takeaway' => $item['is_takeaway'] ?? false,
                    'is_addon' => !empty($itemBatchId),
                    'promo_id' => $promoSplit['promo_id'] ?? null,
                    'promo_name' => $promoSplit['promo_name'] ?? null,
                    'original_price' => $promoSplit['original_price'] ?? null,
                    'batch_id' => $itemBatchId,
                    'variant_stock_deduction' => isset($item['variant_stock_deduction']) ? (float)$item['variant_stock_deduction'] : 1.0,
                    'ingredient_deductions' => $menuItem->uses_ingredients ? $ingredientResult['deductions'] : null,
                ]);

                // Reduce menu-level stock (non-ingredient menus)
                if (!$menuItem->uses_ingredients) {
                    if ($menuItem->tracksMenuStock()) {
                        $stockItem->stock -= $deductionAmount;
                    }
                    $stockItem->save();
                }

                $total += $finalPrice * $item['quantity'];
                $cogs += ($menuItem->uses_ingredients ? $ingredientResult['cogs'] : $menuItem->calculateCOGS()) * $item['quantity'];
            }

            // Update order details. Ongkir yang sudah tercatat tetap ikut ditagih dan
            // ikut kena pajak, lalu pajak dihitung ulang memakai tarif pesanan ini.
            $gross = $total + (float)($order->delivery_fee ?? 0);

            if ($order->tax_inclusive) {
                $taxAmount = $order->extractTaxFrom($gross);
                $subtotal = $gross - $taxAmount;
                $grandTotal = $gross;
            } else {
                $taxAmount = $order->computeTaxOn($gross);
                $subtotal = $gross;
                $grandTotal = $gross + $taxAmount;
            }

            // Biaya parkir yang sudah tercatat tetap ditagih (tanpa pajak)
            $grandTotal += (int) ($order->parking_fee ?? 0);

            $order->subtotal = $subtotal;
            $order->tax_amount = $taxAmount;
            $order->total = $grandTotal;
            $order->cogs = $cogs;
            $order->profit = $subtotal - $cogs;
            $order->promo_discount = $promoResult['discount'] ?? 0;
            if (isset($validated['customer_name'])) $order->customer_name = $validated['customer_name'];
            if (isset($validated['order_type'])) $order->order_type = $validated['order_type'];

            // Adjust Payment Status
            if ($order->payment_status === 'paid') {
                 // Because they already received their change_amount previously, we bake it into paid_amount
                 // so the store only formally holds the exact original bill amount.
                 if ((float)$order->change_amount > 0) {
                     $order->paid_amount = (float)$order->paid_amount - (float)$order->change_amount;
                     $order->change_amount = 0;
                 }
                 
                 $effectivePaid = (float)$order->paid_amount + (float)$order->second_paid_amount;
                 
                 if ($effectivePaid < $grandTotal) {
                     // Total increased beyond what was paid -> Pending (Must pay difference)
                     $order->payment_status = 'pending'; 
                 } else {
                     // Still covered, update change
                     $order->change_amount = $effectivePaid - $grandTotal;
                 }
            }

            $order->save();

            $this->recordOrderPromos(
                $order,
                $promoResult,
                collect($validated['promos'] ?? [])->pluck('reference', 'id')->all(),
                $request->user()->id,
                $previousPromos,
            );

            // Batch tanpa item tersisa akan tampil sebagai kartu kosong di antrian — hapus.
            $order->batches()->doesntHave('items')->delete();

            DB::commit();

            \App\Services\OrderEditRecorder::record(
                $request,
                $order->fresh(),
                $editSnapshot,
                $validated['edit_source'] ?? 'kasir',
                $validated['edit_reason'] ?? null,
            );

            return response()->json($order->load(['items.menuItem', 'user', 'store', 'batches']));
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['message' => 'Failed to update order', 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Add items to an existing order (APPEND items)
     */
    public function addItems(Request $request, Order $order)
    {
        // Kasir can only update their own orders unless admin/owner
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'items' => 'required|array|min:1',
            'items.*.menu_item_id' => 'required|exists:menu_items,id',
            'items.*.quantity' => 'required|integer|min:1',
            'items.*.note' => 'nullable|string',
            'items.*.is_takeaway' => 'boolean',
            'items.*.additional_price' => 'nullable|numeric|min:0',
            'items.*.variant_stock_deduction' => 'nullable|numeric|min:0',
            'items.*.selected_type_id' => 'nullable|integer|exists:menu_ingredients,id',
            'items.*.removed_ingredient_ids' => 'nullable|array',
            'items.*.removed_ingredient_ids.*' => 'integer',
        ]);

        DB::beginTransaction();
        try {
            // Akumulasi dari nilai KOTOR (sejumlah harga menu) supaya cara hitungnya
            // sama untuk kedua mode pajak dan pajak tidak terhitung berganda saat
            // pesanan ditambah berkali-kali.
            //  - inclusive : kotor = total tagihan (harga menu sudah termasuk pajak)
            //  - exclusive : kotor = subtotal (pajak ditambahkan belakangan)
            $parkingFee = (int) ($order->parking_fee ?? 0);
            $gross = $order->tax_inclusive
                ? (float)$order->total - $parkingFee
                : (float)($order->subtotal ?: ($order->total - $parkingFee));
            $cogs = $order->cogs;
            $addedItems = [];
            $batchSubtotal = 0;

            // Setiap panggilan "Tambah" membuat batch baru dengan status antrian sendiri,
            // supaya tampil sebagai kartu terpisah di papan antrian dan bisa diselesaikan
            // independen dari pesanan awal maupun batch tambahan sebelumnya.
            $nextBatchNumber = (int) OrderItemBatch::where('order_id', $order->id)
                ->lockForUpdate()
                ->max('batch_number') + 1;

            $batch = OrderItemBatch::create([
                'order_id' => $order->id,
                'batch_number' => $nextBatchNumber,
                'queue_status' => 'pending',
                'drink_queue_status' => 'pending',
            ]);

            // Item tambahan ikut promo otomatis (mis. harga pembukaan selama kuota
            // masih ada). Promo manual tidak dihitung ulang di sini.
            [$orderItems, $promoResult] = $this->applyPromos(
                $order->store_id,
                $validated['items'],
                [],
                $order->created_at->copy(),
                null,
                true,
                $order->id,
            );

            foreach ($orderItems as $item) {
                $menuItem = MenuItem::with(['menuIngredients.inventoryItem', 'parent'])->findOrFail($item['menu_item_id']);
                
                // Determine target item for stock
                $stockItem = $menuItem->parent ?: $menuItem;
                $variantStockDeductionAddon = isset($item['variant_stock_deduction']) && $item['variant_stock_deduction'] > 0
                    ? (float)$item['variant_stock_deduction']
                    : 1.0;
                $deductionAmount = $item['quantity'] * ($menuItem->parent ? $menuItem->portion_value : $variantStockDeductionAddon);
                
                // Check stock availability (menu-level stock)
                if ($menuItem->tracksMenuStock() && $stockItem->stock < $deductionAmount) {
                    throw new \Exception("Insufficient stock for {$menuItem->name} (Available: " . (float)$stockItem->stock . ")");
                }
                $this->assertNotExpired($menuItem);

                // Cek & potong stok bahan sesuai pilihan Tipe / bahan opsional.
                $ingredientResult = $this->applyIngredientDeductions($menuItem, $item);

                $discountedPrice = $menuItem->getDiscountedPrice();
                $additionalPrice = isset($item['additional_price']) ? (float)$item['additional_price'] : 0;
                $finalPrice = $discountedPrice + $additionalPrice;

                // Harga promo (lihat PromoEngine) menggantikan harga normal porsi ini.
                $promoSplit = $item['_promo'] ?? null;
                if ($promoSplit) {
                    $finalPrice = (float) $promoSplit['price'];
                }

                $orderItem = OrderItem::create([
                    'order_id' => $order->id,
                    'menu_item_id' => $menuItem->id,
                    'quantity' => $item['quantity'],
                    'price' => $finalPrice,
                    'note' => $item['note'] ?? null,
                    'is_takeaway' => $item['is_takeaway'] ?? false,
                    'is_addon' => true, // Mark as add-on
                    'promo_id' => $promoSplit['promo_id'] ?? null,
                    'promo_name' => $promoSplit['promo_name'] ?? null,
                    'original_price' => $promoSplit['original_price'] ?? null,
                    'batch_id' => $batch->id,
                    'variant_stock_deduction' => isset($item['variant_stock_deduction']) ? (float)$item['variant_stock_deduction'] : 1.0,
                    'ingredient_deductions' => $menuItem->uses_ingredients ? $ingredientResult['deductions'] : null,
                ]);

                // Reduce menu-level stock (non-ingredient menus)
                if (!$menuItem->uses_ingredients) {
                    if ($menuItem->tracksMenuStock()) {
                        $stockItem->stock -= $deductionAmount;
                    }
                    $stockItem->save();
                }

                $lineTotal = $finalPrice * $item['quantity'];
                $gross += $lineTotal;
                $batchSubtotal += $lineTotal;
                $cogs += ($menuItem->uses_ingredients ? $ingredientResult['cogs'] : $menuItem->calculateCOGS()) * $item['quantity'];

                $orderItem->load('menuItem');
                $addedItems[] = $orderItem;
            }

            // Update order details. Pajak pesanan = pajak tagihan awal + pajak tiap
            // batch, bukan pembulatan ulang dari gabungan, supaya total pesanan sama
            // persis dengan jumlah uang yang benar-benar ditagih di tiap nota.
            $order->cogs = $cogs;

            // Status antrian pesanan awal TIDAK diubah: batch tambahan ini punya status
            // sendiri, jadi pesanan awal yang sudah selesai tetap selesai.

            // Pembayaran tambahan berdiri sendiri (BUKAN split bill): tagihannya disimpan
            // di batch dan dibayar terpisah, sehingga pembayaran pesanan awal yang sudah
            // lunas tidak diutak-atik dan metode bayar tiap tambahan bisa berbeda.
            // Pajak batch dihitung dari subtotal batch itu sendiri memakai tarif pesanan,
            // sehingga nota tambahan ikut menampilkan pajaknya.
            $batchTaxPercentage = (float)($order->tax_percentage ?? 0);

            if ($order->tax_inclusive) {
                // Harga menu sudah termasuk pajak: tagihan batch = harga menu,
                // pajaknya dikeluarkan dari dalam nilai itu.
                $batchTax = $batchTaxPercentage > 0
                    ? round($batchSubtotal * $batchTaxPercentage / (100 + $batchTaxPercentage))
                    : 0;
                $batch->subtotal = $batchSubtotal - $batchTax;
                $batch->total = $batchSubtotal;
            } else {
                $batchTax = $batchTaxPercentage > 0
                    ? round($batchSubtotal * $batchTaxPercentage / 100)
                    : 0;
                $batch->subtotal = $batchSubtotal;
                $batch->total = $batchSubtotal + $batchTax;
            }

            $batch->tax_percentage = $batchTaxPercentage;
            $batch->tax_amount = $batchTax;
            $batch->tax_inclusive = (bool)$order->tax_inclusive;
            $batch->save();

            $taxAmount = (float)$order->tax_amount + $batchTax;
            $order->tax_amount = $taxAmount;

            if ($order->tax_inclusive) {
                $order->total = $gross + $parkingFee;
                $order->subtotal = $gross - $taxAmount;
            } else {
                $order->subtotal = $gross;
                $order->total = $gross + $taxAmount + $parkingFee;
            }

            $order->profit = (float)$order->subtotal - $cogs;
            $order->promo_discount = (float) $order->promo_discount + ($promoResult['discount'] ?? 0);
            $this->recordOrderPromos($order, $promoResult, [], $request->user()->id, null, true);

            $order->save();
            DB::commit();

            return response()->json([
                'order' => $order->load(['items.menuItem', 'user', 'store', 'batches']),
                'added_items' => $addedItems,
                'batch' => $batch,
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['message' => 'Failed to add items to order', 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Bayar satu batch tambahan secara terpisah (bukan split bill dari tagihan awal).
     * Tiap batch boleh memakai metode pembayaran yang berbeda.
     */
    public function payBatch(Request $request, OrderItemBatch $batch)
    {
        $order = $batch->order;

        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'payment_method' => 'required|in:cash,card,qris',
            'paid_amount' => 'nullable|numeric|min:0',
        ]);

        if ($batch->payment_status === 'paid') {
            return response()->json(['message' => 'Tambahan ini sudah dibayar'], 422);
        }
        if ($batch->paid_via_split) {
            return response()->json(['message' => 'Tambahan ini sedang dibayar per orang. Lanjutkan lewat "Bayar per Orang".'], 422);
        }

        // Tagihan batch adalah subtotal + pajak. Batch lama (sebelum fitur pajak)
        // kolom total-nya 0, jadi jatuh kembali ke subtotal.
        $billed = (float) $batch->total ?: (float) $batch->subtotal;
        $paid = isset($validated['paid_amount']) ? (float) $validated['paid_amount'] : $billed;

        // Non-tunai selalu pas sejumlah tagihan; tunai boleh lebih (ada kembalian).
        if ($validated['payment_method'] !== 'cash') {
            $paid = $billed;
        } elseif ($paid < $billed) {
            return response()->json(['message' => 'Uang yang dibayar kurang dari tagihan tambahan'], 422);
        }

        $batch->paid_shift_id = \App\Support\ShiftGuard::require($request->user(), $order->store_id)?->id;
        $batch->payment_method = $validated['payment_method'];
        $batch->payment_status = 'paid';
        $batch->paid_amount = $paid;
        $batch->change_amount = $paid - $billed;
        $batch->paid_at = now();
        $batch->save();

        return response()->json([
            'message' => 'Pembayaran tambahan berhasil',
            'batch' => $batch->fresh(),
            'order' => $order->load(['items.menuItem', 'user', 'store', 'batches']),
        ]);
    }

    /**
     * Get sales report/statistics
     */
    public function salesReport(Request $request)
    {
        $query = Order::query();
        
        // Only include completed orders in statistics
        $query->where('status', 'completed');

        // Kasir can only see their own stats
        if ($request->user()->isKasir()) {
            $query->where('user_id', $request->user()->id);
        }

        // Filter by store_id (only for admin)
        if ($request->has('store_id') && $request->user()->role === 'admin') {
            $query->where('store_id', $request->store_id);
        }

        // Filter by user_id
        if ($request->has('user_id') && !$request->user()->isKasir()) {
            $query->where('user_id', $request->user_id);
        }

        // Filter by date range
        if ($request->has('start_date')) {
            $query->whereDate('created_at', '>=', $request->start_date);
        }
        if ($request->has('end_date')) {
            $query->whereDate('created_at', '<=', $request->end_date);
        }

        $orders = $query->get();

        // total_sales = uang masuk (termasuk pajak). total_tax dipisah supaya laporan
        // bisa menampilkan omzet bersih tanpa pajak, karena pajak adalah titipan
        // untuk negara dan bukan pendapatan toko.
        $totalSales = $orders->sum('total');
        $totalTax = $orders->sum('tax_amount');
        $netSales = $totalSales - $totalTax;

        $stats = [
            'total_orders' => $orders->count(),
            'total_sales' => $totalSales,
            'total_tax' => $totalTax,
            'net_sales' => $netSales,
            'total_cogs' => $orders->sum('cogs'),
            'total_profit' => $orders->sum('profit'),
            // Margin dihitung dari omzet tanpa pajak agar tidak terdilusi oleh pajak.
            'profit_margin' => $netSales > 0
                ? ($orders->sum('profit') / $netSales) * 100
                : 0,
        ];

        return response()->json($stats);
    }

    /**
     * Riwayat edit satu bon.
     * GET /api/orders/{order}/edits
     */
    public function edits(Request $request, Order $order)
    {
        return response()->json([
            'order' => $order->only(['id', 'daily_number', 'customer_name', 'total', 'edit_count', 'last_edited_at', 'created_at']),
            'edits' => $order->edits()->get(),
            'sources' => \App\Models\OrderEdit::SOURCES,
        ]);
    }

    /**
     * Produk kedaluwarsa tidak boleh dijual bila outlet memakai modul Kedaluwarsa
     * (apotek). Mencegah obat lewat tanggal terjual tanpa sengaja.
     */
    private function assertNotExpired(MenuItem $menuItem): void
    {
        if (!$menuItem->expired_at || !$menuItem->expired_at->lt(today())) {
            return;
        }
        $store = $menuItem->store_id ? Store::find($menuItem->store_id) : null;
        if ($store && $store->hasFeature('expiry')) {
            throw new \Exception("{$menuItem->name} sudah kedaluwarsa sejak " . $menuItem->expired_at->format('d/m/Y') . ". Tidak bisa dijual.");
        }
    }

    /**
     * Cancel an order (soft delete by changing status)
     * Restores inventory stock
     * All authenticated users (including karyawan) can cancel orders
     */
    public function destroy(Request $request, Order $order)
    {
        // All authenticated users can cancel orders (no role restriction)

        // Check if order is already cancelled
        if ($order->status === 'cancelled') {
            return response()->json(['message' => 'Order is already cancelled'], 400);
        }

        DB::beginTransaction();
        try {
            // Restore inventory stock (pakai snapshot bila ada)
            $order->load(['items.menuItem.menuIngredients.inventoryItem', 'items.menuItem.parent']);

            foreach ($order->items as $orderItem) {
                $this->restoreOrderItemStock($orderItem);
            }

            // Update order status to cancelled
            $order->status = 'cancelled';
            $order->save();

            DB::commit();

            \App\Services\AuditLogger::log(
                $request,
                'order.batal',
                "Batalkan order #{$order->daily_number} ({$order->customer_name}) senilai Rp " . number_format((float) $order->total, 0, ',', '.') . " (stok dikembalikan)",
                'Order',
                $order->id,
                ['status' => 'active', 'total' => $order->total],
                ['status' => 'cancelled'],
                $order->store_id,
            );

            return response()->json([
                'message' => 'Order cancelled successfully and inventory restored',
                'order' => $order
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Failed to cancel order',
                'error' => $e->getMessage()
            ], 500);
        }
    }

    /**
     * Upload payment proof images for an order
     */
    public function uploadPaymentProof(Request $request, Order $order)
    {
        // Kasir can only upload proof for their own orders unless admin/owner
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'images' => 'required|array|min:1|max:5',
            'images.*' => 'required|image|mimes:jpeg,png,jpg|max:5120', // Max 5MB per image
        ]);

        try {
            $uploadedPaths = [];
            
            foreach ($request->file('images') as $image) {
                // Store in storage/app/public/payment-proofs
                $path = $image->store('payment-proofs', 'public');
                $uploadedPaths[] = $path;
            }

            // Get existing proofs or initialize empty array
            $existingProofs = $order->payment_proof ?? [];
            
            // Merge with new uploads
            $allProofs = array_merge($existingProofs, $uploadedPaths);
            
            // Update order
            $order->payment_proof = $allProofs;
            $order->save();

            return response()->json([
                'message' => 'Payment proof uploaded successfully',
                'payment_proof' => $allProofs,
                'order' => $order->load(['items.menuItem', 'user', 'store'])
            ]);
        } catch (\Exception $e) {
            return response()->json([
                'message' => 'Failed to upload payment proof',
                'error' => $e->getMessage()
            ], 500);
        }
    }

    /**
     * Update order details (table, order_type, payment_method)
     * For editing completed orders
     */
    public function updateOrderDetails(Request $request, Order $order)
    {
        // Kasir can only update their own orders unless admin/owner
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'table_id' => 'nullable|exists:tables,id',
            'order_type' => 'sometimes|in:dine_in,takeaway',
            'payment_method' => 'sometimes|in:cash,card,qris',
            'edit_reason' => 'nullable|string|max:255',
        ]);

        $editSnapshot = \App\Services\OrderEditRecorder::snapshot($order);

        try {
            DB::beginTransaction();

            $oldTableId = $order->table_id;

            // Update order fields
            if (isset($validated['order_type'])) {
                $order->order_type = $validated['order_type'];
                
                // If changing to takeaway, remove table assignment
                if ($validated['order_type'] === 'takeaway' && $order->table_id) {
                    $oldTable = \App\Models\Table::find($order->table_id);
                    if ($oldTable) {
                        $oldTable->status = 'available';
                        $oldTable->current_order_id = null;
                        $oldTable->save();
                    }
                    $order->table_id = null;
                }
            }

            if (isset($validated['payment_method'])) {
                $order->payment_method = $validated['payment_method'];
            }

            // Handle table assignment
            if (array_key_exists('table_id', $validated)) {
                // Release old table if exists
                if ($oldTableId && $oldTableId != $validated['table_id']) {
                    $oldTable = \App\Models\Table::find($oldTableId);
                    if ($oldTable && $oldTable->current_order_id == $order->id) {
                        $oldTable->status = 'available';
                        $oldTable->current_order_id = null;
                        $oldTable->save();
                    }
                }

                // Assign new table
                if ($validated['table_id']) {
                    $newTable = \App\Models\Table::findOrFail($validated['table_id']);
                    
                    // Check if table is available
                    if ($newTable->status !== 'available' && $newTable->current_order_id != $order->id) {
                        DB::rollBack();
                        return response()->json([
                            'message' => 'Meja sudah terisi oleh pesanan lain'
                        ], 422);
                    }

                    $newTable->status = 'occupied';
                    $newTable->current_order_id = $order->id;
                    $newTable->save();

                    $order->table_id = $validated['table_id'];
                } else {
                    // Remove table assignment
                    $order->table_id = null;
                }
            }

            $order->save();
            DB::commit();

            \App\Services\OrderEditRecorder::record($request, $order->fresh(), $editSnapshot, 'detail', $validated['edit_reason'] ?? null);

            return response()->json([
                'message' => 'Detail pesanan berhasil diperbarui',
                'order' => $order->load(['items.menuItem', 'user', 'store', 'table'])
            ]);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal memperbarui detail pesanan',
                'error' => $e->getMessage()
            ], 500);
        }
    }

    /**
     * Heatmap data: jumlah order & total revenue per jam dalam N hari terakhir.
     * GET /api/orders/report/hourly-heatmap?days=7&store_id=
     */
    public function hourlyHeatmap(Request $request)
    {
        $days = (int) $request->get('days', 7);
        if (!in_array($days, [7, 14, 30])) {
            $days = 7;
        }

        $query = Order::where('status', '!=', 'cancelled')
            ->where('created_at', '>=', now()->subDays($days)->startOfDay());

        // Filter by store for non-owner (owner sees own store automatically via BelongsToStore)
        if ($request->has('store_id') && $request->user()->role === 'admin') {
            $query->where('store_id', $request->store_id);
        } elseif ($request->user()->role !== 'admin') {
            // Owner & kasir — scope to their store
            $storeId = $request->user()->store_id;
            if ($storeId) {
                $query->where('store_id', $storeId);
            }
        }

        $orders = $query->select('created_at', 'total')->get();

        // Build hour buckets 0–23, always initialize all
        $buckets = [];
        for ($h = 0; $h < 24; $h++) {
            $buckets[$h] = ['hour' => $h, 'orders' => 0, 'revenue' => 0];
        }

        foreach ($orders as $order) {
            // Use local time (server timezone configured in .env APP_TIMEZONE)
            $hour = (int) $order->created_at->format('G');
            $buckets[$hour]['orders']++;
            $buckets[$hour]['revenue'] += (float) $order->total;
        }

        $result = array_values($buckets);

        // Attach peak & quiet stats for frontend
        $maxOrders = max(array_column($result, 'orders')) ?: 1;

        return response()->json([
            'heatmap'    => $result,
            'max_orders' => $maxOrders,
            'days'       => $days,
            'total_days_orders' => $orders->count(),
        ]);
    }
}
