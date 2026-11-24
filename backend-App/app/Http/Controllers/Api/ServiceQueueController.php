<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\QueueService;
use App\Models\QueueTicket;
use App\Models\Store;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Antrian layanan untuk klinik, apotek & jasa:
 * ambil nomor -> panggil ke loket/ruang -> layani -> selesai / pindah layanan.
 */
class ServiceQueueController extends Controller
{
    private const COLORS = ['blue', 'green', 'orange', 'violet', 'red', 'aqua', 'yellow', 'magenta'];

    // ── Layanan (poli / loket) ──────────────────────────────────────────────

    public function services(Request $request)
    {
        $store = $this->activeStore($request);
        QueueService::ensureDefaultsFor($store);

        return response()->json(
            QueueService::where('store_id', $store->id)->orderBy('sort_order')->orderBy('id')->get()
        );
    }

    public function storeService(Request $request)
    {
        $store = $this->activeStore($request);
        $this->authorizeSettings($request->user());

        $data = $this->validateService($request, $store->id);
        $data['store_id'] = $store->id;
        $data['sort_order'] = (int) QueueService::where('store_id', $store->id)->max('sort_order') + 1;

        return response()->json(QueueService::create($data), 201);
    }

    public function updateService(Request $request, QueueService $service)
    {
        $this->authorizeSettings($request->user());
        $service->update($this->validateService($request, $service->store_id, $service->id, true));
        return response()->json($service);
    }

    public function destroyService(Request $request, QueueService $service)
    {
        $this->authorizeSettings($request->user());
        if ($service->tickets()->whereIn('status', QueueTicket::ACTIVE_STATUSES)->exists()) {
            return response()->json(['message' => 'Masih ada antrian aktif di layanan ini. Nonaktifkan saja, atau selesaikan antriannya dulu.'], 422);
        }
        $service->delete();
        return response()->json(['message' => 'Layanan dihapus']);
    }

    // ── Tiket ───────────────────────────────────────────────────────────────

    /**
     * Daftar tiket hari ini (atau ?date=) + ringkasan per layanan.
     */
    public function tickets(Request $request)
    {
        $store = $this->activeStore($request);
        $date = $request->input('date', today()->toDateString());

        $query = QueueTicket::with('service:id,name,code,color', 'transferredFrom:id,code')
            ->where('store_id', $store->id)
            ->whereDate('queue_date', $date)
            ->orderBy('number');
        if ($request->filled('service_id')) {
            $query->where('queue_service_id', $request->integer('service_id'));
        }
        // Untuk kasir: nomor hari ini yang belum punya tagihan
        if ($request->boolean('billable')) {
            $query->whereNull('order_id')->whereNotIn('status', ['cancelled']);
        }
        $tickets = $query->get();

        $stats = $tickets->groupBy('queue_service_id')->map(fn ($rows, $serviceId) => [
            'service_id' => (int) $serviceId,
            'total' => $rows->count(),
            'waiting' => $rows->where('status', 'waiting')->count(),
            'called' => $rows->where('status', 'called')->count(),
            'serving' => $rows->where('status', 'serving')->count(),
            'done' => $rows->where('status', 'done')->count(),
            'skipped' => $rows->where('status', 'skipped')->count(),
            'avg_wait_minutes' => $this->averageMinutes($rows, 'created_at', 'called_at'),
            'avg_service_minutes' => $this->averageMinutes($rows, 'served_at', 'done_at'),
        ])->values();

        return response()->json(['date' => $date, 'tickets' => $tickets, 'stats' => $stats]);
    }

    /**
     * Ambil nomor antrian.
     */
    public function take(Request $request)
    {
        $store = $this->activeStore($request);
        $validated = $request->validate([
            'queue_service_id' => ['required', Rule::exists('queue_services', 'id')->where('store_id', $store->id)->where('is_active', true)],
            'customer_name' => 'nullable|string|max:120',
            'customer_phone' => 'nullable|string|max:30',
            'member_id' => ['nullable', Rule::exists('members', 'id')->where('store_id', $store->id)],
            'notes' => 'nullable|string|max:255',
        ]);

        $ticket = $this->issueTicket($store->id, (int) $validated['queue_service_id'], $validated + ['created_by' => $request->user()->id]);

        return response()->json($ticket->load('service:id,name,code,color'), 201);
    }

