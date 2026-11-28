import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, BellOff, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/utils/calculations';
import { type ShiftStatus, fmtTime, num } from '@/lib/shift';

const SNOOZE_MIN = 15;
const snoozeKey = (id: number) => `shiftSnooze:${id}`;
const readSnooze = (id: number) => {
  try { return Number(localStorage.getItem(snoozeKey(id)) || 0); } catch { return 0; }
};

/** Tombol status shift di header Kasir. */
export function ShiftChip({ status, onClick }: { status: ShiftStatus; onClick: () => void }) {
  const s = status.shift;
  if (!s) return null;
  const due = status.changeover?.due;
  return (
    <button onClick={onClick}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-sm transition-colors ${due ? 'border-warning bg-warning/15 text-warning animate-pulse' : 'border-border hover:bg-secondary'}`}
      title="Shift kasir: ringkasan laci, belanja dari laci, serah terima">
      <Wallet className="w-4 h-4" />
      <span className="font-medium">{s.shift_label || 'Shift'}</span>
      <span className="hidden sm:inline text-xs text-muted-foreground">sejak {fmtTime(s.opened_at)}</span>
      {status.live_data && <span className="hidden md:inline text-xs font-semibold tabular-nums">· laci {formatCurrency(num(status.live_data.expected_cash))}</span>}
    </button>
  );
}

/**
 * Peringatan ganti shift. Muncul saat jam shift berikutnya tiba (mis. 16:00)
 * atau shift kemarin belum ditutup. Kasir tetap bisa melayani — banner bisa
 * ditunda 15 menit bila masih ramai.
 */
export function ShiftChangeoverBanner({ status, activeOrders, onHandover }: { status: ShiftStatus; activeOrders: number; onHandover: () => void }) {
  const c = status.changeover;
  const id = status.shift?.id ?? 0;
  const [now, setNow] = useState(Date.now());
  const toasted = useRef<number | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const due = !!c?.due;
  useEffect(() => {
    if (due && toasted.current !== id && readSnooze(id) < Date.now()) {
      toasted.current = id;
      toast.warning(`${c!.message} Lakukan serah terima shift setelah pesanan yang sedang dilayani selesai.`, { duration: 10000 });
    }
  }, [due, id]);

  if (!c || !due || readSnooze(id) > now) return null;
  const stale = c.reason === 'stale';

  return (
    <div className={`flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm ${stale ? 'bg-destructive text-destructive-foreground' : 'bg-amber-500 text-white'}`}>
      <AlertTriangle className="w-5 h-5 shrink-0" />
      <div className="flex-1 min-w-[220px]">
        <b>{stale ? 'Shift kemarin belum ditutup.' : `Sudah waktunya ganti ke ${c.next_label}.`}</b>{' '}
        {stale
          ? c.message
          : activeOrders > 0
            ? `Masih ada ${activeOrders} pesanan berjalan — kasir tetap bisa melayani. Setelah antrean sepi, lakukan serah terima shift.`
            : 'Antrean sudah sepi — lakukan serah terima sekarang supaya uang laci tiap shift tercatat terpisah.'}
      </div>
      <Button size="sm" variant="secondary" className="h-8" onClick={onHandover}>
        <ArrowRightLeft className="w-4 h-4 mr-1" />Serah Terima Sekarang
      </Button>
      {!stale && (
        <Button size="sm" variant="ghost" className="h-8 text-white hover:bg-white/20 hover:text-white"
          onClick={() => { try { localStorage.setItem(snoozeKey(id), String(Date.now() + SNOOZE_MIN * 60_000)); } catch { /* ignore */ } setNow(Date.now()); }}>
          <BellOff className="w-4 h-4 mr-1" />Ingatkan {SNOOZE_MIN} menit lagi
        </Button>
      )}
    </div>
  );
}
