import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Loader2, LockOpen, Receipt, ShoppingCart, Wallet } from 'lucide-react';
import api from '@/lib/api';
import { MainLayout } from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { formatCurrency } from '@/utils/calculations';
import { useVisibleMenuItems } from '@/components/layout/navConfig';
import { type CashierShiftRow, type ShiftStatus, fmtDateTime, fmtTime, num, useShift } from '@/lib/shift';

const todayStr = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};

function Greeting({ subtitle }: { subtitle: string }) {
  const { user } = useAuth();
  const h = new Date().getHours();
  const salam = h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 18 ? 'Selamat sore' : 'Selamat malam';
  return (
    <div>
      <h1 className="text-3xl font-display font-bold">{salam}, {user?.name?.split(' ')[0]}</h1>
      <p className="text-muted-foreground mt-1">
        {user?.store_role?.name || (user?.role === 'owner' ? 'Owner' : 'Karyawan')} · {subtitle}
      </p>
    </div>
  );
}

/** Pintasan menu sesuai akses user (diambil dari menu sidebar). */
function QuickLinks({ exclude = [] as string[] }) {
  const items = useVisibleMenuItems().filter((m) => m.path !== '/' && !exclude.includes(m.path));
  if (!items.length) return null;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {items.slice(0, 12).map((m) => (
        <Link key={m.path} to={m.path} className="flex items-center gap-3 rounded-xl border bg-card p-4 hover:border-primary/50 hover:bg-primary/5 transition-colors">
          <m.icon className="w-5 h-5 text-primary shrink-0" />
          <span className="text-sm font-medium">{m.label}</span>
        </Link>
      ))}
    </div>
  );
}

