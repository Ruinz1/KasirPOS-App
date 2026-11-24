import { Fragment, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, CreditCard, Loader2, Minus, Plus, QrCode, Trash2, UserPlus, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatCurrency } from '@/utils/calculations';

type Method = 'cash' | 'card' | 'qris';

interface SummaryItem {
  order_item_id: number;
  name: string;
  price: number;
  quantity: number;
  paid_qty: number;
  remaining_qty: number;
  category?: string | null;
  /** Diisi bila menu berasal dari pesanan tambahan yang belum dibayar. */
  batch_number?: number | null;
}

interface SavedPayment {
  id: number;
  payer_label: string;
  method: Method;
  amount: number;
  received: number | null;
  change_amount: number;
  items: { order_item_id: number; name: string; quantity: number; subtotal: number }[];
}

interface Summary {
  order_id: number;
  payment_status: 'paid' | 'pending';
  base_total: number;
  items_sum: number;
  extra_amount: number;
  tax_amount: number;
  delivery_fee: number;
  parking_fee: number;
  paid_amount: number;
  remaining_amount: number;
  items: SummaryItem[];
  payments: SavedPayment[];
}

interface Payer {
  key: number;
  label: string;
  method: Method;
  received: string;
  picks: Record<number, number>;
}

export const METHOD_LABEL: Record<Method, string> = { cash: 'Cash', card: 'Kartu', qris: 'Transfer/QRIS' };
const METHOD_ICON: Record<Method, typeof Banknote> = { cash: Banknote, card: CreditCard, qris: QrCode };
const PAYER_COLORS = ['bg-sky-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500', 'bg-violet-500', 'bg-teal-500', 'bg-orange-500', 'bg-fuchsia-500'];

let payerKey = 0;
const newPayer = (n: number): Payer => ({ key: ++payerKey, label: `Orang ${n}`, method: 'cash', received: '', picks: {} });

/**
 * Bayar per orang (per menu): tiap orang membayar menu yang dimakannya sendiri,
 * masing-masing dengan cash / kartu / transfer. Pajak, ongkir & parkir dibagi
 * proporsional. Boleh bertahap — yang pulang duluan bayar dulu.
 */
