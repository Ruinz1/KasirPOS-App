import { formatCurrency } from '@/utils/calculations';
import { type OrderParkingTicket, summarizeVehicles, VEHICLE_LABEL } from '@/lib/parking';

const METHOD: Record<string, string> = { cash: 'Cash', card: 'Kartu', qris: 'Transfer' };

/** Baris parkir di struk: "Parkir Motor x2  Rp4.000", ojol tampil gratis. */
export function ReceiptParking({ order }: { order: { parking_fee?: number; parking_tickets?: OrderParkingTicket[] } }) {
  const tickets = order.parking_tickets ?? [];
  if (!tickets.length && !Number(order.parking_fee)) return null;
  return (
    <>
      {summarizeVehicles(tickets).map((r) => (
        <div key={r.kind} className="flex justify-between">
          <span>Parkir {VEHICLE_LABEL[r.kind]} x{r.count}</span>
          <span>{r.fee ? formatCurrency(r.fee) : 'Gratis'}</span>
        </div>
      ))}
      <div className="border-t border-dashed border-black/30 my-0.5" />
    </>
  );
}

/** Label promo di bawah nama item struk, mis. "Promo Pembukaan (normal Rp20.000)". */
export function ReceiptItemPromo({ item }: { item: { promo_name?: string | null; original_price?: number | string | null; price?: number | string } }) {
  if (!item.promo_name) return null;
  const original = Number(item.original_price ?? 0);
  return (
    <div className="text-[9px] font-semibold">
      * {item.promo_name}
      {original > Number(item.price ?? 0) && <span className="font-normal"> (normal {formatCurrency(original)})</span>}
    </div>
  );
}

/** Baris total hemat promo di struk. */
export function ReceiptPromoSavings({ order }: { order: { promo_discount?: number | string | null } }) {
  const discount = Number(order.promo_discount ?? 0);
  if (discount <= 0) return null;
  return (
    <div className="flex justify-between font-semibold">
      <span>Hemat Promo</span>
      <span>-{formatCurrency(discount)}</span>
    </div>
  );
}

/** Rincian bayar per orang di struk. */
export function ReceiptPayers({
  order,
}: {
  order: { payments?: { id: number; payer_label: string; method: string; amount: number; change_amount: number; items: { name: string; quantity: number }[] }[] };
}) {
  const payments = order.payments ?? [];
  return (
    <>
      <div className="text-center font-bold mt-1 mb-0.5 pt-0.5 border-t border-dashed border-black/30">
        BAYAR PER ORANG
      </div>
      {payments.map((p) => (
        <div key={p.id} className="mb-0.5">
          <div className="flex justify-between font-semibold">
            <span>{p.payer_label} ({METHOD[p.method] ?? p.method})</span>
            <span>{formatCurrency(p.amount)}</span>
          </div>
          <div className="text-[9px] leading-tight">
            {p.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
            {Number(p.change_amount) > 0 && ` · kembali ${formatCurrency(p.change_amount)}`}
          </div>
        </div>
      ))}
    </>
  );
}
