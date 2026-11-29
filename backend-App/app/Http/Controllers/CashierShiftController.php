<?php

namespace App\Http\Controllers;

use App\Models\CashierShift;
use App\Models\Order;
use App\Models\DailyShopping;
use App\Models\Store;
use App\Models\AppNotification;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\OwnerNotifier;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

class CashierShiftController extends Controller
{
    /**
     * Get list of shifts with optional filters.
     * Owner/Admin: sees all shifts for their store(s).
     * Kasir: sees only their own shifts.
     */
    public function index(Request $request)
    {
        $user = Auth::user();

        $query = CashierShift::with('user')
            ->orderBy('opened_at', 'desc');

        // Admin can filter by store_id
        if ($user->role === 'admin' && $request->has('store_id')) {
            $query->where('store_id', $request->input('store_id'));
        }

        // Kasir can only see their own shifts
        if ($user->isKasir()) {
            $query->where('user_id', $user->id);
        }

        // Filter by specific user (for owner/admin)
        if ($request->has('user_id') && !$user->isKasir()) {
            $query->where('user_id', $request->input('user_id'));
        }

        // Filter by date range
        if ($request->has('start_date')) {
            $query->whereDate('opened_at', '>=', $request->input('start_date'));
        }
        if ($request->has('end_date')) {
            $query->whereDate('opened_at', '<=', $request->input('end_date'));
        }

        // Filter by status
        if ($request->has('status')) {
            $query->where('status', $request->input('status'));
        }

        $shifts = $query->get();

        return response()->json($shifts);
    }

    /**
     * Status shift untuk halaman Kasir:
     *  - shift   : shift terbuka milik user ini (+ live_data)
     *  - store_open_shift : shift terbuka orang lain di outlet ini (bila ada)
     *  - schedule : jadwal shift outlet & shift yang berlaku sekarang
     *  - changeover : sudah waktunya ganti shift? (alert, tetap boleh melayani)
     *  - suggested_opening_cash : kas akhir shift sebelumnya (dikurangi setoran)
     */
    public function active(Request $request)
    {
        $user = Auth::user();
        $store = $user->store_id ? Store::find($user->store_id) : null;
        $activeShift = CashierShift::activeFor($user);
        $now = now();

        $payload = [
            'shift' => null,
            'live_data' => null,
            'require_shift' => $store ? (bool) ($store->require_shift ?? true) : false,
            'schedule' => $store ? $store->shiftSchedule() : [],
            // Shift yang AKAN dibuka (berurutan per hari), bukan menurut jam
            'current_slot' => $store ? collect($store->nextShiftSlotToday())->only(['name', 'start'])->all() : null,
            'changeover' => null,
            // Jam buka shift pertama untuk kasir (owner bebas kapan pun)
            'open_window' => $store ? $store->shiftOpenWindow() : null,
            'can_open' => $store ? $store->canOpenShift($user, $now) : ['allowed' => true, 'message' => null],
            'open_request' => $store ? $this->pendingOpenRequest($user, $store) : null,
            'notify_settings' => $store && ($user->isOwner() || $user->hasPermission('manage_store'))
                ? ['owner_whatsapp' => $store->owner_whatsapp, 'shift_alert_threshold' => (float) ($store->shift_alert_threshold ?? 10000), 'wa_ready' => (bool) config('services.whatsapp.owner_alert_template')]
                : null,
            'store_open_shift' => null,
            'suggested_opening_cash' => null,
            'last_closed_shift' => null,
            'expenses' => [],
        ];

        if ($activeShift) {
            $payload['shift'] = $activeShift->load('user:id,name');
            $payload['live_data'] = $activeShift->calculateShiftData();
            $payload['expenses'] = DailyShopping::withoutGlobalScopes()
                ->where('cashier_shift_id', $activeShift->id)->where('paid_from_cash', true)
                ->orderBy('created_at')->get(['id', 'item_name', 'quantity', 'unit', 'total_price', 'notes', 'created_at']);
            $payload['changeover'] = $store ? $this->changeover($store, $activeShift, $now) : null;
        } elseif ($store) {
            $other = CashierShift::openInStore($store->id);
            if ($other) {
                $payload['store_open_shift'] = [
                    'id' => $other->id,
                    'user' => $other->user?->only(['id', 'name']),
                    'shift_label' => $other->shift_label,
                    'opened_at' => $other->opened_at,
                ];
                // Owner / pengelola toko boleh melihat isi laci kasir yang sedang bertugas
                if ($user->isOwner() || $user->hasPermission('manage_store') || $user->hasPermission('view_reports')) {
                    $live = $other->calculateShiftData();
                    $payload['store_open_shift'] += [
                        'opening_cash' => (float) $other->opening_cash,
                        'expected_cash' => $live['expected_cash'],
                        'cash_sales' => $live['cash_sales'],
                        'qris_sales' => $live['qris_sales'],
                        'card_sales' => $live['card_sales'],
                        'total_transactions' => $live['total_transactions'],
                        'changeover' => $store ? $this->changeover($store, $other, $now) : null,
                    ];
                }
            }
            $last = CashierShift::withoutGlobalScopes()->with('user:id,name')
                ->where('store_id', $store->id)->where('status', 'closed')
                ->latest('closed_at')->first();
            if ($last) {
                $payload['last_closed_shift'] = [
                    'id' => $last->id,
                    'user' => $last->user?->only(['id', 'name']),
                    'shift_label' => $last->shift_label,
                    'closed_at' => $last->closed_at,
                    'closing_cash' => (float) $last->closing_cash,
                    'cash_taken' => (float) $last->cash_taken,
                ];
                // Uang yang ditinggal di laci untuk shift berikutnya
                if ($last->closed_at && $last->closed_at->isSameDay($now)) {
                    $payload['suggested_opening_cash'] = max(0, (float) $last->closing_cash - (float) $last->cash_taken);
                }
            }
        }

        return response()->json($payload);
    }

