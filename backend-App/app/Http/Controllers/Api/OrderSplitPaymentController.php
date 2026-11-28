<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\SendOrderPointsWhatsAppJob;
use App\Models\Member;
use App\Models\Order;
use App\Models\OrderItemBatch;
use App\Models\OrderPayment;
use App\Models\Table;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Bayar per orang (per menu).
 *
 * Satu meja makan bersama, tiap orang membayar menu yang dimakannya sendiri
 * dengan metode masing-masing (mis. 2 orang cash, 1 orang transfer).
 *
 *  - Pajak, ongkir & parkir dibagi proporsional terhadap nilai menu tiap orang;
 *    orang terakhir yang melunasi menanggung selisih pembulatan.
 *  - Bisa bertahap: yang pulang duluan bayar dulu, sisanya menyusul.
 *    Bon otomatis lunas begitu semua menu sudah dibayar.
 *  - Satu menu dengan jumlah > 1 bisa dibagi (mis. Es Teh x3: 2 ke A, 1 ke B).
 *  - Semua menu yang belum dibayar ikut dibagi — termasuk pesanan tambahan
 *    (snack, minuman, dll. yang ditambah belakangan). Tambahan yang sudah dibayar
 *    sendiri tidak ikut.
 */
class OrderSplitPaymentController extends Controller
{
    public function show(Request $request, Order $order)
    {
        if ($denied = $this->deny($request, $order)) {
            return $denied;
        }

        return response()->json($this->summary($order));
    }

    public function store(Request $request, Order $order)
    {
        if ($denied = $this->deny($request, $order)) {
            return $denied;
        }

        $validated = $request->validate([
            'payers' => 'required|array|min:1|max:30',
            'payers.*.payer_label' => 'required|string|max:50',
            'payers.*.method' => 'required|in:cash,card,qris',
            'payers.*.received' => 'nullable|numeric|min:0',
            'payers.*.items' => 'required|array|min:1',
            'payers.*.items.*.order_item_id' => 'required|integer',
            'payers.*.items.*.quantity' => 'required|integer|min:1',
            'send_points_wa' => 'nullable|boolean',
        ]);

        $shift = \App\Support\ShiftGuard::require($request->user(), $order->store_id);

        DB::beginTransaction();
        try {
            /** @var Order $order */
            $order = Order::whereKey($order->id)->lockForUpdate()->firstOrFail();

            if ($order->status === 'cancelled') {
                throw new \DomainException('Bon ini sudah dibatalkan.');
            }
            if ($order->payment_status === 'paid') {
                throw new \DomainException('Bon ini sudah lunas.');
            }
            if (!$order->payments()->exists() && (float) $order->paid_amount > 0) {
                throw new \DomainException('Bon ini sudah dibayar sebagian dengan cara biasa, jadi tidak bisa dibagi per menu.');
            }

            $summary = $this->summary($order);
            $lines = collect($summary['items'])->keyBy('order_item_id');
            $remainingQty = $lines->map(fn ($l) => $l['remaining_qty'])->all();
            $remainingAmount = $summary['remaining_amount'];
            $created = [];

            foreach ($validated['payers'] as $payer) {
                $items = [];
                $itemsSubtotal = 0.0;
                foreach ($payer['items'] as $pick) {
                    $id = (int) $pick['order_item_id'];
                    $line = $lines->get($id);
                    if (!$line) {
                        throw new \DomainException('Menu yang dipilih bukan bagian dari tagihan ini.');
                    }
                    $qty = (int) $pick['quantity'];
                    if ($qty > ($remainingQty[$id] ?? 0)) {
                        throw new \DomainException("{$line['name']} sisa {$remainingQty[$id]}, tidak bisa dibayar {$qty}.");
                    }
                    $remainingQty[$id] -= $qty;
                    $sub = $line['price'] * $qty;
                    $itemsSubtotal += $sub;
                    $items[] = [
                        'order_item_id' => $id,
                        'name' => $line['name'],
                        'quantity' => $qty,
                        'price' => $line['price'],
                        'subtotal' => $sub,
                    ];
                }

                $isLast = collect($remainingQty)->sum() === 0;
                if ($isLast) {
                    // Orang terakhir melunasi sisa tagihan (termasuk selisih pembulatan).
                    $amount = $remainingAmount;
                } else {
                    $extra = $summary['items_sum'] > 0
                        ? round($itemsSubtotal / $summary['items_sum'] * $summary['extra_amount'])
                        : 0;
                    $amount = min($itemsSubtotal + $extra, $remainingAmount);
                }
                $amount = max(0, round($amount));

                $received = $payer['method'] === 'cash'
                    ? (float) ($payer['received'] ?? $amount)
                    : $amount;
                if ($payer['method'] === 'cash' && $received < $amount) {
                    throw new \DomainException("Uang {$payer['payer_label']} kurang dari tagihannya (Rp " . number_format($amount, 0, ',', '.') . ').');
                }

                $created[] = OrderPayment::create([
                    'order_id' => $order->id,
                    'store_id' => $order->store_id,
                    'payer_label' => trim($payer['payer_label']),
                    'method' => $payer['method'],
                    'amount' => $amount,
                    'received' => $received,
                    'change_amount' => max(0, $received - $amount),
                    'items' => $items,
                    'items_subtotal' => $itemsSubtotal,
                    'extra_amount' => $amount - $itemsSubtotal,
                    'user_id' => $request->user()->id,
                    'cashier_shift_id' => $shift?->id,
                ]);

                $remainingAmount -= $amount;
            }

            // Tambahan yang belum dibayar kini dibayar lewat pembagian per orang
            OrderItemBatch::where('order_id', $order->id)
                ->where('payment_status', 'pending')
                ->update(['paid_via_split' => true]);

            $completed = collect($remainingQty)->sum() === 0;
            if ($completed) {
                $order->paid_shift_id = $shift?->id;
                $this->finalize($order);
            }

            DB::commit();
        } catch (\DomainException $e) {
            DB::rollBack();
            return response()->json(['message' => $e->getMessage()], 422);
        } catch (\Throwable $e) {
            DB::rollBack();
            return response()->json(['message' => 'Gagal menyimpan pembayaran', 'error' => $e->getMessage()], 500);
        }

        if ($completed) {
            $this->afterPaid($order->fresh(), $validated['send_points_wa'] ?? true);
        }

        $order = $order->fresh(['items.menuItem', 'user', 'store', 'member', 'table', 'payments', 'parkingTickets']);

        return response()->json([
            'completed' => $completed,
            'created' => $created,
            'order' => $order,
            'summary' => $this->summary($order),
        ], 201);
    }