    /**
     * Panggil nomor berikutnya di sebuah layanan.
     */
    public function callNext(Request $request, QueueService $service)
    {
        $this->authorizeOperate($request->user());
        $validated = $request->validate(['counter' => 'nullable|string|max:40']);

        $ticket = DB::transaction(function () use ($service, $validated, $request) {
            $next = QueueTicket::where('queue_service_id', $service->id)
                ->whereDate('queue_date', today())
                ->where('status', 'waiting')
                ->orderBy('number')
                ->lockForUpdate()
                ->first();
            if (!$next) {
                return null;
            }
            $next->update([
                'status' => 'called',
                'counter' => $validated['counter'] ?? $next->counter,
                'call_count' => $next->call_count + 1,
                'called_at' => now(),
                'called_by' => $request->user()->id,
            ]);
            return $next;
        });

        if (!$ticket) {
            return response()->json(['message' => "Tidak ada antrian menunggu di {$service->name}."], 404);
        }

        return response()->json($ticket->load('service:id,name,code,color'));
    }

    /**
     * Aksi pada tiket: recall, serve, done, skip, requeue, cancel, transfer.
     */
    public function action(Request $request, QueueTicket $ticket, string $action)
    {
        $this->authorizeOperate($request->user());

        $transitions = [
            'recall' => ['called', 'serving', 'skipped'],
            'serve' => ['called', 'waiting'],
            'done' => ['called', 'serving'],
            'skip' => ['called'],
            'requeue' => ['skipped', 'called'],
            'cancel' => ['waiting', 'called', 'skipped'],
            'transfer' => ['called', 'serving', 'done'],
        ];
        abort_unless(isset($transitions[$action]), 404);
        if (!in_array($ticket->status, $transitions[$action], true)) {
            return response()->json(['message' => "Nomor {$ticket->code} berstatus \"{$ticket->status}\", aksi ini tidak bisa dilakukan."], 422);
        }

        $now = now();
        $result = ['ticket' => null, 'new_ticket' => null];

        switch ($action) {
            case 'recall':
                $counter = $request->validate(['counter' => 'nullable|string|max:40'])['counter'] ?? null;
                $ticket->update([
                    'status' => $ticket->status === 'skipped' ? 'called' : $ticket->status,
                    'call_count' => $ticket->call_count + 1,
                    'called_at' => $now,
                    'counter' => $counter ?: $ticket->counter,
                    'called_by' => $request->user()->id,
                ]);
                break;
            case 'serve':
                $ticket->update(['status' => 'serving', 'served_at' => $now, 'called_at' => $ticket->called_at ?? $now]);
                break;
            case 'done':
                $ticket->update(['status' => 'done', 'done_at' => $now, 'served_at' => $ticket->served_at ?? $now]);
                break;
            case 'skip':
                $ticket->update(['status' => 'skipped']);
                break;
            case 'requeue':
                // Kembali ke antrian, tetap dengan nomor yang sama
                $ticket->update(['status' => 'waiting']);
                break;
            case 'cancel':
                $ticket->update(['status' => 'cancelled', 'done_at' => $now]);
                break;
            case 'transfer':
                $target = $request->validate([
                    'queue_service_id' => ['required', Rule::exists('queue_services', 'id')->where('store_id', $ticket->store_id)->where('is_active', true)],
                ])['queue_service_id'];
                if ((int) $target === (int) $ticket->queue_service_id) {
                    return response()->json(['message' => 'Pilih layanan tujuan yang berbeda.'], 422);
                }
                $result['new_ticket'] = DB::transaction(function () use ($ticket, $target, $now, $request) {
                    if ($ticket->status !== 'done') {
                        $ticket->update(['status' => 'done', 'done_at' => $now, 'served_at' => $ticket->served_at ?? $now]);
                    }
                    return $this->issueTicket($ticket->store_id, (int) $target, [
                        'customer_name' => $ticket->customer_name,
                        'customer_phone' => $ticket->customer_phone,
                        'member_id' => $ticket->member_id,
                        'notes' => $ticket->notes,
                        'transferred_from_id' => $ticket->id,
                        'created_by' => $request->user()->id,
                    ])->load('service:id,name,code,color');
                });
                break;
        }

        $result['ticket'] = $ticket->fresh()->load('service:id,name,code,color');
        return response()->json($result);
    }