/** Kartu status shift (dipakai kasir & owner). */
export function ShiftStatusCard({ status, loading, ownerView = false }: { status?: ShiftStatus; loading?: boolean; ownerView?: boolean }) {
  if (loading || !status) {
    return <div className="rounded-xl border bg-card p-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }
  const mine = status.shift;
  const other = status.store_open_shift;
  const live = status.live_data;
  const shown = mine
    ? { label: mine.shift_label, who: mine.user?.name, since: mine.opened_at, opening: num(mine.opening_cash), expected: live?.expected_cash, cash: live?.cash_sales, qris: live?.qris_sales, card: live?.card_sales, trx: live?.total_transactions, changeover: status.changeover }
    : other
      ? { label: other.shift_label, who: other.user?.name, since: other.opened_at, opening: other.opening_cash, expected: other.expected_cash, cash: other.cash_sales, qris: other.qris_sales, card: other.card_sales, trx: other.total_transactions, changeover: other.changeover }
      : null;

  if (!shown) {
    return (
      <div className="rounded-xl border border-warning/40 bg-warning/5 p-5 flex flex-wrap items-center gap-4">
        <LockOpen className="w-8 h-8 text-warning" />
        <div className="flex-1 min-w-[200px]">
          <p className="font-semibold">Belum ada shift kasir yang dibuka</p>
          <p className="text-sm text-muted-foreground">
            {ownerView ? 'Kasir belum membuka shift hari ini.' : 'Buka shift di halaman Kasir sebelum melayani — hitung dulu modal di laci.'}
            {status.current_slot && ` Sekarang jadwal ${status.current_slot.name} (mulai ${status.current_slot.start}).`}
          </p>
        </div>
        {!ownerView && <Button asChild><Link to="/pos">Buka Shift <ArrowRight className="w-4 h-4 ml-1" /></Link></Button>}
      </div>
    );
  }

  const due = shown.changeover?.due;
  return (
    <div className={`rounded-xl border p-5 space-y-3 ${due ? 'border-warning bg-warning/5' : 'bg-card'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 font-semibold"><Wallet className="w-5 h-5 text-primary" />{shown.label || 'Shift'} sedang berjalan</p>
          <p className="text-sm text-muted-foreground">{shown.who} · dibuka {fmtDateTime(shown.since)} · modal {formatCurrency(num(shown.opening))}</p>
        </div>
        {!ownerView && <Button asChild variant="outline" size="sm"><Link to="/pos">Ke Kasir</Link></Button>}
      </div>
      {due && (
        <p className="flex items-start gap-2 text-sm text-warning">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          {shown.changeover!.message} {ownerView ? 'Kasir belum melakukan serah terima.' : 'Lakukan serah terima di halaman Kasir setelah antrean sepi.'}
        </p>
      )}
      {shown.expected !== undefined && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div className="col-span-2 rounded-lg bg-primary/10 p-3">
            <p className="text-xs text-muted-foreground">Uang seharusnya di laci</p>
            <p className="text-2xl font-bold font-display text-primary tabular-nums">{formatCurrency(num(shown.expected))}</p>
          </div>
          <Mini label="Tunai" value={formatCurrency(num(shown.cash))} />
          <Mini label="QRIS / Transfer" value={formatCurrency(num(shown.qris))} />
          <Mini label="Nota dibuat" value={String(shown.trx ?? 0)} />
        </div>
      )}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/** Rekap shift hari ini (owner): siapa jaga, selisih kas. */
export function TodayShiftsCard() {
  const { data = [], isLoading } = useQuery<CashierShiftRow[]>({
    queryKey: ['cashier-shifts', 'today'],
    queryFn: async () => (await api.get('/cashier-shifts', { params: { start_date: todayStr() } })).data,
    refetchInterval: 60_000,
  });
  if (isLoading) return null;
  return (
    <div className="rounded-xl border bg-card p-5 space-y-3">
      <div className="flex items-center justify-between">
        <p className="font-semibold flex items-center gap-2"><Clock className="w-5 h-5 text-primary" />Shift hari ini</p>
        <Link to="/pos?shift=riwayat" className="text-sm text-primary hover:underline">Riwayat shift</Link>
      </div>
      {data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada shift hari ini.</p>
      ) : (
        <div className="divide-y text-sm">
          {data.map((s) => {
            const d = num(s.discrepancy);
            return (
              <div key={s.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium flex-1 min-w-[140px]">{s.shift_label || 'Shift'} · {s.user?.name}</span>
                <span className="text-xs text-muted-foreground">{fmtTime(s.opened_at)}–{s.closed_at ? fmtTime(s.closed_at) : 'sekarang'}</span>
                {s.status === 'closed' ? (
                  <span className={`px-2 py-0.5 rounded text-xs font-semibold ${Math.abs(d) < 1 ? 'bg-success/15 text-success' : d < 0 ? 'bg-destructive/15 text-destructive' : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'}`}>
                    {Math.abs(d) < 1 ? 'Kas sesuai' : `${d < 0 ? 'Kurang' : 'Lebih'} ${formatCurrency(Math.abs(d))}`}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-warning/15 text-warning">Berjalan</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Dashboard kasir: fokus ke shift & laci sendiri, nota hari ini, dan tagihan
 * yang belum dibayar. Tidak menampilkan omzet/laba toko.
 */
export function CashierDashboard() {
  const { data: status, isLoading } = useShift();
  const { data: orders = [] } = useQuery<any[]>({
    queryKey: ['cashier-dashboard-orders', todayStr()],
    queryFn: async () => (await api.get('/orders', { params: { start_date: todayStr(), end_date: todayStr() } })).data,
    refetchInterval: 60_000,
  });
  const active = orders.filter((o) => o.status !== 'cancelled');
  const pending = active.filter((o) => o.payment_status === 'pending');

  return (
    <MainLayout>
      <div className="p-4 md:p-8 max-w-5xl mx-auto space-y-6">
        <Greeting subtitle="ringkasan shift & transaksi Anda" />
        <ShiftStatusCard status={status} loading={isLoading} />

        <div className="grid sm:grid-cols-3 gap-3">
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">Nota saya hari ini</p>
            <p className="text-2xl font-bold font-display">{active.length}</p>
          </div>
          <Link to="/pos" className="rounded-xl border bg-card p-4 hover:border-warning/60">
            <p className="text-xs text-muted-foreground">Belum dibayar (Bayar Nanti)</p>
            <p className={`text-2xl font-bold font-display ${pending.length ? 'text-warning' : ''}`}>{pending.length}</p>
            {pending.length > 0 && <p className="text-xs text-muted-foreground">{formatCurrency(pending.reduce((s, o) => s + num(o.total), 0))} — tagih sebelum serah terima</p>}
          </Link>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">Belanja dari laci</p>
            <p className="text-2xl font-bold font-display">{formatCurrency(num(status?.live_data?.shopping_expenses))}</p>
          </div>
        </div>

        <div className="rounded-xl border bg-card p-5 space-y-2">
          <p className="font-semibold flex items-center gap-2"><CheckCircle2 className="w-5 h-5 text-success" />Sebelum serah terima / tutup shift</p>
          <ol className="text-sm text-muted-foreground list-decimal pl-5 space-y-0.5">
            <li>Selesaikan pesanan yang sedang dilayani & tagih yang masih "Bayar Nanti".</li>
            <li>Belanja yang dibayar pakai uang laci dicatat di Kasir → Shift → <b>Belanja dari Laci</b>.</li>
            <li>Hitung uang di laci per pecahan, catat uang yang disetor ke owner.</li>
            <li>Kalau ada selisih, tulis penjelasannya di catatan tutup shift.</li>
          </ol>
        </div>

        <div className="flex items-center gap-2">
          <ShoppingCart className="w-5 h-5 text-primary" /><p className="font-semibold">Menu cepat</p>
        </div>
        <QuickLinks />
      </div>
    </MainLayout>
  );
}

/** Dashboard karyawan non-kasir (dapur, pelayan, gudang, dll.). */
export function StaffDashboard() {
  return (
    <MainLayout>
      <div className="p-4 md:p-8 max-w-5xl mx-auto space-y-6">
        <Greeting subtitle="menu yang bisa Anda akses" />
        <QuickLinks />
        <div className="rounded-xl border bg-secondary/30 p-4 text-sm text-muted-foreground flex items-start gap-2">
          <Receipt className="w-4 h-4 mt-0.5" />
          Butuh akses lain (mis. laporan atau kasir)? Lihat <Link to="/my-access" className="text-primary hover:underline">Akses Saya</Link> lalu minta owner menambahkannya di Role & Akses.
        </div>
      </div>
    </MainLayout>
  );
}
