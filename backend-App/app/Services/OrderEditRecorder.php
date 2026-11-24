<?php

namespace App\Services;

use App\Models\Order;
use App\Models\OrderEdit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/**
 * Mencatat edit bon: ambil snapshot sebelum diubah, lalu bandingkan dengan
 * kondisi sesudahnya dan simpan rinciannya ke order_edits.
 *
 *   $before = OrderEditRecorder::snapshot($order);
 *   ... ubah pesanan ...
 *   OrderEditRecorder::record($request, $order->fresh(), $before, 'kasir_bayar', $reason);
 */
class OrderEditRecorder
{
    private const ORDER_TYPES = ['dine_in' => 'Dine In', 'takeaway' => 'Takeaway', 'delivery' => 'Delivery'];
    private const PAYMENT = ['cash' => 'Tunai', 'card' => 'Kartu', 'qris' => 'QRIS'];

    public static function snapshot(Order $order): array
    {
        $order->loadMissing(['items.menuItem:id,name', 'table:id,table_number']);

        $items = [];
        foreach ($order->items as $item) {
            $key = implode('|', [$item->menu_item_id, trim((string) $item->note), $item->is_takeaway ? 1 : 0]);
            if (!isset($items[$key])) {
                $items[$key] = [
                    'menu_item_id' => (int) $item->menu_item_id,
                    'name' => $item->menuItem->name ?? 'Menu #' . $item->menu_item_id,
                    'note' => trim((string) $item->note),
                    'is_takeaway' => (bool) $item->is_takeaway,
                    'quantity' => 0,
                    'price' => (float) $item->price,
                ];
            }
            $items[$key]['quantity'] += (int) $item->quantity;
        }

        return [
            'items' => $items,
            'fields' => [
                'customer_name' => $order->customer_name,
                'order_type' => $order->order_type,
                'table' => $order->table->table_number ?? null,
                'payment_method' => $order->payment_method,
            ],
            'total' => (float) $order->total,
            'payment_status' => $order->payment_status,
        ];
    }

    /**
     * Simpan riwayat bila memang ada perubahan. Tidak pernah menggagalkan request.
     */
    public static function record(Request $request, Order $order, array $before, string $source, ?string $reason = null): ?OrderEdit
    {
        try {
            $order->unsetRelation('items');
            $order->unsetRelation('table');
            $after = self::snapshot($order);
            $changes = array_merge(self::diffItems($before['items'], $after['items']), self::diffFields($before['fields'], $after['fields']));

            if ($before['total'] !== $after['total'] && !self::hasItemChange($changes)) {
                $changes[] = ['type' => 'field', 'label' => 'Total', 'before' => $before['total'], 'after' => $after['total']];
            }
            if (empty($changes)) {
                return null;
            }

            $user = $request->user();
            $edit = OrderEdit::create([
                'order_id' => $order->id,
                'store_id' => $order->store_id,
                'user_id' => $user?->id,
                'user_name' => $user?->name,
                'source' => $source,
                'reason' => $reason ? mb_substr(trim($reason), 0, 255) : null,
                'changes' => $changes,
                'total_before' => $before['total'],
                'total_after' => $after['total'],
                'payment_status_before' => $before['payment_status'],
            ]);

            Order::withoutGlobalScope('store')->whereKey($order->id)->update([
                'edit_count' => (int) $order->edit_count + 1,
                'last_edited_at' => now(),
            ]);

            AuditLogger::log(
                $request,
                'order.edit',
                "Edit bon #{$order->daily_number} ({$order->customer_name}): " . self::summary($changes)
                    . ($before['total'] !== $after['total']
                        ? ' · total Rp ' . number_format($before['total'], 0, ',', '.') . ' → Rp ' . number_format($after['total'], 0, ',', '.')
                        : ''),
                'Order',
                $order->id,
                ['total' => $before['total']],
                ['total' => $after['total'], 'changes' => $changes],
                $order->store_id,
            );

            return $edit;
        } catch (\Throwable $e) {
            Log::warning('OrderEditRecorder gagal: ' . $e->getMessage());
            return null;
        }
    }