    /**
     * Sudah masuk jam shift berikutnya? Kasir tetap boleh melayani (mis. masih
     * ada pesanan berjalan), tapi diingatkan untuk serah terima shift.
     */
    private function changeover(Store $store, CashierShift $shift, \Carbon\Carbon $now): ?array
    {
        if (!$shift->opened_at->isSameDay($now)) {
            return [
                'due' => true,
                'reason' => 'stale',
                'message' => 'Shift ini dibuka ' . $shift->opened_at->translatedFormat('l, d M H:i') . ' dan belum ditutup. Tutup dulu, lalu buka shift hari ini.',
                'next_label' => $store->shiftSlotAt($now)['current']['name'],
                'due_at' => $shift->opened_at->copy()->endOfDay(),
            ];
        }
        $schedule = $store->shiftSchedule();
        $idx = collect($schedule)->search(fn ($s) => $s['name'] === $shift->shift_label);
        $next = $idx === false ? null : ($schedule[$idx + 1] ?? null);
        if (!$next) {
            return null;
        }
        $nextAt = $shift->opened_at->copy()->setTimeFromTimeString($next['start']);
        // Shift yang baru dibuka SETELAH jam shift berikutnya (mis. Shift 1 dibuka
        // jam 16:30) tidak langsung diminta ganti — ia menutup jadwal itu sendiri.
        if ($shift->opened_at->gte($nextAt)) {
            return null;
        }
        return [
            'due' => $now->gte($nextAt),
            'reason' => 'schedule',
            'message' => "Jam {$next['start']} waktunya {$next['name']}.",
            'next_label' => $next['name'],
            'due_at' => $nextAt,
        ];
    }