    /** Batalkan satu pembayaran per orang (selama bon belum lunas). */
    public function destroy(Request $request, Order $order, OrderPayment $payment)
    {
        if ($denied = $this->deny($request, $order)) {
            return $denied;
        }
        if ($payment->order_id !== $order->id) {
            return response()->json(['message' => 'Pembayaran tidak ditemukan'], 404);
        }
        if ($order->payment_status === 'paid') {
            return response()->json(['message' => 'Bon sudah lunas, pembayaran per orang tidak bisa dihapus.'], 422);
        }

        $payment->delete();

        if (!$order->payments()->exists()) {
            OrderItemBatch::where('order_id', $order->id)
                ->where('payment_status', 'pending')
                ->update(['paid_via_split' => false]);
        }

        return response()->json($this->summary($order->fresh()));
    }

    // ------------------------------------------------------------------

    private function deny(Request $request, Order $order)
    {
        if ($request->user()->isKasir() && $order->user_id !== $request->user()->id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        return null;
    }

    /**
     * Ringkasan tagihan awal: tiap baris menu + sisa yang belum dibayar.
     */
    private function summary(Order $order): array
    {
        $order->loadMissing(['items.menuItem']);
        $payments = $order->payments()->get();

        $paidQty = [];
        foreach ($payments as $p) {
            foreach ($p->items ?? [] as $it) {
                $paidQty[$it['order_item_id']] = ($paidQty[$it['order_item_id']] ?? 0) + (int) $it['quantity'];
            }
        }

        // Tambahan yang sudah dibayar sendiri tidak ikut; tambahan yang belum
        // dibayar (snack, minuman, dll.) ikut dibagi bersama menu awal.
        $batches = OrderItemBatch::where('order_id', $order->id)->get()->keyBy('id');
        $separatelyPaid = $batches->filter(fn ($b) => $b->payment_status === 'paid' && !$b->paid_via_split);

        $baseItems = $order->items
            ->filter(fn ($i) => !$i->batch_id || !$separatelyPaid->has($i->batch_id))
            ->filter(fn ($i) => (float) $i->price > 0);

        $items = $baseItems->map(fn ($i) => [
            'order_item_id' => $i->id,
            'name' => trim(($i->menuItem->name ?? 'Menu') . ($i->note ? " ({$i->note})" : '')),
            'category' => $i->menuItem->category ?? null,
            'batch_number' => $i->batch_id ? optional($batches->get($i->batch_id))->batch_number : null,
            'price' => (float) $i->price,
            'quantity' => (int) $i->quantity,
            'paid_qty' => (int) ($paidQty[$i->id] ?? 0),
            'remaining_qty' => max(0, (int) $i->quantity - (int) ($paidQty[$i->id] ?? 0)),
        ])->values()->all();

        $batchBilled = (float) $separatelyPaid->sum(fn ($b) => (float) ($b->total ?: $b->subtotal));
        $baseTotal = (float) $order->total - $batchBilled;
        $itemsSum = (float) $baseItems->sum(fn ($i) => (float) $i->price * (int) $i->quantity);
        $paid = (float) $payments->sum('amount');

        return [
            'order_id' => $order->id,
            'payment_status' => $order->payment_status,
            'base_total' => $baseTotal,
            'items_sum' => $itemsSum,
            // Pajak + ongkir + parkir yang dibagi proporsional
            'extra_amount' => $baseTotal - $itemsSum,
            'tax_amount' => (float) $order->tax_amount,
            'tax_inclusive' => (bool) $order->tax_inclusive,
            'delivery_fee' => (int) ($order->delivery_fee ?? 0),
            'parking_fee' => (int) ($order->parking_fee ?? 0),
            'paid_amount' => $paid,
            'remaining_amount' => max(0, $baseTotal - $paid),
            'items' => $items,
            'payments' => $payments,
        ];
    }

    /** Semua menu sudah dibayar: tandai lunas & isi ringkasan metode bayar. */
    private function finalize(Order $order): void
    {
        // Ringkasan 2 metode terbesar untuk struk/tampilan lama; angka per metode
        // yang akurat tetap diambil dari order_payments (Order::paymentBreakdown).
        $byMethod = $order->payments()->get()
            ->groupBy('method')
            ->map(fn ($rows) => (float) $rows->sum('amount'))
            ->sortDesc();
        $methods = $byMethod->keys()->values();

        $order->payment_method = $methods[0];
        $order->paid_amount = $byMethod[$methods[0]];
        $order->second_payment_method = $methods[1] ?? null;
        $order->second_paid_amount = isset($methods[1]) ? $byMethod->except($methods[0])->sum() : null;
        // Kembalian dicatat per orang; nilai di bon = uang bersih.
        $order->change_amount = 0;
        $order->payment_status = 'paid';
        $order->save();

        foreach (OrderItemBatch::where('order_id', $order->id)->where('paid_via_split', true)->where('payment_status', 'pending')->get() as $batch) {
            $billed = (float) ($batch->total ?: $batch->subtotal);
            $batch->payment_status = 'paid';
            $batch->payment_method = $methods[0];
            $batch->paid_amount = $billed;
            $batch->change_amount = 0;
            $batch->paid_at = now();
            $batch->save();
        }
    }

    /** Sama seperti pelunasan biasa: kosongkan meja & beri poin member. */
    private function afterPaid(Order $order, bool $sendWa): void
    {
        if ($order->order_type === 'dine_in' && $order->table_id) {
            $table = Table::find($order->table_id);
            if ($table && $table->current_order_id == $order->id) {
                $table->status = 'available';
                $table->current_order_id = null;
                $table->save();
            }
        }

        if ($order->member_id && !$order->points_earned) {
            $member = Member::find($order->member_id);
            if ($member) {
                $pointsEarned = (int) floor($order->total / 10000);
                if ($pointsEarned > 0) {
                    $member->addPoints($pointsEarned, $order->id, 'Belanja Rp ' . number_format($order->total, 0, ',', '.') . " - Order #{$order->daily_number}");
                    $order->points_earned = $pointsEarned;
                    $order->save();
                }
                if ($sendWa && ($pointsEarned > 0 || (int) $order->points_redeemed > 0)) {
                    $order->update(['wa_points_status' => 'queued']);
                    SendOrderPointsWhatsAppJob::dispatch($order->id);
                }
            }
        }
    }
}
