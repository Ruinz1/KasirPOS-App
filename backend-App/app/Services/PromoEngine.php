<?php

namespace App\Services;

use App\Models\MenuItem;
use App\Models\Promo;
use Carbon\CarbonInterface;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Hitung promo untuk satu pesanan — satu-satunya sumber kebenaran, dipakai oleh
 * preview keranjang kasir dan saat pesanan disimpan, supaya angka di kasir sama
 * dengan angka di nota.
 *
 * Aturan:
 *  1. Harga khusus (special_price) dihitung dulu. Porsi diberi harga promo
 *     selama kuota harian outlet masih ada; sisanya harga normal. Kalau satu
 *     menu ikut beberapa promo harga khusus, dipilih harga termurah.
 *  2. Beli X gratis Y (buy_get) dihitung dari porsi yang BELUM dapat promo
 *     (promo tidak digabung). Porsi diurutkan dari termahal, dikelompokkan per
 *     X+Y porsi, dan Y porsi termurah di tiap kelompok jadi gratis.
 *  3. Promo `manual` hanya dihitung bila dipilih kasir; `auto` selalu.
 *  4. Item bonus tukar poin tidak pernah ikut promo.
 *
 * Kuota harian dihitung per outlet per hari (pesanan batal tidak dihitung):
 *  - per porsi : porsi promo yang sudah terjual (harga khusus = porsi berharga
 *                promo, beli-gratis = porsi gratis).
 *  - per nota  : jumlah nota yang sudah memakai promo. Nota yang kebagian kuota
 *                mendapat promo untuk semua porsi menu promonya.
 */