export function SplitPerItemDialog({
  orderId,
  orderLabel,
  onOpenChange,
  onPaid,
  sendPointsWa = true,
}: {
  orderId: number | null;
  orderLabel?: string;
  onOpenChange: (open: boolean) => void;
  /** Dipanggil setelah semua menu lunas, dengan data bon terbaru. */
  onPaid: (order: any) => void;
  sendPointsWa?: boolean;
}) {
  const qc = useQueryClient();
  const open = orderId !== null;
  const [payers, setPayers] = useState<Payer[]>([]);
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState(false);

  const { data: summary, isLoading, refetch } = useQuery<Summary>({
    queryKey: ['split-payments', orderId],
    queryFn: async () => (await api.get(`/orders/${orderId}/split-payments`)).data,
    enabled: open,
  });

  // Mulai dengan 2 orang setiap kali dialog dibuka; penomoran lanjut dari yang sudah bayar.
  useEffect(() => {
    if (!open || !summary) return;
    const done = summary.payments.length;
    setPayers([newPayer(done + 1), newPayer(done + 2)]);
    setActive(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, summary?.order_id]);

  const items = summary?.items ?? [];
  const assigned = (id: number, except?: number) =>
    payers.reduce((s, p, i) => (i === except ? s : s + (p.picks[id] ?? 0)), 0);
  const unassigned = (id: number) => (items.find((i) => i.order_item_id === id)?.remaining_qty ?? 0) - assigned(id);

  // Estimasi tagihan tiap orang — rumus sama dengan backend.
  const estimates = useMemo(() => {
    if (!summary) return [] as { subtotal: number; amount: number; isLast: boolean }[];
    const remainingQty: Record<number, number> = Object.fromEntries(items.map((i) => [i.order_item_id, i.remaining_qty]));
    let remainingAmount = summary.remaining_amount;
    return payers.map((p) => {
      let subtotal = 0;
      let has = false;
      for (const it of items) {
        const q = p.picks[it.order_item_id] ?? 0;
        if (q > 0) {
          has = true;
          subtotal += it.price * q;
          remainingQty[it.order_item_id] -= q;
        }
      }
      if (!has) return { subtotal: 0, amount: 0, isLast: false };
      const isLast = Object.values(remainingQty).every((q) => q <= 0);
      const extra = summary.items_sum > 0 ? Math.round((subtotal / summary.items_sum) * summary.extra_amount) : 0;
      const amount = Math.max(0, Math.round(isLast ? remainingAmount : Math.min(subtotal + extra, remainingAmount)));
      remainingAmount -= amount;
      return { subtotal, amount, isLast };
    });
  }, [payers, items, summary]);

  const totalUnassigned = items.reduce((s, i) => s + unassigned(i.order_item_id), 0);
  const ready = payers
    .map((p, i) => ({ p, e: estimates[i] }))
    .filter(({ e }) => e && e.subtotal > 0);
  const cashShort = ready.find(({ p, e }) => p.method === 'cash' && p.received !== '' && parseFloat(p.received) < e.amount);

  const update = (i: number, patch: Partial<Payer>) => setPayers((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const pick = (id: number, delta: number) => {
    const p = payers[active];
    if (!p) return;
    const cur = p.picks[id] ?? 0;
    const next = Math.max(0, Math.min(cur + delta, cur + unassigned(id)));
    update(active, { picks: { ...p.picks, [id]: next } });
  };
  const giveRestToActive = () => {
    const p = payers[active];
    if (!p) return;
    const picks = { ...p.picks };
    for (const it of items) picks[it.order_item_id] = (picks[it.order_item_id] ?? 0) + unassigned(it.order_item_id);
    update(active, { picks });
  };

  const submit = async () => {
    if (ready.length === 0) return;
    setSaving(true);
    try {
      const { data } = await api.post(`/orders/${orderId}/split-payments`, {
        send_points_wa: sendPointsWa,
        payers: ready.map(({ p, e }) => ({
          payer_label: p.label.trim() || 'Orang',
          method: p.method,
          received: p.method === 'cash' ? (p.received === '' ? e.amount : parseFloat(p.received)) : null,
          items: Object.entries(p.picks)
            .filter(([, q]) => q > 0)
            .map(([id, q]) => ({ order_item_id: Number(id), quantity: q })),
        })),
      });
      const changes = (data.created as SavedPayment[]).filter((c) => c.change_amount > 0);
      if (changes.length) {
        toast.info(`Kembalian: ${changes.map((c) => `${c.payer_label} ${formatCurrency(c.change_amount)}`).join(' · ')}`, { duration: 8000 });
      }
      qc.invalidateQueries({ queryKey: ['split-payments', orderId] });
      if (data.completed) {
        toast.success('Semua menu sudah dibayar — bon lunas');
        onPaid(data.order);
      } else {
        toast.success(`${ready.length} orang sudah bayar. Sisa ${formatCurrency(data.summary.remaining_amount)}`);
        const done = data.summary.payments.length;
        setPayers([newPayer(done + 1)]);
        setActive(0);
        refetch();
      }
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menyimpan pembayaran');
    } finally {
      setSaving(false);
    }
  };

  const undo = async (p: SavedPayment) => {
    if (!confirm(`Batalkan pembayaran ${p.payer_label} (${formatCurrency(p.amount)})?`)) return;
    try {
      await api.delete(`/orders/${orderId}/split-payments/${p.id}`);
      toast.success('Pembayaran dibatalkan');
      refetch();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal membatalkan');
    }
  };

  const activePayer = payers[active];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="w-5 h-5 text-primary" />Bayar per Orang{orderLabel ? ` · ${orderLabel}` : ''}
          </DialogTitle>
        </DialogHeader>

        {isLoading || !summary ? (
          <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
        ) : (
          <div className="space-y-4">
            {/* Ringkasan tagihan */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/50 px-3 py-2 text-sm">
              <span>Tagihan <b>{formatCurrency(summary.base_total)}</b></span>
              {summary.paid_amount > 0 && <span className="text-success">Sudah dibayar {formatCurrency(summary.paid_amount)}</span>}
              <span>Sisa <b>{formatCurrency(summary.remaining_amount)}</b></span>
            </div>
            {summary.extra_amount > 0 && (
              <p className="text-xs text-muted-foreground -mt-2">
                {[summary.tax_amount > 0 && 'pajak', summary.delivery_fee > 0 && 'ongkir', summary.parking_fee > 0 && 'parkir'].filter(Boolean).join(', ') || 'Biaya lain'}
                {' '}({formatCurrency(summary.extra_amount)}) dibagi sesuai nilai menu tiap orang.
              </p>
            )}

            {/* Yang sudah bayar */}
            {summary.payments.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground uppercase">Sudah bayar</p>
                {summary.payments.map((p) => {
                  const Icon = METHOD_ICON[p.method];
                  return (
                    <div key={p.id} className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 px-3 py-2 text-sm">
                      <Icon className="w-4 h-4 text-success shrink-0" />
                      <span className="font-medium">{p.payer_label}</span>
                      <span className="text-xs text-muted-foreground truncate flex-1">
                        {p.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                      </span>
                      <span className="font-semibold">{formatCurrency(p.amount)}</span>
                      <span className="text-xs">{METHOD_LABEL[p.method]}</span>
                      {summary.payment_status !== 'paid' && (
                        <button onClick={() => undo(p)} className="p-1 rounded hover:bg-destructive/10 text-destructive" aria-label={`Batalkan pembayaran ${p.payer_label}`}>
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {summary.payment_status === 'paid' ? (
              <p className="text-center text-success font-medium py-4">Bon ini sudah lunas.</p>
            ) : (
              <>
                {/* Pilih orang */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {payers.map((p, i) => (
                    <button key={p.key} onClick={() => setActive(i)}
                      className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${i === active ? 'border-primary bg-primary/10 font-semibold' : 'border-border hover:bg-secondary'}`}>
                      <span className={`w-2.5 h-2.5 rounded-full ${PAYER_COLORS[i % PAYER_COLORS.length]}`} />
                      {p.label}
                      {estimates[i]?.amount > 0 && <span className="text-xs text-muted-foreground">{formatCurrency(estimates[i].amount)}</span>}
                    </button>
                  ))}
                  <Button size="sm" variant="outline" className="rounded-full h-8"
                    onClick={() => { setPayers((ps) => [...ps, newPayer(summary.payments.length + ps.length + 1)]); setActive(payers.length); }}>
                    <UserPlus className="w-4 h-4 mr-1" />Orang
                  </Button>
                </div>

                <div className="grid md:grid-cols-[1fr_280px] gap-4">
                  {/* Menu: ketuk + untuk memasukkan ke orang yang dipilih */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-muted-foreground uppercase">
                        Menu untuk <span className="text-foreground">{activePayer?.label}</span>
                      </p>
                      {totalUnassigned > 0 && (
                        <button onClick={giveRestToActive} className="text-xs text-primary hover:underline">Semua sisa ke {activePayer?.label}</button>
                      )}
                    </div>
                    {items
                      .filter((i) => i.remaining_qty > 0)
                      .sort((a, b) => (a.category || 'Lainnya').localeCompare(b.category || 'Lainnya'))
                      .map((it, idx, arr) => ({ it, header: idx === 0 || (arr[idx - 1].category || 'Lainnya') !== (it.category || 'Lainnya') ? (it.category || 'Lainnya') : null }))
                      .map(({ it, header }) => {
                      const mine = activePayer?.picks[it.order_item_id] ?? 0;
                      const free = unassigned(it.order_item_id);
                      return (
                        <Fragment key={it.order_item_id}>
                        {header && <p className="pt-1 text-[11px] font-semibold text-muted-foreground">{header}</p>}
                        <div
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${mine > 0 ? 'border-primary bg-primary/5' : free === 0 ? 'border-border opacity-50' : 'border-border'}`}>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium truncate">
                              {it.name}
                              {it.batch_number ? (
                                <span className="ml-1.5 align-middle text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">Tambahan #{it.batch_number}</span>
                              ) : null}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {formatCurrency(it.price)} · belum dibagi {free}/{it.remaining_qty}
                            </p>
                            <div className="flex flex-wrap gap-1 mt-0.5">
                              {payers.map((p, i) => (p.picks[it.order_item_id] ?? 0) > 0 && i !== active ? (
                                <span key={p.key} className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                                  <span className={`w-2 h-2 rounded-full ${PAYER_COLORS[i % PAYER_COLORS.length]}`} />{p.label} ×{p.picks[it.order_item_id]}
                                </span>
                              ) : null)}
                            </div>
                          </div>
                          <button onClick={() => pick(it.order_item_id, -1)} disabled={mine === 0}
                            className="h-8 w-8 rounded-md border border-border flex items-center justify-center disabled:opacity-30 hover:bg-secondary" aria-label={`Kurangi ${it.name}`}>
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="w-5 text-center font-bold tabular-nums">{mine}</span>
                          <button onClick={() => pick(it.order_item_id, 1)} disabled={free === 0}
                            className="h-8 w-8 rounded-md border border-border flex items-center justify-center disabled:opacity-30 hover:bg-secondary" aria-label={`Tambah ${it.name}`}>
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                        </Fragment>
                      );
                    })}
                  </div>

                  {/* Pembayaran orang yang dipilih */}
                  {activePayer && (
                    <div className="rounded-xl border border-border p-3 space-y-3 h-fit">
                      <div className="flex items-center gap-2">
                        <Input className="h-8 text-sm font-medium" value={activePayer.label} maxLength={50}
                          onChange={(e) => update(active, { label: e.target.value })} aria-label="Nama pembayar" />
                        {payers.length > 1 && (
                          <button onClick={() => { setPayers((ps) => ps.filter((_, j) => j !== active)); setActive(0); }}
                            className="p-1.5 rounded hover:bg-secondary" aria-label="Hapus orang ini">
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <div className="text-sm space-y-0.5">
                        <div className="flex justify-between"><span className="text-muted-foreground">Menu</span><span>{formatCurrency(estimates[active]?.subtotal ?? 0)}</span></div>
                        <div className="flex justify-between"><span className="text-muted-foreground">Bagian biaya lain</span><span>{formatCurrency(Math.max(0, (estimates[active]?.amount ?? 0) - (estimates[active]?.subtotal ?? 0)))}</span></div>
                        <div className="flex justify-between font-bold text-base border-t border-border pt-1"><span>Bayar</span><span>{formatCurrency(estimates[active]?.amount ?? 0)}</span></div>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['cash', 'card', 'qris'] as Method[]).map((m) => {
                          const Icon = METHOD_ICON[m];
                          return (
                            <button key={m} onClick={() => update(active, { method: m })}
                              className={`rounded-lg border-2 p-2 text-xs font-medium ${activePayer.method === m ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'}`}>
                              <Icon className="w-4 h-4 mx-auto mb-0.5" />{METHOD_LABEL[m]}
                            </button>
                          );
                        })}
                      </div>
                      {activePayer.method === 'cash' && (estimates[active]?.amount ?? 0) > 0 && (
                        <div className="space-y-1.5">
                          <Input type="number" inputMode="numeric" className="h-9" placeholder={`Uang diterima (pas ${formatCurrency(estimates[active].amount)})`}
                            value={activePayer.received} onChange={(e) => update(active, { received: e.target.value })} aria-label="Uang diterima" />
                          <div className="flex flex-wrap gap-1">
                            {[estimates[active].amount, 20000, 50000, 100000].filter((v, i, a) => v >= estimates[active].amount && a.indexOf(v) === i).map((v) => (
                              <button key={v} onClick={() => update(active, { received: String(v) })}
                                className="px-2 py-1 rounded border border-border text-xs hover:bg-secondary">
                                {v === estimates[active].amount ? 'Uang pas' : formatCurrency(v)}
                              </button>
                            ))}
                          </div>
                          {activePayer.received !== '' && parseFloat(activePayer.received) >= estimates[active].amount && (
                            <p className="text-sm">Kembalian <b className="text-success">{formatCurrency(parseFloat(activePayer.received) - estimates[active].amount)}</b></p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Konfirmasi */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <p className="text-sm text-muted-foreground">
                    {totalUnassigned > 0
                      ? `${totalUnassigned} menu belum dibagi — boleh dibayar menyusul.`
                      : 'Semua menu sudah dibagi.'}
                  </p>
                  <Button onClick={submit} disabled={saving || ready.length === 0 || !!cashShort} className="btn-primary">
                    {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    {cashShort
                      ? `Uang ${cashShort.p.label} kurang`
                      : totalUnassigned === 0
                        ? `Bayar & Lunasi (${ready.length} orang)`
                        : `Bayar ${ready.length} orang dulu`}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
