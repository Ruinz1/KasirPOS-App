<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Dashboard admin / super admin: memantau progres semua toko lintas jenis usaha
 * (F&B, retail, apotek/klinik, jasa, lainnya), lalu melihat detail satu toko
 * dengan widget yang sesuai jenis usahanya.
 *
 * Memakai query builder (DB::table) agar tidak terkena global scope per outlet.
 */
class AdminDashboardController extends Controller
{
    /** Hari tanpa transaksi sebelum toko dianggap "sepi" / "tidak aktif". */
    private const QUIET_DAYS = 1;
    private const INACTIVE_DAYS = 7;

    /**
     * Ringkasan semua toko.
     * Query: business_type=all|fnb|retail|..., days=7|14|30
     */
    public function overview(Request $request)
    {
        $validated = $request->validate([
            'business_type' => 'nullable|string',
            'days' => 'nullable|integer|in:7,14,30',
        ]);
        $type = $validated['business_type'] ?? 'all';
        $days = (int) ($validated['days'] ?? 14);

        $now = now();
        $today = $now->copy()->startOfDay();
        $monthStart = $now->copy()->startOfMonth();
        // Periode pembanding: bulan lalu pada rentang tanggal yang sama (1..hari ini)
        $prevMonthStart = $monthStart->copy()->subMonthNoOverflow();
        $prevMonthEnd = $prevMonthStart->copy()->addDays($now->day - 1)->endOfDay();

        $storesQuery = DB::table('stores')
            ->leftJoin('users as owners', 'owners.id', '=', 'stores.owner_id')
            ->select(
                'stores.id', 'stores.name', 'stores.location', 'stores.business_type',
                'stores.daily_target', 'stores.created_at', 'owners.name as owner_name', 'owners.id as owner_id'
            );
        if ($type !== 'all') {
            $storesQuery->where('stores.business_type', $type);
        }
        $stores = $storesQuery->orderBy('stores.name')->get();
        $storeIds = $stores->pluck('id')->all();

        $orders = fn () => DB::table('orders')->whereIn('store_id', $storeIds ?: [0])->where('status', '!=', 'cancelled');

        $agg = fn ($from, $to) => $orders()
            ->whereBetween('created_at', [$from, $to])
            ->groupBy('store_id')
            ->select('store_id', DB::raw('COUNT(*) as orders'), DB::raw('COALESCE(SUM(total),0) as revenue'), DB::raw('COALESCE(SUM(profit),0) as profit'))
            ->get()->keyBy('store_id');

        $todayAgg = $agg($today, $now);
        $monthAgg = $agg($monthStart, $now);
        $prevAgg = $agg($prevMonthStart, $prevMonthEnd);
        $lastOrder = $orders()->groupBy('store_id')->select('store_id', DB::raw('MAX(created_at) as last_at'))->get()->keyBy('store_id');
        $employees = DB::table('users')->whereIn('store_id', $storeIds ?: [0])->where('role', 'karyawan')
            ->groupBy('store_id')->select('store_id', DB::raw('COUNT(*) as total'))->get()->keyBy('store_id');

        $storeRows = $stores->map(function ($s) use ($todayAgg, $monthAgg, $prevAgg, $lastOrder, $employees, $now) {
            $config = Store::BUSINESS_TYPES[Store::normalizeType($s->business_type)] ?? Store::BUSINESS_TYPES['fnb'];
            $month = (float) ($monthAgg[$s->id]->revenue ?? 0);
            $prev = (float) ($prevAgg[$s->id]->revenue ?? 0);
            $todayRevenue = (float) ($todayAgg[$s->id]->revenue ?? 0);
            $lastAt = $lastOrder[$s->id]->last_at ?? null;
            $idleDays = $lastAt ? Carbon::parse($lastAt)->startOfDay()->diffInDays($now->copy()->startOfDay()) : null;

            return [
                'id' => $s->id,
                'name' => $s->name,
                'location' => $s->location,
                'business_type' => Store::normalizeType($s->business_type),
                'business_type_label' => $config['label'],
                'owner_name' => $s->owner_name,
                'employees' => (int) ($employees[$s->id]->total ?? 0),
                'orders_today' => (int) ($todayAgg[$s->id]->orders ?? 0),
                'revenue_today' => $todayRevenue,
                'orders_month' => (int) ($monthAgg[$s->id]->orders ?? 0),
                'revenue_month' => $month,
                'profit_month' => (float) ($monthAgg[$s->id]->profit ?? 0),
                'revenue_prev_month' => $prev,
                'growth' => $prev > 0 ? round(($month - $prev) / $prev * 100, 1) : null,
                'daily_target' => (int) ($s->daily_target ?? 0),
                'target_progress' => $s->daily_target > 0 ? round($todayRevenue / $s->daily_target * 100, 1) : null,
                'last_order_at' => $lastAt,
                'activity' => $lastAt === null ? 'belum_transaksi'
                    : ($idleDays < self::QUIET_DAYS ? 'aktif' : ($idleDays < self::INACTIVE_DAYS ? 'sepi' : 'tidak_aktif')),
                'idle_days' => $idleDays,
                'created_at' => $s->created_at,
            ];
        })->values();

        // Ringkasan per jenis usaha (selalu tampil semua jenis, termasuk yang 0)
        $byType = collect(Store::BUSINESS_TYPES)->map(function ($config, $key) use ($storeRows) {
            $rows = $storeRows->where('business_type', $key);
            return [
                'key' => $key,
                'label' => $config['label'],
                'stores' => $rows->count(),
                'active_today' => $rows->where('orders_today', '>', 0)->count(),
                'revenue_today' => $rows->sum('revenue_today'),
                'revenue_month' => $rows->sum('revenue_month'),
                'orders_month' => $rows->sum('orders_month'),
            ];
        })->values();

        // Tren omzet harian, dipecah per jenis usaha
        $trendFrom = $today->copy()->subDays($days - 1);
        $typeByStore = $stores->pluck('business_type', 'id');
        $trendRaw = $orders()
            ->where('created_at', '>=', $trendFrom)
            ->groupBy('store_id', DB::raw('DATE(created_at)'))
            ->select('store_id', DB::raw('DATE(created_at) as d'), DB::raw('SUM(total) as revenue'), DB::raw('COUNT(*) as orders'))
            ->get();
        $trend = [];
        for ($i = 0; $i < $days; $i++) {
            $date = $trendFrom->copy()->addDays($i)->toDateString();
            $trend[$date] = ['date' => $date, 'total' => 0.0, 'orders' => 0] + array_fill_keys(array_keys(Store::BUSINESS_TYPES), 0.0);
        }
        foreach ($trendRaw as $row) {
            if (!isset($trend[$row->d])) {
                continue;
            }
            $t = Store::normalizeType($typeByStore[$row->store_id]);
            $trend[$row->d][$t] += (float) $row->revenue;
            $trend[$row->d]['total'] += (float) $row->revenue;
            $trend[$row->d]['orders'] += (int) $row->orders;
        }

        $monthRevenue = $storeRows->sum('revenue_month');
        $prevRevenue = $storeRows->sum('revenue_prev_month');

        return response()->json([
            'summary' => [
                'total_stores' => $storeRows->count(),
                'total_owners' => $stores->pluck('owner_id')->filter()->unique()->count(),
                'total_employees' => $storeRows->sum('employees'),
                'active_today' => $storeRows->where('orders_today', '>', 0)->count(),
                'inactive' => $storeRows->whereIn('activity', ['tidak_aktif', 'belum_transaksi'])->count(),
                'new_this_month' => $storeRows->filter(fn ($r) => $r['created_at'] && Carbon::parse($r['created_at'])->gte($monthStart))->count(),
                'orders_today' => $storeRows->sum('orders_today'),
                'revenue_today' => $storeRows->sum('revenue_today'),
                'orders_month' => $storeRows->sum('orders_month'),
                'revenue_month' => $monthRevenue,
                'profit_month' => $storeRows->sum('profit_month'),
                'revenue_prev_month' => $prevRevenue,
                'growth' => $prevRevenue > 0 ? round(($monthRevenue - $prevRevenue) / $prevRevenue * 100, 1) : null,
            ],
            'by_type' => $byType,
            'trend' => array_values($trend),
            'stores' => $storeRows,
            'business_types' => Store::businessTypeOptions(),
        ]);
    }