    /**
     * Data layar TV: nomor yang sedang dipanggil per layanan + panggilan terbaru
     * (untuk diumumkan dengan suara).
     */
    public function display(Request $request)
    {
        $store = $this->activeStore($request);
        QueueService::ensureDefaultsFor($store);

        $services = QueueService::where('store_id', $store->id)->where('is_active', true)
            ->orderBy('sort_order')->orderBy('id')->get();

        $today = QueueTicket::where('store_id', $store->id)->whereDate('queue_date', today())->get();

        $board = $services->map(function (QueueService $service) use ($today) {
            $rows = $today->where('queue_service_id', $service->id);
            $current = $rows->whereIn('status', ['called', 'serving'])->sortByDesc('called_at')->first();
            $waiting = $rows->where('status', 'waiting')->sortBy('number');
            return [
                'service' => $service->only(['id', 'name', 'code', 'color', 'description']),
                'current' => $current ? $current->only(['id', 'code', 'counter', 'status', 'customer_name']) : null,
                'next' => $waiting->take(4)->pluck('code')->values(),
                'waiting' => $waiting->count(),
                'done' => $rows->where('status', 'done')->count(),
            ];
        })->values();

        $recentCalls = $today->whereNotNull('called_at')
            ->sortByDesc('called_at')
            ->take(6)
            ->map(fn (QueueTicket $t) => [
                'id' => $t->id,
                'code' => $t->code,
                'counter' => $t->counter,
                'service_name' => optional($services->firstWhere('id', $t->queue_service_id))->name,
                'call_count' => $t->call_count,
                'called_at' => $t->called_at?->toIso8601String(),
            ])->values();

        return response()->json([
            'store' => $store->only(['id', 'name', 'business_type']) + ['logo' => $store->image],
            'board' => $board,
            'recent_calls' => $recentCalls,
            'server_time' => now()->toIso8601String(),
        ]);
    }

    // ── Helper ──────────────────────────────────────────────────────────────

    private function issueTicket(int $storeId, int $serviceId, array $data): QueueTicket
    {
        return DB::transaction(function () use ($storeId, $serviceId, $data) {
            // Kunci baris layanan agar dua pengambilan bersamaan tidak dapat nomor sama.
            $service = QueueService::withoutGlobalScope('store')->whereKey($serviceId)->lockForUpdate()->firstOrFail();
            $date = today()->toDateString();
            $number = (int) QueueTicket::withoutGlobalScope('store')
                ->where('queue_service_id', $serviceId)->whereDate('queue_date', $date)->max('number') + 1;

            return QueueTicket::create([
                'store_id' => $storeId,
                'queue_service_id' => $serviceId,
                'queue_date' => $date,
                'number' => $number,
                'code' => QueueTicket::formatCode($service->code, $number),
                'customer_name' => $data['customer_name'] ?? null,
                'customer_phone' => $data['customer_phone'] ?? null,
                'member_id' => $data['member_id'] ?? null,
                'notes' => $data['notes'] ?? null,
                'transferred_from_id' => $data['transferred_from_id'] ?? null,
                'created_by' => $data['created_by'] ?? null,
                'status' => 'waiting',
            ]);
        });
    }

    private function validateService(Request $request, int $storeId, ?int $ignoreId = null, bool $partial = false): array
    {
        $req = $partial ? 'sometimes' : 'required';
        $data = $request->validate([
            'name' => [$req, 'string', 'max:60'],
            'code' => [$req, 'string', 'max:3', 'regex:/^[A-Za-z]{1,3}$/',
                Rule::unique('queue_services', 'code')->where('store_id', $storeId)->ignore($ignoreId)],
            'description' => 'nullable|string|max:255',
            'color' => ['nullable', Rule::in(self::COLORS)],
            'is_active' => 'nullable|boolean',
            'sort_order' => 'nullable|integer|min:0',
        ], ['code.regex' => 'Kode hanya boleh huruf (1–3 huruf), mis. A atau PU.']);
        if (isset($data['code'])) {
            $data['code'] = strtoupper($data['code']);
        }
        return $data;
    }

    private function activeStore(Request $request): Store
    {
        $user = $request->user();
        abort_if($user->isAllStoresMode(), 422, 'Pilih salah satu outlet untuk membuka antrian.');
        abort_unless($user->store_id, 422, 'Akun ini belum terhubung ke outlet.');
        return Store::findOrFail($user->store_id);
    }

    private function authorizeOperate(User $user): void
    {
        abort_unless($user->isOwner() || $user->isAdmin() || $user->hasPermission('manage_orders'), 403, 'Tidak punya akses mengelola antrian.');
    }

    private function authorizeSettings(User $user): void
    {
        abort_unless($user->isOwner() || $user->isAdmin() || $user->hasPermission('manage_store'), 403, 'Hanya owner / pengelola toko yang dapat mengatur layanan antrian.');
    }

    private function averageMinutes($rows, string $from, string $to): ?float
    {
        $durations = $rows->filter(fn ($t) => $t->{$from} && $t->{$to})
            ->map(fn ($t) => abs($t->{$from}->diffInSeconds($t->{$to})) / 60);
        return $durations->isEmpty() ? null : round($durations->avg(), 1);
    }
}