class PromoEngine
{
    /**
     * @param  array<int, array{menu_item_id:int, quantity:int, unit_price:float, additional_price?:float, is_bonus?:bool}>  $lines
     *         unit_price = harga menu setelah diskon menu (tanpa varian).
     * @param  int[]  $manualPromoIds  promo manual yang dipilih kasir
     * @param  bool  $lock  kunci baris promo (dipakai saat menyimpan pesanan,
     *                      supaya dua kasir tidak memakai sisa kuota yang sama)
     * @param  ?int  $excludeOrderId  pesanan yang porsinya tidak dihitung (edit pesanan)
     * @param  ?int  $currentOrderId  pesanan yang sedang dihitung (edit / tambah); untuk
     *                                kuota per nota, nota ini tidak memakan kuota lagi
     * @return array{
     *     lines: array<int, array<int, array{quantity:int, price:float, original_price:float, promo_id:?int, promo_name:?string}>>,
     *     applied: array<int, array{promo_id:int, name:string, type:string, apply_mode:string, units:int, discount:float}>,
     *     discount: float,
     *     messages: array<int, array{promo_id:int, type:string, text:string}>,
     *     quota: array<int, array{promo_id:int, quota:int, used_before:int, remaining:int}>,
     * }
     */
    public function evaluate(
        int $storeId,
        array $lines,
        array $manualPromoIds,
        CarbonInterface $at,
        ?int $excludeOrderId = null,
        bool $lock = false,
        bool $autoOnly = false,
        ?int $currentOrderId = null,
    ): array {
        $manualPromoIds = array_map('intval', $manualPromoIds);

        $query = Promo::query()
            ->runningAt($storeId, $at)
            ->with('menuItems:id');
        if ($lock) {
            $query->lockForUpdate();
        }

        /** @var Collection<int, Promo> $promos */
        $promos = $query->get()->filter(fn (Promo $p) => $p->apply_mode === Promo::MODE_AUTO
            || (!$autoOnly && in_array($p->id, $manualPromoIds, true)))->values();

        $usedToday = $this->usedToday($promos, $storeId, $at, $excludeOrderId, $currentOrderId);
        $remaining = [];
        foreach ($promos as $promo) {
            $left = $promo->daily_quota === null
                ? PHP_INT_MAX
                : max(0, $promo->daily_quota - ($usedToday[$promo->id] ?? 0));
            // Kuota per nota: selama masih ada sisa nota, porsi di nota ini tidak dibatasi.
            $remaining[$promo->id] = $promo->hasOrderQuota() ? ($left > 0 ? PHP_INT_MAX : 0) : $left;
        }

        // Porsi per baris yang belum dapat promo, dan hasil pecahan per baris.
        $free = [];
        $splits = [];
        $original = [];
        foreach ($lines as $i => $line) {
            $qty = max(0, (int) $line['quantity']);
            $original[$i] = (float) $line['unit_price'] + (float) ($line['additional_price'] ?? 0);
            $splits[$i] = [];
            // Item bonus tidak ikut promo sama sekali.
            $free[$i] = empty($line['is_bonus']) ? $qty : 0;
        }

        $applied = [];
        $messages = [];
        $record = function (Promo $promo, int $units, float $discount) use (&$applied) {
            if ($units <= 0) {
                return;
            }
            $applied[$promo->id] ??= [
                'promo_id' => $promo->id,
                'name' => $promo->name,
                'type' => $promo->type,
                'apply_mode' => $promo->apply_mode,
                'units' => 0,
                'discount' => 0.0,
            ];
            $applied[$promo->id]['units'] += $units;
            $applied[$promo->id]['discount'] += $discount;
        };

        // ── 1. Harga khusus ──────────────────────────────────────────────
        $special = $promos->where('type', Promo::TYPE_SPECIAL_PRICE);
        foreach ($lines as $i => $line) {
            if ($free[$i] <= 0) {
                continue;
            }
            $extra = (float) ($line['additional_price'] ?? 0);

            // Promo yang memuat menu ini dan benar-benar lebih murah, termurah dulu.
            $candidates = $special
                ->map(function (Promo $p) use ($line) {
                    $item = $p->menuItems->firstWhere('id', (int) $line['menu_item_id']);
                    return $item && $item->pivot->promo_price !== null
                        ? ['promo' => $p, 'price' => (float) $item->pivot->promo_price]
                        : null;
                })
                ->filter(fn ($c) => $c && $c['price'] < (float) $line['unit_price'])
                ->sortBy('price');

            foreach ($candidates as $c) {
                /** @var Promo $promo */
                $promo = $c['promo'];
                $units = min($free[$i], $remaining[$promo->id]);
                if ($units <= 0) {
                    continue;
                }
                $price = $c['price'] + $extra;
                $splits[$i][] = $this->split($units, $price, $original[$i], $promo);
                $free[$i] -= $units;
                $remaining[$promo->id] -= $units;
                $record($promo, $units, ($original[$i] - $price) * $units);
                if ($free[$i] <= 0) {
                    break;
                }
            }
        }

        // ── 2. Beli X gratis Y ───────────────────────────────────────────
        foreach ($promos->where('type', Promo::TYPE_BUY_GET) as $promo) {
            $buy = max(1, (int) $promo->buy_qty);
            $get = max(1, (int) $promo->free_qty);
            $setSize = $buy + $get;
            $menuIds = $promo->menuItems->pluck('id')->map(fn ($id) => (int) $id)->all();

            // Satu entri per porsi yang memenuhi syarat, termahal dulu.
            $units = [];
            foreach ($lines as $i => $line) {
                if ($free[$i] > 0 && in_array((int) $line['menu_item_id'], $menuIds, true)) {
                    for ($n = 0; $n < $free[$i]; $n++) {
                        $units[] = ['line' => $i, 'price' => $original[$i]];
                    }
                }
            }
            usort($units, fn ($a, $b) => $b['price'] <=> $a['price']);

            $count = count($units);
            $sets = intdiv($count, $setSize);
            if ($promo->max_per_order !== null) {
                $sets = min($sets, $promo->max_per_order);
            }
            $sets = min($sets, intdiv($remaining[$promo->id], $get));

            // Petunjuk untuk kasir kalau tinggal kurang sedikit lagi.
            $canAddSet = $promo->max_per_order === null || $sets < $promo->max_per_order;
            $leftover = $count - $sets * $setSize;
            if ($canAddSet && $leftover >= $buy && $remaining[$promo->id] - $sets * $get >= $get) {
                $need = $setSize - $leftover;
                $messages[] = [
                    'promo_id' => $promo->id,
                    'type' => 'hint',
                    'text' => "Tambah {$need} porsi menu promo lagi — {$get} porsi gratis ({$promo->name})",
                ];
            }
            if ($sets === 0) {
                if ($promo->apply_mode === Promo::MODE_MANUAL && $count < $buy) {
                    $messages[] = [
                        'promo_id' => $promo->id,
                        'type' => 'warning',
                        'text' => "{$promo->name}: pesan minimal {$setSize} porsi menu promo ({$buy} bayar + {$get} gratis)",
                    ];
                } elseif ($remaining[$promo->id] < $get && $count >= $setSize) {
                    $messages[] = [
                        'promo_id' => $promo->id,
                        'type' => 'warning',
                        'text' => "{$promo->name}: kuota hari ini sudah habis",
                    ];
                }
                continue;
            }

            // Tiap kelompok X+Y porsi (urut termahal), Y porsi termurahnya gratis.
            $freeByLine = [];
            for ($s = 0; $s < $sets; $s++) {
                $group = array_slice($units, $s * $setSize, $setSize);
                foreach (array_slice($group, $buy) as $unit) {
                    $freeByLine[$unit['line']] = ($freeByLine[$unit['line']] ?? 0) + 1;
                }
            }
            foreach ($freeByLine as $i => $qty) {
                $splits[$i][] = $this->split($qty, 0.0, $original[$i], $promo);
                $free[$i] -= $qty;
                $record($promo, $qty, $original[$i] * $qty);
            }
            $remaining[$promo->id] -= $sets * $get;
        }

        // Promo manual yang dipilih tapi tidak berlaku sama sekali.
        foreach ($promos as $promo) {
            if ($promo->apply_mode === Promo::MODE_MANUAL && !isset($applied[$promo->id])
                && !collect($messages)->contains('promo_id', $promo->id)) {
                $messages[] = [
                    'promo_id' => $promo->id,
                    'type' => 'warning',
                    'text' => $remaining[$promo->id] <= 0
                        ? "{$promo->name}: kuota hari ini sudah habis"
                        : "{$promo->name}: belum ada menu di keranjang yang ikut promo ini",
                ];
            }
        }

        // ── 3. Sisa porsi: harga normal ──────────────────────────────────
        foreach ($lines as $i => $line) {
            $rest = (int) $line['quantity'] - array_sum(array_column($splits[$i], 'quantity'));
            if ($rest > 0) {
                $splits[$i][] = [
                    'quantity' => $rest,
                    'price' => $original[$i],
                    'original_price' => $original[$i],
                    'promo_id' => null,
                    'promo_name' => null,
                ];
            }
        }

        $quota = [];
        foreach ($promos as $promo) {
            if ($promo->daily_quota !== null) {
                $used = $usedToday[$promo->id] ?? 0;
                $quota[$promo->id] = [
                    'promo_id' => $promo->id,
                    'unit' => $promo->quota_unit,
                    'quota' => $promo->daily_quota,
                    'used_before' => $used,
                    'remaining' => $promo->hasOrderQuota()
                        ? max(0, $promo->daily_quota - $used - (isset($applied[$promo->id]) ? 1 : 0))
                        : max(0, $remaining[$promo->id]),
                ];
            }
        }

        return [
            'lines' => $splits,
            'applied' => array_values(array_map(function ($a) {
                $a['discount'] = round($a['discount'], 2);
                return $a;
            }, $applied)),
            'discount' => round(array_sum(array_column($applied, 'discount')), 2),
            'messages' => $messages,
            'quota' => array_values($quota),
        ];
    }

