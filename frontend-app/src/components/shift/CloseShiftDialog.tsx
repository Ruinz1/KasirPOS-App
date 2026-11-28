import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatCurrency } from '@/utils/calculations';
import { DENOMINATIONS, type ShiftLiveData, type ShiftSlot, num } from '@/lib/shift';

/**
 * Tutup shift / serah terima:
 *  1. Hitung uang di laci (per pecahan atau langsung total).
 *  2. Lihat selisih terhadap "uang seharusnya".
 *  3. Catat uang yang diambil/disetor ke owner; sisanya untuk shift berikutnya.
 *  4. (Opsional) langsung buka shift berikutnya bila kasir yang sama lanjut.
 */
export function CloseShiftDialog({
  open,
  onOpenChange,
  shiftId,
  title = 'Tutup Shift / Serah Terima',
  nextSlots,
  defaultNext,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  shiftId: number;
  title?: string;
  nextSlots?: ShiftSlot[];
  defaultNext?: string;
  onClosed: (result: { reopened: boolean }) => void;
}) {
  const { data, isLoading } = useQuery<{ live_data: ShiftLiveData | null; shift: any }>({
    queryKey: ['cashier-shift', shiftId, 'detail'],
    queryFn: async () => (await api.get(`/cashier-shifts/${shiftId}`)).data,
    enabled: open,
  });
  const live = data?.live_data;

  const [mode, setMode] = useState<'pecahan' | 'total'>('pecahan');
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [total, setTotal] = useState('');
  const [taken, setTaken] = useState('');
  const [notes, setNotes] = useState('');
  const [continueNext, setContinueNext] = useState(false);
  const [nextLabel, setNextLabel] = useState(defaultNext ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setCounts({}); setTotal(''); setTaken(''); setNotes(''); setContinueNext(false); setNextLabel(defaultNext ?? '');
    }
  }, [open, defaultNext]);

  const counted = useMemo(
    () => (mode === 'pecahan' ? DENOMINATIONS.reduce((s, d) => s + d * (Number(counts[d]) || 0), 0) : Number(total) || 0),
    [mode, counts, total],
  );
  const expected = num(live?.expected_cash);
  const diff = counted - expected;
  const takenNum = Math.min(Number(taken) || 0, counted);
  const leftInDrawer = counted - takenNum;

  const submit = async () => {
    setSaving(true);
    try {
      const { data: res } = await api.put(`/cashier-shifts/${shiftId}/close`, {
        closing_cash: counted,
        cash_taken: takenNum || null,
        notes_close: notes || null,
      });
      const d = Number(res.shift.discrepancy);
      toast.success(Math.abs(d) < 1 ? 'Shift ditutup — kas sesuai 👍' : `Shift ditutup — kas ${d > 0 ? 'lebih' : 'kurang'} ${formatCurrency(Math.abs(d))}`, { duration: 7000 });
      if (continueNext) {
        await api.post('/cashier-shifts/open', { opening_cash: res.next_opening_cash, notes_open: 'Lanjut dari serah terima' });
        toast.success(`${nextLabel || 'Shift berikutnya'} dibuka dengan modal ${formatCurrency(res.next_opening_cash)}`);
      }
      onClosed({ reopened: continueNext });
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menutup shift');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ArrowRightLeft className="w-5 h-5 text-primary" />{title}</DialogTitle>
        </DialogHeader>
        {isLoading || !live ? (
          <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        ) : (
          <div className="space-y-4">
            <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-0.5">
              <li>Hitung semua uang tunai di laci.</li>
              <li>Cek selisih dengan uang yang seharusnya ada.</li>
              <li>Catat uang yang diambil / disetor ke owner — sisanya jadi modal shift berikutnya.</li>
            </ol>

            <div className="rounded-xl bg-secondary/50 p-3 text-sm space-y-0.5">
              <Row label="Modal awal" value={formatCurrency(num(data?.shift?.opening_cash))} />
              <Row label="+ Penjualan tunai" value={formatCurrency(live.cash_sales)} />
              {live.shopping_expenses > 0 && <Row label="− Belanja dari uang kasir" value={formatCurrency(live.shopping_expenses)} />}
              <Row label="Uang seharusnya di laci" value={formatCurrency(expected)} strong />
              <p className="text-[11px] text-muted-foreground pt-1">
                Non-tunai (tidak di laci): QRIS/Transfer {formatCurrency(live.qris_sales)} · Kartu {formatCurrency(live.card_sales)}
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex rounded-lg border overflow-hidden w-fit">
                <button onClick={() => setMode('pecahan')} className={`px-3 h-8 text-sm ${mode === 'pecahan' ? 'bg-primary text-primary-foreground' : ''}`}>Hitung per pecahan</button>
                <button onClick={() => setMode('total')} className={`px-3 h-8 text-sm ${mode === 'total' ? 'bg-primary text-primary-foreground' : ''}`}>Isi total</button>
              </div>
              {mode === 'pecahan' ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {DENOMINATIONS.map((d) => (
                    <label key={d} className="flex items-center gap-2 text-sm">
                      <span className="w-20 text-right tabular-nums">{formatCurrency(d)}</span>
                      <span className="text-muted-foreground">×</span>
                      <Input type="number" min={0} inputMode="numeric" className="h-8 w-20" value={counts[d] ?? ''}
                        onChange={(e) => setCounts({ ...counts, [d]: e.target.value })} aria-label={`Jumlah lembar ${d}`} />
                    </label>
                  ))}
                </div>
              ) : (
                <Input type="number" inputMode="numeric" min={0} className="h-11 text-lg" placeholder="Total uang di laci"
                  value={total} onChange={(e) => setTotal(e.target.value)} />
              )}
              <div className={`flex justify-between rounded-lg px-3 py-2 text-sm font-semibold ${Math.abs(diff) < 1 ? 'bg-success/10 text-success' : diff > 0 ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300' : 'bg-destructive/10 text-destructive'}`}>
                <span>Uang dihitung {formatCurrency(counted)}</span>
                <span>{Math.abs(diff) < 1 ? 'Sesuai' : `${diff > 0 ? 'Lebih' : 'Kurang'} ${formatCurrency(Math.abs(diff))}`}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium">Uang diambil / disetor ke owner</label>
              <Input type="number" inputMode="numeric" min={0} placeholder="0" value={taken} onChange={(e) => setTaken(e.target.value)} />
              <p className="text-xs text-muted-foreground">Ditinggal di laci untuk shift berikutnya: <b>{formatCurrency(leftInDrawer)}</b></p>
            </div>

            <Input placeholder={Math.abs(diff) >= 1 ? 'Catatan selisih (wajib dijelaskan bila ada selisih)' : 'Catatan (opsional)'} value={notes} onChange={(e) => setNotes(e.target.value)} />

            {nextSlots && nextSlots.length > 0 && (
              <label className="flex items-start gap-2 rounded-lg border p-3 text-sm cursor-pointer">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={continueNext} onChange={(e) => setContinueNext(e.target.checked)} />
                <span>
                  <b>Saya lanjut jadi kasir</b> — langsung buka shift berikutnya dengan modal {formatCurrency(leftInDrawer)}.
                  <span className="block text-xs text-muted-foreground">Kalau kasir lain yang lanjut, biarkan tidak dicentang; kasir tsb membuka shift dari akunnya.</span>
                  {continueNext && nextLabel && (
                    <span className="block text-xs mt-1">Yang dibuka berikutnya: <b>{nextLabel}</b> (urutan otomatis).</span>
                  )}
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
              <Button onClick={submit} disabled={saving || (Math.abs(diff) >= 1 && !notes.trim())}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {continueNext ? 'Tutup & Buka Shift Berikutnya' : 'Tutup Shift'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? 'font-bold text-base border-t border-border pt-1 mt-1' : ''}`}>
      <span className={strong ? '' : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