    /**
     * Detail satu toko — widget menyesuaikan jenis usaha.
     */
    public function store(Request $request, int $id)
    {
        $validated = $request->validate(['days' => 'nullable|integer|in:7,14,30']);
        $days = (int) ($validated['days'] ?? 14);

        $store = Store::with('owner:id,name,email')->findOrFail($id);
        $type = Store::normalizeType($store->business_type);
        $features = $store->features;

        $now = now();
        $today = $now->copy()->startOfDay();
        $from = $today->copy()->subDays($days - 1);
        $orders = fn () => DB::table('orders')->where('store_id', $store->id)->where('status', '!=', 'cancelled');

        $period = $orders()->where('created_at', '>=', $from)
            ->selectRaw('COUNT(*) as orders, COALESCE(SUM(total),0) as revenue, COALESCE(SUM(profit),0) as profit')->first();
        $todayRow = $orders()->where('created_at', '>=', $today)
            ->selectRaw('COUNT(*) as orders, COALESCE(SUM(total),0) as revenue, COALESCE(SUM(profit),0) as profit')->first();

        $trendRaw = $orders()->where('created_at', '>=', $from)
            ->groupBy(DB::raw('DATE(created_at)'))
            ->select(DB::raw('DATE(created_at) as d'), DB::raw('SUM(total) as revenue'), DB::raw('COUNT(*) as orders'))
            ->get()->keyBy('d');
        $trend = [];
        for ($i = 0; $i < $days; $i++) {
            $date = $from->copy()->addDays($i)->toDateString();
            $trend[] = [
                'date' => $date,
                'revenue' => (float) ($trendRaw[$date]->revenue ?? 0),
                'orders' => (int) ($trendRaw[$date]->orders ?? 0),
            ];
        }

        $topItems = DB::table('order_items')
            ->join('orders', 'orders.id', '=', 'order_items.order_id')
            ->leftJoin('menu_items', 'menu_items.id', '=', 'order_items.menu_item_id')
            ->where('orders.store_id', $store->id)
            ->where('orders.status', '!=', 'cancelled')
            ->where('orders.created_at', '>=', $from)
            ->groupBy('order_items.menu_item_id', 'menu_items.name', 'menu_items.unit')
            ->select('menu_items.name', 'menu_items.unit', DB::raw('SUM(order_items.quantity) as qty'), DB::raw('SUM(order_items.price * order_items.quantity) as revenue'))
            ->orderByDesc('revenue')
            ->limit(8)
            ->get()
            ->map(fn ($r) => ['name' => $r->name ?? '(dihapus)', 'unit' => $r->unit, 'qty' => (float) $r->qty, 'revenue' => (float) $r->revenue]);

        $payments = $orders()->where('created_at', '>=', $from)
            ->groupBy('payment_method')
            ->select('payment_method', DB::raw('COUNT(*) as orders'), DB::raw('SUM(total) as revenue'))
            ->get()
            ->map(fn ($r) => ['method' => $r->payment_method ?: 'lainnya', 'orders' => (int) $r->orders, 'revenue' => (float) $r->revenue]);

        $periodOrders = (int) ($period->orders ?? 0);
        $periodRevenue = (float) ($period->revenue ?? 0);

        $detail = [
            'store' => [
                'id' => $store->id,
                'name' => $store->name,
                'location' => $store->location,
                'business_type' => $type,
                'business_type_label' => $store->business_type_label,
                'item_label' => $store->item_label,
                'owner' => $store->owner,
                'features' => $features,
                'daily_target' => (int) $store->daily_target,
                'created_at' => $store->created_at,
            ],
            'days' => $days,
            'stats' => [
                'orders_today' => (int) ($todayRow->orders ?? 0),
                'revenue_today' => (float) ($todayRow->revenue ?? 0),
                'profit_today' => (float) ($todayRow->profit ?? 0),
                'orders_period' => $periodOrders,
                'revenue_period' => $periodRevenue,
                'profit_period' => (float) ($period->profit ?? 0),
                'avg_ticket' => $periodOrders > 0 ? round($periodRevenue / $periodOrders) : 0,
                'employees' => DB::table('users')->where('store_id', $store->id)->where('role', 'karyawan')->count(),
                'members' => DB::table('members')->where('store_id', $store->id)->count(),
                'items' => DB::table('menu_items')->where('store_id', $store->id)->count(),
            ],
            'trend' => $trend,
            'top_items' => $topItems,
            'payments' => $payments,
            'widgets' => [],
        ];

        // ── Widget khusus F&B: tipe pesanan, meja, antrian dapur, bahan menipis
        if ($type === 'fnb' || ($features['kitchen_queue'] ?? false)) {
            $detail['widgets']['fnb'] = [
                'order_types' => $orders()->where('created_at', '>=', $from)
                    ->groupBy('order_type')->select('order_type', DB::raw('COUNT(*) as orders'), DB::raw('SUM(total) as revenue'))
                    ->get()->map(fn ($r) => ['type' => $r->order_type ?: 'lainnya', 'orders' => (int) $r->orders, 'revenue' => (float) $r->revenue]),
                'tables' => DB::table('tables')->where('store_id', $store->id)->count(),
                'queue_today' => $this->queueCounts($store->id, $today),
                'low_ingredients' => DB::table('inventory_items')->where('store_id', $store->id)->where('type', 'stock')
                    ->whereColumn('current_stock', '<=', 'min_stock')->orderBy('current_stock')
                    ->limit(8)->get(['name', 'current_stock', 'min_stock', 'unit']),
            ];
        }

        // ── Widget produk & stok (retail, apotek, lainnya)
        if ($features['product_stock'] ?? false) {
            $products = fn () => DB::table('menu_items')->where('store_id', $store->id)
                ->where('uses_ingredients', false)->where('track_stock', true)->whereNull('parent_id');

            $detail['widgets']['stock'] = [
                'products' => $products()->count(),
                'stock_value' => (float) $products()->selectRaw('COALESCE(SUM(stock * COALESCE(cost_price,0)),0) as v')->value('v'),
                'out_of_stock' => $products()->where('stock', '<=', 0)->count(),
                'low_stock_count' => $products()->whereNotNull('min_stock')->whereColumn('stock', '<=', 'min_stock')->count(),
                'low_stock' => $products()->whereNotNull('min_stock')->whereColumn('stock', '<=', 'min_stock')
                    ->orderBy('stock')->limit(8)->get(['name', 'stock', 'min_stock', 'unit']),
                'stock_in_period' => (float) DB::table('product_stock_movements')->where('store_id', $store->id)
                    ->where('type', 'in')->where('created_at', '>=', $from)->sum('quantity'),
            ];

            if ($features['expiry'] ?? false) {
                $soon = $today->copy()->addDays(30)->toDateString();
                $detail['widgets']['expiry'] = [
                    'expired' => $products()->whereNotNull('expired_at')->where('expired_at', '<', $today->toDateString())->count(),
                    'expiring_30' => $products()->whereNotNull('expired_at')->whereBetween('expired_at', [$today->toDateString(), $soon])->count(),
                    'list' => $products()->whereNotNull('expired_at')->where('expired_at', '<=', $soon)
                        ->orderBy('expired_at')->limit(8)->get(['name', 'stock', 'unit', 'expired_at']),
                ];
            }
        }

        // ── Widget layanan & antrian (apotek/klinik & jasa dengan Antrian Nomor)
        $usesTickets = (bool) ($features['service_queue'] ?? false);
        if ($usesTickets || $type === 'jasa') {
            $ticketCounts = $usesTickets ? $this->ticketCounts($store->id) : null;
            $detail['widgets']['service'] = [
                'services' => DB::table('menu_items')->where('store_id', $store->id)->where('track_stock', false)->count(),
                'visits_today' => $ticketCounts ? $ticketCounts['total'] : (int) ($todayRow->orders ?? 0),
                'queue_today' => $ticketCounts ?? $this->queueCounts($store->id, $today),
                'avg_wait_minutes' => $ticketCounts['avg_wait_minutes'] ?? null,
                'member_visits_period' => $orders()->where('created_at', '>=', $from)->whereNotNull('member_id')->distinct()->count('member_id'),
                'busiest_hours' => $orders()->where('created_at', '>=', $from)
                    ->groupBy(DB::raw('HOUR(created_at)'))
                    ->select(DB::raw('HOUR(created_at) as hour'), DB::raw('COUNT(*) as orders'))
                    ->orderByDesc('orders')->limit(3)->get(),
            ];
        }

        return response()->json($detail);
    }