    /**
     * Ubah item payload pesanan (format OrderController) menjadi baris engine.
     * Harga dasar = harga menu setelah diskon menu, sama seperti saat pesanan dibuat.
     *
     * @param  array<int, array<string, mixed>>  $items
     */
    public static function linesFromItems(array $items): array
    {
        $ids = array_unique(array_map(fn ($i) => (int) $i['menu_item_id'], $items));
        $menus = MenuItem::withoutGlobalScope('store')->whereIn('id', $ids)->get()->keyBy('id');

        $lines = [];
        foreach ($items as $i => $item) {
            $menu = $menus->get((int) $item['menu_item_id']);
            $lines[$i] = [
                'menu_item_id' => (int) $item['menu_item_id'],
                'quantity' => (int) $item['quantity'],
                'unit_price' => $menu ? (float) $menu->getDiscountedPrice() : 0.0,
                'additional_price' => (float) ($item['additional_price'] ?? 0),
                'is_bonus' => !empty($item['is_bonus']),
            ];
        }
        return $lines;
    }

    /**
     * Pecah item payload sesuai hasil promo: satu item bisa jadi beberapa baris
     * (mis. 2 porsi harga promo + 1 porsi harga normal). Tiap baris membawa
     * `_promo` berisi harga yang harus dipakai; baris tanpa promo tidak diubah.
     *
     * @param  array<int, array<string, mixed>>  $items
     * @return array<int, array<string, mixed>>
     */
    public static function expandItems(array $items, array $result): array
    {
        $expanded = [];
        foreach ($items as $i => $item) {
            $splits = $result['lines'][$i] ?? [];
            $promoSplits = array_filter($splits, fn ($s) => $s['promo_id'] !== null);
            if (!$promoSplits) {
                $expanded[] = $item;
                continue;
            }
            foreach ($splits as $split) {
                $row = $item;
                $row['quantity'] = $split['quantity'];
                if ($split['promo_id'] !== null) {
                    $row['_promo'] = $split;
                }
                $expanded[] = $row;
            }
        }
        return $expanded;
    }