    private static function diffItems(array $old, array $new): array
    {
        $changes = [];
        $removed = [];
        $added = [];

        foreach ($old as $key => $o) {
            if (!isset($new[$key])) {
                $removed[$key] = $o;
                continue;
            }
            $n = $new[$key];
            if ($o['quantity'] !== $n['quantity']) {
                $changes[] = ['type' => 'quantity', 'label' => self::itemLabel($o), 'before' => $o['quantity'], 'after' => $n['quantity']];
            }
            if (abs($o['price'] - $n['price']) > 0.009) {
                $changes[] = ['type' => 'price', 'label' => self::itemLabel($o), 'before' => $o['price'], 'after' => $n['price']];
            }
        }
        foreach ($new as $key => $n) {
            if (!isset($old[$key])) {
                $added[$key] = $n;
            }
        }

        // Menu yang sama tapi catatan / bungkus berubah -> satu baris "catatan"
        foreach ($removed as $rk => $r) {
            foreach ($added as $ak => $a) {
                if ($r['menu_item_id'] === $a['menu_item_id'] && $r['quantity'] === $a['quantity']) {
                    $changes[] = [
                        'type' => 'note',
                        'label' => $r['name'],
                        'before' => self::noteText($r),
                        'after' => self::noteText($a),
                    ];
                    if (abs($r['price'] - $a['price']) > 0.009) {
                        $changes[] = ['type' => 'price', 'label' => $r['name'], 'before' => $r['price'], 'after' => $a['price']];
                    }
                    unset($removed[$rk], $added[$ak]);
                    break;
                }
            }
        }

        foreach ($removed as $r) {
            $changes[] = ['type' => 'removed', 'label' => self::itemLabel($r), 'before' => $r['quantity'], 'after' => 0, 'price' => $r['price']];
        }
        foreach ($added as $a) {
            $changes[] = ['type' => 'added', 'label' => self::itemLabel($a), 'before' => 0, 'after' => $a['quantity'], 'price' => $a['price']];
        }

        return $changes;
    }

    private static function diffFields(array $old, array $new): array
    {
        $labels = ['customer_name' => 'Nama pelanggan', 'order_type' => 'Tipe pesanan', 'table' => 'Meja', 'payment_method' => 'Metode bayar'];
        $changes = [];
        foreach ($labels as $key => $label) {
            $o = $old[$key] ?? null;
            $n = $new[$key] ?? null;
            if ((string) $o === (string) $n) {
                continue;
            }
            $map = $key === 'order_type' ? self::ORDER_TYPES : ($key === 'payment_method' ? self::PAYMENT : []);
            $changes[] = [
                'type' => 'field',
                'label' => $label,
                'before' => $o === null || $o === '' ? '-' : ($map[$o] ?? $o),
                'after' => $n === null || $n === '' ? '-' : ($map[$n] ?? $n),
            ];
        }
        return $changes;
    }

    private static function hasItemChange(array $changes): bool
    {
        foreach ($changes as $c) {
            if ($c['type'] !== 'field') {
                return true;
            }
        }
        return false;
    }

    private static function itemLabel(array $item): string
    {
        $extra = self::noteText($item);
        return $item['name'] . ($extra !== '-' ? " ({$extra})" : '');
    }

    private static function noteText(array $item): string
    {
        $parts = array_filter([$item['note'] ?? '', !empty($item['is_takeaway']) ? 'bungkus' : '']);
        return $parts ? implode(', ', $parts) : '-';
    }

    private static function summary(array $changes): string
    {
        $words = [];
        foreach (array_slice($changes, 0, 4) as $c) {
            $words[] = match ($c['type']) {
                'added' => "+{$c['after']} {$c['label']}",
                'removed' => "hapus {$c['label']}",
                'quantity' => "{$c['label']} {$c['before']}→{$c['after']}",
                'price' => "harga {$c['label']} diubah",
                'note' => "catatan {$c['label']}",
                default => "{$c['label']}: {$c['before']}→{$c['after']}",
            };
        }
        $more = count($changes) - 4;
        return implode(', ', $words) . ($more > 0 ? " (+{$more} lainnya)" : '');
    }
}