    /**
     * Buka shift. Satu outlet hanya boleh satu shift terbuka (satu laci kasir),
     * supaya uang tidak tercampur antar kasir.
     */
    public function open(Request $request)
    {
        $user = Auth::user();

        $request->validate([
            'opening_cash' => 'required|numeric|min:0',
            'notes_open' => 'nullable|string|max:500',
            'shift_label' => 'nullable|string|max:50',
        ]);

        $existingShift = CashierShift::activeFor($user);
        if ($existingShift) {
            return response()->json([
                'message' => 'Anda masih memiliki shift yang aktif. Tutup shift sebelumnya terlebih dahulu.',
                'active_shift' => $existingShift,
            ], 422);
        }

        $storeId = $user->isAdmin() ? $request->input('store_id', $user->store_id) : $user->store_id;
        abort_unless($storeId, 422, 'Pilih outlet terlebih dahulu.');

        $other = CashierShift::openInStore((int) $storeId);
        if ($other) {
            return response()->json([
                'message' => "{$other->shift_label} oleh {$other->user?->name} masih terbuka sejak " . $other->opened_at->format('H:i')
                    . '. Shift itu harus ditutup (serah terima) dulu supaya uang laci tidak tercampur.',
                'code' => 'store_shift_open',
            ], 422);
        }

        // Urutan shift ditentukan sistem: shift pertama hari ini = Shift 1, dst.
        $store = Store::find($storeId);
        if ($store) {
            $can = $store->canOpenShift($user);
            if (!$can['allowed']) {
                return response()->json(['message' => $can['message'], 'code' => 'shift_open_window'], 422);
            }
        }
        $label = $store ? $store->nextShiftSlotToday()['name'] : ($request->input('shift_label') ?: null);

        $shift = CashierShift::create([
            'user_id' => $user->id,
            'store_id' => $storeId,
            'opened_at' => now(),
            'opening_cash' => $request->input('opening_cash'),
            'notes_open' => $request->input('notes_open'),
            'status' => 'open',
            'ledger' => true,
            'shift_label' => $label,
        ]);

        AuditLogger::log(
            $request,
            'shift.buka',
            "Buka {$label} dengan modal awal Rp " . number_format((float) $shift->opening_cash, 0, ',', '.'),
            'CashierShift',
            $shift->id,
            null,
            ['opening_cash' => $shift->opening_cash, 'shift_label' => $label],
            $storeId,
        );

        return response()->json([
            'message' => 'Shift berhasil dibuka',
            'shift' => $shift->load('user'),
        ], 201);
    }