    /** Ringkasan tiket Antrian Nomor hari ini. */
    private function ticketCounts(int $storeId): array
    {
        $rows = DB::table('queue_tickets')->where('store_id', $storeId)->whereDate('queue_date', today())
            ->groupBy('status')->select('status', DB::raw('COUNT(*) as total'))
            ->pluck('total', 'status');
        $avgWait = DB::table('queue_tickets')->where('store_id', $storeId)->whereDate('queue_date', today())
            ->whereNotNull('called_at')
            ->selectRaw('AVG(TIMESTAMPDIFF(SECOND, created_at, called_at)) / 60 as m')->value('m');

        return [
            'total' => (int) $rows->sum(),
            'waiting' => (int) ($rows['waiting'] ?? 0),
            'in_progress' => (int) ($rows['called'] ?? 0) + (int) ($rows['serving'] ?? 0),
            'completed' => (int) ($rows['done'] ?? 0),
            'avg_wait_minutes' => $avgWait !== null ? round((float) $avgWait, 1) : null,
        ];
    }

    private function queueCounts(int $storeId, Carbon $today): array
    {
        $rows = DB::table('orders')->where('store_id', $storeId)->where('status', '!=', 'cancelled')
            ->where('created_at', '>=', $today)
            ->groupBy('queue_status')->select('queue_status', DB::raw('COUNT(*) as total'))
            ->pluck('total', 'queue_status');

        return [
            'waiting' => (int) ($rows['pending'] ?? 0) + (int) ($rows['hold'] ?? 0),
            'in_progress' => (int) ($rows['in_progress'] ?? 0),
            'completed' => (int) ($rows['completed'] ?? 0),
        ];
    }
}
