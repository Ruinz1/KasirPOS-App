<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Order;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Rekap pajak per NOTA (bukan per menu) untuk pelaporan harian/mingguan/bulanan.
 *
 * Pajak dihitung dari nilai satu nota lalu dibulatkan sekali per nota:
 *  - Nota yang sudah ditagih pajak  → pakai pajak yang tercatat di nota (orders.tax_amount).
 *  - Nota yang belum ditagih pajak  → dihitung dengan tarif patokan (default 10%):
 *        basis "exclusive": DPP = nilai nota,  pajak = DPP x 10%
 *        basis "inclusive": nilai nota sudah termasuk pajak, pajak = nota x 10/110
 *  - DPP (dasar pengenaan pajak) = penjualan menu + ongkir, tanpa parkir.
 *  - Hanya nota lunas & tidak dibatalkan.
 */
class TaxReportController extends Controller
{
    public function index(Request $request)
    {
        $user = $request->user();
        abort_unless($user->hasPermission('view_reports'), 403);

        $validated = $request->validate([
            'start_date' => 'nullable|date',
            'end_date' => 'nullable|date',
            'group' => 'nullable|in:daily,weekly,monthly',
            'rate' => 'nullable|numeric|min:0|max:100',
            'basis' => 'nullable|in:exclusive,inclusive',
            'detail' => 'nullable|boolean',
            'store_id' => 'nullable|integer',
        ]);

        $start = Carbon::parse($validated['start_date'] ?? now()->startOfMonth())->startOfDay();
        $end = Carbon::parse($validated['end_date'] ?? now())->endOfDay();
        $group = $validated['group'] ?? 'daily';
        $rate = (float) ($validated['rate'] ?? 10);
        $basis = $validated['basis'] ?? 'exclusive';

        $query = Order::query()
            ->where('orders.status', '!=', 'cancelled')
            ->where('orders.payment_status', 'paid')
            ->whereBetween('orders.created_at', [$start, $end]);
        if ($user->isAdmin() && !empty($validated['store_id'])) {
            $query->where('orders.store_id', $validated['store_id']);
        }

        // DPP nota & pajaknya, dihitung per baris (per nota) di database.
        $dpp = 'orders.subtotal';
        $estimate = $basis === 'inclusive'
            ? "ROUND({$dpp} * {$rate} / (100 + {$rate}))"
            : "ROUND({$dpp} * {$rate} / 100)";
        // Untuk basis inclusive, DPP nota yang belum dipajaki = nota - pajaknya
        $dppEstimated = $basis === 'inclusive' ? "({$dpp} - {$estimate})" : $dpp;
        $taxed = 'orders.tax_amount > 0';

        $periodExpr = match ($group) {
            'monthly' => "DATE_FORMAT(orders.created_at, '%Y-%m')",
            'weekly' => "YEARWEEK(orders.created_at, 3)",
            default => 'DATE(orders.created_at)',
        };

        $rows = (clone $query)
            ->selectRaw("{$periodExpr} as period")
            ->selectRaw('MIN(DATE(orders.created_at)) as first_day')
            ->selectRaw('COUNT(*) as nota_count')
            ->selectRaw("SUM(CASE WHEN {$taxed} THEN 1 ELSE 0 END) as taxed_count")
            ->selectRaw("SUM(CASE WHEN {$taxed} THEN orders.subtotal ELSE {$dppEstimated} END) as dpp")
            ->selectRaw("SUM(CASE WHEN {$taxed} THEN orders.tax_amount ELSE 0 END) as tax_charged")
            ->selectRaw("SUM(CASE WHEN {$taxed} THEN 0 ELSE {$estimate} END) as tax_estimated")
            ->selectRaw('SUM(orders.total) as total')
            ->selectRaw('SUM(COALESCE(orders.parking_fee, 0)) as parking')
            ->groupBy('period')
            ->orderBy('period')
            ->get();

        $periods = $rows->map(function ($r) use ($group) {
            [$from, $to, $label] = $this->periodRange($group, (string) $r->period, $r->first_day);
            $charged = (float) $r->tax_charged;
            $estimated = (float) $r->tax_estimated;
            return [
                'period' => (string) $r->period,
                'label' => $label,
                'from' => $from,
                'to' => $to,
                'nota_count' => (int) $r->nota_count,
                'taxed_count' => (int) $r->taxed_count,
                'dpp' => round((float) $r->dpp, 2),
                'tax_charged' => $charged,
                'tax_estimated' => $estimated,
                'tax_total' => $charged + $estimated,
                'total' => (float) $r->total,
                'parking' => (float) $r->parking,
            ];
        })->values();

        $sum = fn ($k) => round($periods->sum($k), 2);
        $response = [
            'start_date' => $start->toDateString(),
            'end_date' => $end->toDateString(),
            'group' => $group,
            'rate' => $rate,
            'basis' => $basis,
            'summary' => [
                'nota_count' => $periods->sum('nota_count'),
                'taxed_count' => $periods->sum('taxed_count'),
                'dpp' => $sum('dpp'),
                'tax_charged' => $sum('tax_charged'),
                'tax_estimated' => $sum('tax_estimated'),
                'tax_total' => $sum('tax_total'),
                'total' => $sum('total'),
                'parking' => $sum('parking'),
            ],
            'periods' => $periods,
            // Nota belum lunas tidak dihitung — ditampilkan sebagai pengingat
            'pending_count' => Order::query()
                ->where('status', '!=', 'cancelled')
                ->where('payment_status', 'pending')
                ->whereBetween('created_at', [$start, $end])
                ->when($user->isAdmin() && !empty($validated['store_id']), fn ($q) => $q->where('store_id', $validated['store_id']))
                ->count(),
        ];

        if ($request->boolean('detail')) {
            $response['notas'] = (clone $query)
                ->leftJoin('stores', 'stores.id', '=', 'orders.store_id')
                ->orderBy('orders.created_at')
                ->limit(20000)
                ->get([
                    'orders.id', 'orders.daily_number', 'orders.created_at', 'orders.customer_name',
                    'orders.payment_method', 'orders.subtotal', 'orders.tax_amount', 'orders.tax_percentage',
                    'orders.tax_inclusive', 'orders.total', 'orders.parking_fee', 'stores.name as store_name',
                    DB::raw("CASE WHEN {$taxed} THEN orders.subtotal ELSE {$dppEstimated} END as dpp"),
                    DB::raw("CASE WHEN {$taxed} THEN 0 ELSE {$estimate} END as tax_estimated"),
                ])
                ->map(fn ($o) => [
                    'id' => $o->id,
                    'daily_number' => $o->daily_number,
                    'created_at' => $o->created_at,
                    'store_name' => $o->store_name,
                    'customer_name' => $o->customer_name,
                    'payment_method' => $o->payment_method,
                    'dpp' => (float) $o->dpp,
                    'tax_percentage' => (float) $o->tax_amount > 0 ? (float) $o->tax_percentage : $rate,
                    'tax_charged' => (float) $o->tax_amount,
                    'tax_estimated' => (float) $o->tax_estimated,
                    'tax_total' => (float) $o->tax_amount + (float) $o->tax_estimated,
                    'source' => (float) $o->tax_amount > 0 ? 'nota' : 'dihitung',
                    'total' => (float) $o->total,
                    'parking' => (float) ($o->parking_fee ?? 0),
                ]);
        }

        return response()->json($response);
    }

    /** @return array{0:string,1:string,2:string} */
    private function periodRange(string $group, string $period, ?string $firstDay): array
    {
        $months = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        $days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

        if ($group === 'monthly') {
            $d = Carbon::createFromFormat('Y-m-d', $period . '-01')->startOfDay();
            return [$d->toDateString(), $d->copy()->endOfMonth()->toDateString(), $months[$d->month] . ' ' . $d->year];
        }
        if ($group === 'weekly') {
            $d = Carbon::parse($firstDay)->startOfWeek(Carbon::MONDAY);
            $e = $d->copy()->endOfWeek(Carbon::SUNDAY);
            return [$d->toDateString(), $e->toDateString(),
                'Minggu ' . $d->isoWeek . ': ' . $d->day . ' ' . substr($months[$d->month], 0, 3) . ' – ' . $e->day . ' ' . substr($months[$e->month], 0, 3) . ' ' . $e->year];
        }
        $d = Carbon::parse($period);
        return [$d->toDateString(), $d->toDateString(), $days[$d->dayOfWeek] . ', ' . $d->day . ' ' . $months[$d->month] . ' ' . $d->year];
    }
}