    /**
     * Tutup shift / serah terima. Kasir menghitung uang di laci (closing_cash);
     * uang yang diambil/disetor ke owner dicatat di cash_taken, sisanya jadi
     * modal awal shift berikutnya.
     */
    public function close(Request $request, $id)
    {
        $user = Auth::user();

        $request->validate([
            'closing_cash' => 'required|numeric|min:0',
            'cash_taken' => 'nullable|numeric|min:0',
            'notes_close' => 'nullable|string|max:500',
            'adjustments' => 'nullable|array',
            'adjustments.*.amount' => 'required|numeric|min:0',
            'adjustments.*.notes' => 'nullable|string|max:255',
            'adjustments.*.is_shopping' => 'nullable|boolean',
        ]);

        $shift = CashierShift::findOrFail($id);

        // Kasir pemilik shift, owner, atau yang berhak mengelola toko (mis. shift lupa ditutup)
        $canClose = $shift->user_id === $user->id || $user->isAdmin() || $user->isOwner() || $user->hasPermission('manage_store');
        if (!$canClose) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        if ($shift->status === 'closed') {
            return response()->json([
                'message' => 'Shift ini sudah ditutup sebelumnya.',
            ], 422);
        }

        $closingCash = (float) $request->input('closing_cash');
        $cashTaken = (float) $request->input('cash_taken', 0);
        if ($cashTaken > $closingCash) {
            return response()->json(['message' => 'Uang yang diambil/disetor tidak boleh lebih dari uang di laci.'], 422);
        }

        DB::beginTransaction();
        try {
            $adjustments = $request->input('adjustments', []);
            $shift->adjustments = $adjustments;

            // (cara lama) belanja yang baru dicatat saat tutup shift
            foreach ($adjustments as $adj) {
                if (!empty($adj['is_shopping'])) {
                    $this->createCashExpense($shift, $adj['notes'] ?: 'Belanja Kasir', 1, 'pcs', (float) $adj['amount'], null);
                }
            }

            $shiftData = $shift->calculateShiftData();
            $expectedCash = $shiftData['expected_cash'];
            $discrepancy = $closingCash - $expectedCash;

            $shift->update([
                'closed_at' => now(),
                'closing_cash' => $closingCash,
                'cash_taken' => $cashTaken ?: null,
                'expected_cash' => $expectedCash,
                'cash_sales' => $shiftData['cash_sales'],
                'cash_change' => $shiftData['cash_change'],
                'qris_sales' => $shiftData['qris_sales'],
                'card_sales' => $shiftData['card_sales'],
                'discrepancy' => $discrepancy,
                'total_transactions' => $shiftData['total_transactions'],
                'total_revenue' => $shiftData['total_revenue'],
                'notes_close' => $request->input('notes_close'),
                'status' => 'closed',
            ]);

            DB::commit();

            $selisihLabel = abs($discrepancy) < 1
                ? 'sesuai'
                : ($discrepancy > 0 ? 'lebih Rp ' : 'kurang Rp ') . number_format(abs($discrepancy), 0, ',', '.');

            AuditLogger::log(
                $request,
                'shift.tutup',
                "Tutup " . ($shift->shift_label ?: 'shift') . ($shift->user_id !== $user->id ? " milik {$shift->user?->name}" : '')
                    . ". Kas akhir Rp " . number_format($closingCash, 0, ',', '.')
                    . ", seharusnya Rp " . number_format((float) $expectedCash, 0, ',', '.')
                    . " (selisih: {$selisihLabel})"
                    . ($cashTaken ? ", diambil/disetor Rp " . number_format($cashTaken, 0, ',', '.') : ''),
                'CashierShift',
                $shift->id,
                null,
                [
                    'closing_cash' => $closingCash,
                    'cash_taken' => $cashTaken,
                    'expected_cash' => $expectedCash,
                    'discrepancy' => $discrepancy,
                ],
                $shift->store_id,
            );

            $this->alertDiscrepancy($shift->fresh()->load('user'), (float) $discrepancy, $user);

            return response()->json([
                'message' => 'Shift berhasil ditutup',
                'shift' => $shift->fresh()->load('user'),
                // Modal awal yang disarankan untuk shift berikutnya
                'next_opening_cash' => max(0, $closingCash - $cashTaken),
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal menutup shift: ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Belanja yang dibayar pakai uang laci kasir selama shift (mis. beli es batu,
     * gas, galon). Tercatat di Belanja Harian & mengurangi kas seharusnya.
     */
    public function storeExpense(Request $request, $id)
    {
        $user = Auth::user();
        $shift = CashierShift::findOrFail($id);
        if ($shift->status !== 'open') {
            return response()->json(['message' => 'Shift sudah ditutup.'], 422);
        }
        if ($shift->user_id !== $user->id && !$user->isOwner() && !$user->isAdmin()) {
            return response()->json(['message' => 'Hanya kasir pemilik shift yang bisa mencatat belanja dari laci.'], 403);
        }

        $v = $request->validate([
            'item_name' => 'required|string|max:255',
            'quantity' => 'nullable|numeric|min:0.01',
            'unit' => 'nullable|string|max:30',
            'total_price' => 'required|numeric|min:1',
            'notes' => 'nullable|string|max:255',
        ]);

        $live = $shift->calculateShiftData();
        if ((float) $v['total_price'] > $live['expected_cash']) {
            return response()->json([
                'message' => 'Uang di laci (seharusnya Rp ' . number_format($live['expected_cash'], 0, ',', '.') . ') tidak cukup untuk belanja ini.',
            ], 422);
        }

        $expense = $this->createCashExpense($shift, $v['item_name'], (float) ($v['quantity'] ?? 1), $v['unit'] ?? 'pcs', (float) $v['total_price'], $v['notes'] ?? null);

        AuditLogger::log($request, 'shift.belanja_kas', "Belanja dari uang kasir: {$expense->item_name} Rp " . number_format((float) $expense->total_price, 0, ',', '.'),
            'CashierShift', $shift->id, null, ['daily_shopping_id' => $expense->id, 'total' => $expense->total_price], $shift->store_id);

        return response()->json($expense, 201);
    }

    public function destroyExpense(Request $request, $id, $expenseId)
    {
        $user = Auth::user();
        $shift = CashierShift::findOrFail($id);
        if ($shift->status !== 'open') {
            return response()->json(['message' => 'Shift sudah ditutup — belanja tidak bisa dihapus lagi.'], 422);
        }
        if ($shift->user_id !== $user->id && !$user->isOwner() && !$user->isAdmin()) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        DailyShopping::withoutGlobalScopes()->where('cashier_shift_id', $shift->id)->where('paid_from_cash', true)
            ->whereKey($expenseId)->delete();
        return response()->json(['ok' => true]);
    }

    private function createCashExpense(CashierShift $shift, string $name, float $qty, string $unit, float $total, ?string $notes): DailyShopping
    {
        $label = $shift->shift_label ?: 'shift';
        return DailyShopping::create([
            'store_id' => $shift->store_id,
            'user_id' => $shift->user_id,
            'item_name' => $name,
            'quantity' => $qty,
            'unit' => $unit,
            'price_per_unit' => $qty > 0 ? round($total / $qty, 2) : $total,
            'total_price' => $total,
            'status' => 'baru',
            'notes' => trim("Dibayar dari uang kasir ({$label} " . $shift->opened_at->format('d/m') . ')' . ($notes ? " — {$notes}" : '')),
            'shopping_date' => now()->toDateString(),
            'cashier_shift_id' => $shift->id,
            'paid_from_cash' => true,
        ]);
    }

    /** Selisih kas di atas batas -> notifikasi (lonceng + WA) ke owner. */
    private function alertDiscrepancy(CashierShift $shift, float $discrepancy, User $closer): void
    {
        $store = Store::find($shift->store_id);
        if (!$store) {
            return;
        }
        $threshold = (float) ($store->shift_alert_threshold ?? 10000);
        if (abs($discrepancy) < max(1, $threshold)) {
            return;
        }
        $rp = fn ($v) => 'Rp ' . number_format(abs((float) $v), 0, ',', '.');
        $kind = $discrepancy < 0 ? 'KURANG' : 'LEBIH';
        $label = $shift->shift_label ?: 'Shift';
        $body = "{$label} {$shift->user?->name} ditutup " . $shift->closed_at?->format('H:i')
            . ": kas {$kind} {$rp($discrepancy)} (dihitung {$rp($shift->closing_cash)}, seharusnya {$rp($shift->expected_cash)})."
            . ($shift->notes_close ? " Catatan: {$shift->notes_close}" : ' Tanpa catatan.');
        OwnerNotifier::notify($store, 'shift_discrepancy', "Selisih kas {$label}: {$kind} {$rp($discrepancy)}", $body, [
            'shift_id' => $shift->id,
            'discrepancy' => $discrepancy,
        ], true, $closer->isOwner() ? $closer->id : null);
    }

    /** Permintaan buka shift yang masih menunggu (dalam 30 menit terakhir). */
    private function pendingOpenRequest(User $user, Store $store): ?array
    {
        $req = AppNotification::where('type', 'shift_open_request')
            ->where('store_id', $store->id)
            ->where('created_at', '>=', now()->subMinutes(30))
            ->whereJsonContains('data->requester_id', $user->id)
            ->latest('id')->first();
        return $req ? ['requested_at' => $req->created_at, 'granted' => $store->hasShiftOpenGrant($user)] : null;
    }

    /**
     * Kasir di luar jam buka: minta owner mengizinkan buka shift.
     * Dibatasi 1 permintaan per 10 menit.
     */
    public function requestOpen(Request $request)
    {
        $user = Auth::user();
        $store = $user->store_id ? Store::find($user->store_id) : null;
        abort_unless($store, 422, 'Pilih outlet terlebih dahulu.');

        $can = $store->canOpenShift($user);
        if ($can['allowed']) {
            return response()->json(['message' => 'Anda sudah bisa membuka shift sekarang.'], 422);
        }
        $recent = AppNotification::where('type', 'shift_open_request')->where('store_id', $store->id)
            ->where('created_at', '>=', now()->subMinutes(10))
            ->whereJsonContains('data->requester_id', $user->id)->exists();
        if ($recent) {
            return response()->json(['message' => 'Permintaan sudah dikirim. Tunggu owner merespons (bisa kirim ulang setelah 10 menit).'], 429);
        }

        $reason = trim((string) $request->input('reason', ''));
        $w = $store->shiftOpenWindow();
        $sent = OwnerNotifier::notify($store, 'shift_open_request', "{$user->name} minta izin buka shift",
            "{$user->name} ingin membuka shift jam " . now()->format('H:i') . " (di luar jam buka {$w['start']}–{$w['end']})."
                . ($reason !== '' ? " Alasan: {$reason}" : ''),
            ['requester_id' => $user->id, 'requester_name' => $user->name]);

        if (!$sent) {
            return response()->json(['message' => 'Tidak ada owner/pengelola outlet yang bisa menerima permintaan.'], 422);
        }
        return response()->json(['message' => 'Permintaan terkirim ke owner.']);
    }

    /** Owner/pengelola: izinkan kasir membuka shift di luar jam buka (berlaku 30 menit). */
    public function grantOpen(Request $request)
    {
        $user = Auth::user();
        abort_unless($user->isOwner() || $user->hasPermission('manage_store'), 403);
        $v = $request->validate(['user_id' => 'required|integer']);

        $cashier = User::withoutGlobalScopes()->findOrFail($v['user_id']);
        $store = $cashier->store_id ? Store::find($cashier->store_id) : null;
        $allowedStores = $user->isOwner() ? $user->accessibleStoreIds() : [(int) $user->store_id];
        abort_unless($store && in_array((int) $store->id, $allowedStores, true), 403);

        $until = now()->addMinutes(30);
        OwnerNotifier::notifyUser($cashier, $store->id, 'shift_open_granted', 'Owner mengizinkan Anda buka shift',
            "{$user->name} mengizinkan Anda membuka shift sampai jam " . $until->format('H:i') . '. Buka shift di halaman Kasir.',
            ['until' => $until->toIso8601String(), 'granted_by' => $user->id]);

        // Tandai permintaan sudah ditangani untuk semua penerima
        AppNotification::where('type', 'shift_open_request')->where('store_id', $store->id)
            ->whereJsonContains('data->requester_id', $cashier->id)
            ->where('created_at', '>=', now()->subHours(2))
            ->get()->each(function (AppNotification $n) use ($user) {
                $n->update(['read_at' => $n->read_at ?? now(), 'data' => array_merge($n->data ?? [], ['granted' => true, 'granted_by_name' => $user->name])]);
            });

        AuditLogger::log($request, 'shift.izin_buka', "Izinkan {$cashier->name} buka shift di luar jam buka (sampai " . $until->format('H:i') . ')', 'User', $cashier->id, null, null, $store->id);

        return response()->json(['message' => "{$cashier->name} diizinkan membuka shift sampai " . $until->format('H:i') . '.', 'until' => $until]);
    }

    /** Owner: atur jadwal shift & kewajiban buka shift. */
    public function settings(Request $request)
    {
        $user = Auth::user();
        abort_unless($user->isOwner() || $user->hasPermission('manage_store'), 403);
        abort_unless($user->store_id && !$user->isAllStoresMode(), 422, 'Pilih outlet terlebih dahulu.');

        $v = $request->validate([
            'shift_schedule' => 'nullable|array|max:6',
            'shift_schedule.*.name' => 'required|string|max:50',
            'shift_schedule.*.start' => ['required', 'regex:/^\d{2}:\d{2}$/'],
            'require_shift' => 'nullable|boolean',
            'shift_open_start' => ['nullable', 'regex:/^\d{2}:\d{2}$/'],
            'shift_open_end' => ['nullable', 'regex:/^\d{2}:\d{2}$/'],
            'owner_whatsapp' => ['nullable', 'string', 'max:30', 'regex:/^[0-9+ \-]{8,30}$/'],
            'shift_alert_threshold' => 'nullable|numeric|min:0',
        ]);

        $store = Store::findOrFail($user->store_id);
        if (array_key_exists('shift_schedule', $v)) {
            $store->shift_schedule = $v['shift_schedule'] ? collect($v['shift_schedule'])->sortBy('start')->values()->all() : null;
        }
        if (array_key_exists('require_shift', $v) && $v['require_shift'] !== null) {
            $store->require_shift = (bool) $v['require_shift'];
        }
        foreach (['shift_open_start', 'shift_open_end'] as $col) {
            if (!empty($v[$col])) {
                $store->{$col} = $v[$col];
            }
        }
        if (array_key_exists('owner_whatsapp', $v)) {
            $store->owner_whatsapp = $v['owner_whatsapp'] ?: null;
        }
        if (isset($v['shift_alert_threshold'])) {
            $store->shift_alert_threshold = $v['shift_alert_threshold'];
        }
        $w = $store->shiftOpenWindow();
        if ($w['end'] < $w['start']) {
            return response()->json(['message' => 'Jam akhir buka shift harus setelah jam mulai.'], 422);
        }
        $store->save();

        return response()->json(['schedule' => $store->shiftSchedule(), 'require_shift' => (bool) $store->require_shift, 'open_window' => $store->shiftOpenWindow()]);
    }

    /**
     * Get detail of a specific shift.
     */
    public function show($id)
    {
        $user = Auth::user();

        $shift = CashierShift::with('user')->findOrFail($id);

        // Kasir can only view their own shifts
        if ($user->isKasir() && $shift->user_id !== $user->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $liveData = $shift->status === 'open' || $shift->ledger ? $shift->calculateShiftData() : null;

        return response()->json([
            'shift' => $shift,
            'live_data' => $liveData,
            'expenses' => DailyShopping::withoutGlobalScopes()->where('cashier_shift_id', $shift->id)
                ->where('paid_from_cash', true)->orderBy('created_at')
                ->get(['id', 'item_name', 'quantity', 'unit', 'total_price', 'notes', 'created_at']),
        ]);
    }

    /**
     * Get summary statistics for shifts.
     */
    public function summary(Request $request)
    {
        $user = Auth::user();

        $query = CashierShift::query();

        // Admin can filter by store_id
        if ($user->role === 'admin' && $request->has('store_id')) {
            $query->where('store_id', $request->input('store_id'));
        }

        // Kasir can only see own stats
        if ($user->isKasir()) {
            $query->where('user_id', $user->id);
        }

        // Default: current month
        $startDate = $request->input('start_date', now()->startOfMonth()->toDateString());
        $endDate = $request->input('end_date', now()->toDateString());

        $query->whereDate('opened_at', '>=', $startDate)
              ->whereDate('opened_at', '<=', $endDate);

        $shifts = $query->get();

        $closedShifts = $shifts->where('status', 'closed');

        $totalShifts = $shifts->count();
        $closedCount = $closedShifts->count();
        $totalRevenue = $closedShifts->sum('total_revenue');
        $totalTransactions = $closedShifts->sum('total_transactions');
        $totalDiscrepancy = $closedShifts->sum('discrepancy');
        $avgDiscrepancy = $closedCount > 0 ? $totalDiscrepancy / $closedCount : 0;
        $negativeDiscrepancyCount = $closedShifts->where('discrepancy', '<', 0)->count();
        $openShiftsCount = $shifts->where('status', 'open')->count();

        return response()->json([
            'total_shifts' => $totalShifts,
            'closed_shifts' => $closedCount,
            'open_shifts' => $openShiftsCount,
            'total_revenue' => $totalRevenue,
            'total_transactions' => $totalTransactions,
            'total_discrepancy' => $totalDiscrepancy,
            'avg_discrepancy' => round($avgDiscrepancy, 2),
            'negative_discrepancy_count' => $negativeDiscrepancyCount,
        ]);
    }

    /**
     * Update a cashier shift (Edit).
     */
    public function update(Request $request, $id)
    {
        $user = Auth::user();
        $shift = CashierShift::findOrFail($id);

        // Only shift owner or admin/owner role can update
        if ($shift->user_id !== $user->id && !$user->isAdmin() && $user->role !== 'owner') {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $request->validate([
            'opening_cash' => 'sometimes|numeric|min:0',
            'closing_cash' => 'nullable|numeric|min:0',
            'notes_open' => 'nullable|string|max:500',
            'notes_close' => 'nullable|string|max:500',
            'status' => 'sometimes|in:open,closed',
            'adjustments' => 'nullable|array',
            'adjustments.*.amount' => 'required|numeric|min:0',
            'adjustments.*.notes' => 'nullable|string|max:255',
            'adjustments.*.is_shopping' => 'nullable|boolean',
        ]);

        DB::beginTransaction();
        try {
            if ($request->has('opening_cash')) {
                $shift->opening_cash = $request->input('opening_cash');
            }
            if ($request->has('closing_cash')) {
                $shift->closing_cash = $request->input('closing_cash');
            }
            if ($request->has('notes_open')) {
                $shift->notes_open = $request->input('notes_open');
            }
            if ($request->has('notes_close')) {
                $shift->notes_close = $request->input('notes_close');
            }
            if ($request->has('status')) {
                $shift->status = $request->input('status');
            }
            
            // Sync adjustments & daily shopping
            if ($request->has('adjustments')) {
                $adjustments = $request->input('adjustments');
                $shift->adjustments = $adjustments;
                
                // Sync daily shopping
                DailyShopping::where('cashier_shift_id', $shift->id)
                    ->where('notes', 'Diinput otomatis dari Shift Kasir')
                    ->delete();

                foreach ($adjustments as $adj) {
                    if (!empty($adj['is_shopping'])) {
                        DailyShopping::create([
                            'store_id' => $shift->store_id,
                            'user_id' => $shift->user_id,
                            'item_name' => $adj['notes'] ?: 'Belanja Kasir',
                            'quantity' => 1,
                            'unit' => 'pcs',
                            'price_per_unit' => $adj['amount'],
                            'total_price' => $adj['amount'],
                            'status' => 'baru',
                            'notes' => 'Diinput otomatis dari Shift Kasir',
                            'shopping_date' => $shift->opened_at->format('Y-m-d'),
                            'cashier_shift_id' => $shift->id,
                            'paid_from_cash' => true,
                        ]);
                    }
                }
            }

            // Recalculate shift data if closed or if we want to save latest calculations
            $shiftData = $shift->calculateShiftData();
            
            $shift->cash_sales = $shiftData['cash_sales'];
            $shift->cash_change = $shiftData['cash_change'];
            $shift->qris_sales = $shiftData['qris_sales'];
            $shift->card_sales = $shiftData['card_sales'];
            $shift->total_transactions = $shiftData['total_transactions'];
            $shift->total_revenue = $shiftData['total_revenue'];
            $shift->expected_cash = $shiftData['expected_cash'];

            if ($shift->status === 'closed') {
                $closingCash = $shift->closing_cash ?? 0;
                $shift->discrepancy = $closingCash - $shift->expected_cash;
                if (!$shift->closed_at) {
                    $shift->closed_at = now();
                }
            } else {
                $shift->closed_at = null;
                $shift->closing_cash = null;
                $shift->discrepancy = null;
            }

            $shift->save();
            DB::commit();

            return response()->json([
                'message' => 'Shift berhasil diperbarui',
                'shift' => $shift->load('user'),
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal diperbarui: ' . $e->getMessage(),
            ], 500);
        }
    }

    /**
     * Delete a cashier shift (Delete).
     */
    public function destroy($id)
    {
        $user = Auth::user();
        
        // Only admin/owner can delete
        if (!$user->isAdmin() && $user->role !== 'owner') {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $shift = CashierShift::findOrFail($id);

        DB::beginTransaction();
        try {
            // Delete auto-created daily shopping items associated with this shift
            DailyShopping::where('cashier_shift_id', $shift->id)
                ->where('notes', 'Diinput otomatis dari Shift Kasir')
                ->delete();

            $shift->delete();
            DB::commit();

            return response()->json([
                'message' => 'Shift berhasil dihapus',
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal menghapus shift: ' . $e->getMessage(),
            ], 500);
        }
    }
}