    /**
     * Kuota yang sudah terpakai hari ini di outlet ini, per promo:
     * kuota per porsi = jumlah porsi promo, kuota per nota = jumlah nota.
     *
     * @return array<int, int>
     */
    public function usedToday(
        Collection $promos,
        int $storeId,
        CarbonInterface $at,
        ?int $excludeOrderId = null,
        ?int $currentOrderId = null,
    ): array {
        $limited = $promos->whereNotNull('daily_quota');
        $orderIds = $limited->filter(fn (Promo $p) => $p->hasOrderQuota())->pluck('id')->all();
        $portionIds = $limited->reject(fn (Promo $p) => $p->hasOrderQuota())->pluck('id')->all();

        $base = fn (array $ids, ?int $exclude) => DB::table('order_items')
            ->join('orders', 'orders.id', '=', 'order_items.order_id')
            ->whereIn('order_items.promo_id', $ids)
            ->where('orders.store_id', $storeId)
            ->whereDate('orders.created_at', $at->toDateString())
            ->where(fn ($q) => $q->whereNull('orders.status')->orWhere('orders.status', '!=', 'cancelled'))
            ->when($exclude, fn ($q) => $q->where('orders.id', '!=', $exclude))
            ->groupBy('order_items.promo_id');

        $used = [];
        if ($portionIds) {
            $used += $base($portionIds, $excludeOrderId)
                ->selectRaw('order_items.promo_id, SUM(order_items.quantity) as used')
                ->pluck('used', 'promo_id')->map(fn ($v) => (int) $v)->all();
        }
        if ($orderIds) {
            // Nota yang sedang diedit / ditambah tidak memakan kuota nota lagi.
            $used += $base($orderIds, $currentOrderId ?? $excludeOrderId)
                ->selectRaw('order_items.promo_id, COUNT(DISTINCT orders.id) as used')
                ->pluck('used', 'promo_id')->map(fn ($v) => (int) $v)->all();
        }
        return $used;
    }

    private function split(int $qty, float $price, float $original, Promo $promo): array
    {
        return [
            'quantity' => $qty,
            'price' => round($price, 2),
            'original_price' => round($original, 2),
            'promo_id' => $promo->id,
            'promo_name' => $promo->name,
        ];
    }
}
