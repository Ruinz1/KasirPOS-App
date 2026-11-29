import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, CalendarClock, History, Loader2, Plus, ShoppingBag, Trash2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/useAuth';
import { formatCurrency } from '@/utils/calculations';
import { type CashierShiftRow, type ShiftSlot, type ShiftStatus, fmtDateTime, fmtTime, num } from '@/lib/shift';
import { CloseShiftDialog } from '@/components/shift/CloseShiftDialog';

export type ShiftTab = 'ringkasan' | 'belanja' | 'riwayat' | 'jadwal';

/**
 * Panel shift di halaman Kasir: ringkasan uang laci, belanja pakai uang kasir,
 * serah terima, riwayat shift & jadwal (owner).
 */
export function ShiftPanel({
  open,
  onOpenChange,
  status,
  tab: initialTab = 'ringkasan',
  onChanged,
  activeOrders = 0,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  status: ShiftStatus | undefined;
  tab?: ShiftTab;
  onChanged: () => void;
  activeOrders?: number;
}) {
  const { isOwner, hasPermission } = useAuth();
  const canManage = isOwner() || hasPermission('manage_store');
  const [tab, setTab] = useState<ShiftTab>(initialTab);
  const [closing, setClosing] = useState(false);
  useEffect(() => { if (open) setTab(initialTab); }, [open, initialTab]);

  const shift = status?.shift;
  const live = status?.live_data;

  const tabs: { key: ShiftTab; label: string; icon: typeof Wallet; show: boolean }[] = [
    { key: 'ringkasan', label: 'Ringkasan', icon: Wallet, show: !!shift },
    { key: 'belanja', label: 'Belanja dari Laci', icon: ShoppingBag, show: !!shift },
    { key: 'riwayat', label: 'Riwayat', icon: History, show: true },
    { key: 'jadwal', label: 'Jadwal', icon: CalendarClock, show: canManage },
  ];

  const nextSlots = status?.schedule ?? [];
  const idx = nextSlots.findIndex((s) => s.name === shift?.shift_label);
  const defaultNext = status?.changeover?.next_label ?? (idx >= 0 ? nextSlots[idx + 1]?.name ?? `Shift ${idx + 2}` : undefined);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-primary" />
              {shift ? `${shift.shift_label || 'Shift'} · ${shift.user?.name ?? ''}` : 'Shift Kasir'}
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-wrap gap-1 border-b pb-2">
            {tabs.filter((t) => t.show).map((t) => (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm ${tab === t.key ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}>
                <t.icon className="w-4 h-4" />{t.label}
              </button>
            ))}
          </div>

          {tab === 'ringkasan' && shift && live && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">Dibuka {fmtDateTime(shift.opened_at)} · modal awal {formatCurrency(num(shift.opening_cash))}</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Mini label="Tunai masuk" value={formatCurrency(live.cash_sales)} />
                <Mini label="QRIS / Transfer" value={formatCurrency(live.qris_sales)} />
                <Mini label="Kartu" value={formatCurrency(live.card_sales)} />
                <Mini label="Nota dibuat" value={String(live.total_transactions)} />
              </div>
              <div className="rounded-xl border border-primary/40 bg-primary/5 p-4">
                <p className="text-xs text-muted-foreground">Uang tunai yang seharusnya ada di laci sekarang</p>
                <p className="text-3xl font-display font-bold text-primary tabular-nums">{formatCurrency(live.expected_cash)}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  = modal {formatCurrency(num(shift.opening_cash))} + tunai {formatCurrency(live.cash_sales)}
                  {live.shopping_expenses > 0 && <> − belanja dari laci {formatCurrency(live.shopping_expenses)}</>}
                </p>
              </div>
              {live.paylater_sales > 0 && (
                <p className="text-sm text-warning">Belum dibayar (Bayar Nanti) dari shift ini: {formatCurrency(live.paylater_sales)} — kalau dilunasi di shift berikutnya, uangnya masuk ke shift berikutnya.</p>
              )}
              {nextSlots.length > 0 && (
                <p className="text-xs text-muted-foreground">Jadwal: {nextSlots.map((s) => `${s.name} ${s.start}`).join(' · ')}</p>
              )}
              {activeOrders > 0 && (
                <p className="text-xs text-muted-foreground">Masih ada {activeOrders} pesanan belum lunas/berjalan — boleh diselesaikan dulu sebelum serah terima.</p>
              )}
              <Button className="w-full" onClick={() => setClosing(true)}>
                <ArrowRightLeft className="w-4 h-4 mr-2" />Tutup Shift / Serah Terima
              </Button>
            </div>
          )}

          {tab === 'belanja' && shift && (
            <CashExpenses shiftId={shift.id} expenses={status?.expenses ?? []} inDrawer={num(live?.expected_cash)} onChanged={onChanged} />
          )}

          {tab === 'riwayat' && <ShiftHistory canManage={canManage} onChanged={onChanged} />}

          {tab === 'jadwal' && canManage && status && (
            <ShiftSettings schedule={status.schedule} requireShift={status.require_shift} openWindow={status.open_window} notify={status.notify_settings} onSaved={onChanged} />
          )}
        </DialogContent>
      </Dialog>

      {shift && (
        <CloseShiftDialog
          open={closing}
          onOpenChange={setClosing}
          shiftId={shift.id}
          nextSlots={nextSlots}
          defaultNext={defaultNext}
          onClosed={() => { onChanged(); onOpenChange(false); }}
        />
      )}
    </>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-2.5">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/** Belanja yang uangnya diambil dari laci kasir selama shift ini. */
function CashExpenses({ shiftId, expenses, inDrawer, onChanged }: { shiftId: number; expenses: ShiftStatus['expenses']; inDrawer: number; onChanged: () => void }) {
  const [form, setForm] = useState({ item_name: '', quantity: '1', unit: 'pcs', total_price: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const total = expenses.reduce((s, e) => s + num(e.total_price), 0);

  const add = async () => {
    setSaving(true);
    try {
      await api.post(`/cashier-shifts/${shiftId}/expenses`, {
        item_name: form.item_name, quantity: Number(form.quantity) || 1, unit: form.unit || 'pcs',
        total_price: Number(form.total_price), notes: form.notes || null,
      });
      toast.success(`Belanja ${form.item_name} dicatat — uang laci berkurang ${formatCurrency(Number(form.total_price))}`);
      setForm({ item_name: '', quantity: '1', unit: 'pcs', total_price: '', notes: '' });
      onChanged();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal mencatat belanja');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: number) => {
    try {
      await api.delete(`/cashier-shifts/${shiftId}/expenses/${id}`);
      onChanged();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menghapus');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-sm">
        <b>Uangnya dipakai dari laci kasir hari ini (shift ini).</b> Contoh: beli es batu, gas, galon saat toko buka.
        Belanja di sini otomatis tercatat di <b>Belanja Harian</b> dan <b>mengurangi uang yang seharusnya ada di laci</b>,
        jadi saat tutup shift kas tidak dianggap kurang. Belanja pakai uang owner/pribadi dicatat di halaman Belanja Harian saja.
      </div>
      <div className="grid grid-cols-6 gap-2">
        <Input className="col-span-6 sm:col-span-3" placeholder="Nama barang (mis. Es batu)" value={form.item_name} onChange={(e) => setForm({ ...form, item_name: e.target.value })} />
        <Input className="col-span-2 sm:col-span-1" type="number" min={0} placeholder="Qty" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} aria-label="Jumlah" />
        <Input className="col-span-2 sm:col-span-1" placeholder="Satuan" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} aria-label="Satuan" />
        <Input className="col-span-2 sm:col-span-1" type="number" min={0} placeholder="Total Rp" value={form.total_price} onChange={(e) => setForm({ ...form, total_price: e.target.value })} aria-label="Total harga" />
        <Input className="col-span-6 sm:col-span-4" placeholder="Keterangan (opsional, mis. toko / no. nota)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        <Button className="col-span-6 sm:col-span-2" onClick={add} disabled={saving || !form.item_name.trim() || !(Number(form.total_price) > 0)}>
          {saving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />}Catat
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Uang di laci sekarang (seharusnya): {formatCurrency(inDrawer)}</p>
      {expenses.length > 0 ? (
        <div className="rounded-lg border divide-y">
          {expenses.map((e) => (
            <div key={e.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="text-xs text-muted-foreground w-12">{fmtTime(e.created_at)}</span>
              <span className="flex-1 min-w-0 truncate">{e.item_name} <span className="text-muted-foreground">({num(e.quantity)} {e.unit})</span></span>
              <span className="font-semibold tabular-nums">{formatCurrency(num(e.total_price))}</span>
              <button onClick={() => remove(e.id)} className="p-1 rounded hover:bg-destructive/10 text-destructive" aria-label={`Hapus ${e.item_name}`}><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <div className="flex justify-between px-3 py-2 text-sm font-semibold"><span>Total belanja dari laci</span><span>{formatCurrency(total)}</span></div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Belum ada belanja dari laci di shift ini.</p>
      )}
    </div>
  );
}

/** Riwayat shift (kasir: miliknya; owner: semua kasir di outlet). */
function ShiftHistory({ canManage, onChanged }: { canManage: boolean; onChanged: () => void }) {
  const [days, setDays] = useState(7);
  const [closeId, setCloseId] = useState<CashierShiftRow | null>(null);
  const start = new Date(); start.setDate(start.getDate() - days + 1);
  const { data = [], isLoading, refetch } = useQuery<CashierShiftRow[]>({
    queryKey: ['cashier-shifts', 'history', days],
    queryFn: async () => (await api.get('/cashier-shifts', { params: { start_date: start.toISOString().slice(0, 10) } })).data,
  });
  const totalDiff = data.filter((s) => s.status === 'closed').reduce((s, r) => s + num(r.discrepancy), 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {[1, 7, 30].map((d) => (
          <button key={d} onClick={() => setDays(d)} className={`px-3 py-1 rounded-full text-sm border ${days === d ? 'bg-primary text-primary-foreground border-primary' : 'border-border'}`}>
            {d === 1 ? 'Hari ini' : `${d} hari`}
          </button>
        ))}
        <span className={`ml-auto text-sm font-semibold ${Math.abs(totalDiff) < 1 ? 'text-success' : totalDiff < 0 ? 'text-destructive' : 'text-sky-600'}`}>
          Total selisih: {Math.abs(totalDiff) < 1 ? 'sesuai' : `${totalDiff < 0 ? '−' : '+'}${formatCurrency(Math.abs(totalDiff))}`}
        </span>
      </div>
      {isLoading ? (
        <div className="py-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
      ) : data.length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Belum ada shift di periode ini.</p>
      ) : (
        <div className="rounded-lg border divide-y text-sm">
          {data.map((s) => {
            const d = num(s.discrepancy);
            return (
              <div key={s.id} className="px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="min-w-[160px] flex-1">
                  <p className="font-medium">{s.shift_label || 'Shift'} · {s.user?.name}</p>
                  <p className="text-xs text-muted-foreground">{fmtDateTime(s.opened_at)} → {s.closed_at ? fmtTime(s.closed_at) : 'masih buka'}</p>
                </div>
                <div className="text-xs text-right">
                  <p>Modal {formatCurrency(num(s.opening_cash))}</p>
                  {s.status === 'closed' && <p>Seharusnya {formatCurrency(num(s.expected_cash))} · dihitung {formatCurrency(num(s.closing_cash))}</p>}
                  {num(s.cash_taken) > 0 && <p className="text-muted-foreground">disetor {formatCurrency(num(s.cash_taken))}</p>}
                </div>
                {s.status === 'closed' ? (
                  <span className={`px-2 py-0.5 rounded text-xs font-semibold ${Math.abs(d) < 1 ? 'bg-success/15 text-success' : d < 0 ? 'bg-destructive/15 text-destructive' : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'}`}>
                    {Math.abs(d) < 1 ? 'Sesuai' : `${d < 0 ? 'Kurang' : 'Lebih'} ${formatCurrency(Math.abs(d))}`}
                  </span>
                ) : canManage ? (
                  <Button size="sm" variant="outline" onClick={() => setCloseId(s)}>Tutup</Button>
                ) : (
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-warning/15 text-warning">Buka</span>
                )}
                {s.notes_close && <p className="w-full text-xs text-muted-foreground italic">“{s.notes_close}”</p>}
              </div>
            );
          })}
        </div>
      )}
      {closeId && (
        <CloseShiftDialog open={!!closeId} onOpenChange={(o) => !o && setCloseId(null)} shiftId={closeId.id}
          title={`Tutup ${closeId.shift_label || 'shift'} milik ${closeId.user?.name}`}
          onClosed={() => { setCloseId(null); refetch(); onChanged(); }} />
      )}
    </div>
  );
}

/** Owner: atur jadwal shift & kewajiban buka shift. */
function ShiftSettings({ schedule, requireShift, openWindow, notify, onSaved }: { schedule: ShiftSlot[]; requireShift: boolean; openWindow?: ShiftStatus['open_window']; notify?: ShiftStatus['notify_settings']; onSaved: () => void }) {
  const [wa, setWa] = useState(notify?.owner_whatsapp ?? '');
  const [threshold, setThreshold] = useState(String(notify?.shift_alert_threshold ?? 10000));
  const [rows, setRows] = useState<ShiftSlot[]>(schedule);
  const [req, setReq] = useState(requireShift);
  const [winStart, setWinStart] = useState(openWindow?.start ?? '08:00');
  const [winEnd, setWinEnd] = useState(openWindow?.end ?? '11:30');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await api.put('/cashier-shifts-settings', { shift_schedule: rows.filter((r) => r.name && r.start), require_shift: req, shift_open_start: winStart, shift_open_end: winEnd, owner_whatsapp: wa.trim() || null, shift_alert_threshold: Number(threshold) || 0 });
      toast.success('Jadwal shift disimpan');
      onSaved();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menyimpan jadwal');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Jam mulai tiap shift. Saat jam shift berikutnya tiba, kasir yang masih buka shift sebelumnya mendapat peringatan
        untuk serah terima — kasir tetap bisa melayani sampai antrean sepi.
      </p>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input className="flex-1" value={r.name} placeholder="Nama shift" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Nama shift" />
            <Input type="time" className="w-32" value={r.start} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} aria-label="Jam mulai" />
            <button onClick={() => setRows(rows.filter((_, j) => j !== i))} className="p-2 rounded hover:bg-destructive/10 text-destructive" aria-label="Hapus shift"><Trash2 className="w-4 h-4" /></button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => setRows([...rows, { name: `Shift ${rows.length + 1}`, start: '' }])}><Plus className="w-4 h-4 mr-1" />Tambah shift</Button>
      </div>
      <div className="rounded-lg border p-3 space-y-2">
        <p className="text-sm font-medium">Jam kasir boleh buka shift pertama</p>
        <div className="flex items-center gap-2">
          <Input type="time" className="w-32" value={winStart} onChange={(e) => setWinStart(e.target.value)} aria-label="Mulai jam buka shift" />
          <span className="text-muted-foreground">s/d</span>
          <Input type="time" className="w-32" value={winEnd} onChange={(e) => setWinEnd(e.target.value)} aria-label="Akhir jam buka shift" />
        </div>
        <p className="text-xs text-muted-foreground">
          Di luar jam ini kasir tidak bisa membuka shift pertama hari itu — owner tetap bisa membuka kapan pun.
          Shift berikutnya (serah terima) boleh dibuka kapan saja.
        </p>
      </div>
      <div className="rounded-lg border p-3 space-y-2">
        <p className="text-sm font-medium">Notifikasi ke owner</p>
        <p className="text-xs text-muted-foreground">
          Owner (dan pengelola outlet) mendapat notifikasi di lonceng 🔔 saat kas shift selisih di atas batas, atau saat kasir minta izin buka shift.
        </p>
        <div className="grid sm:grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Batas selisih kas (Rp)</span>
            <Input type="number" min={0} inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">No. WhatsApp owner (opsional)</span>
            <Input inputMode="tel" placeholder="08xxxxxxxxxx" value={wa} onChange={(e) => setWa(e.target.value)} />
          </label>
        </div>
        {notify && !notify.wa_ready && wa.trim() && (
          <p className="text-xs text-warning">WA belum aktif di server (template WhatsApp owner belum diatur) — sementara notifikasi hanya muncul di aplikasi.</p>
        )}
      </div>
      <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <span>
          <span className="block text-sm font-medium">Wajib buka shift sebelum transaksi</span>
          <span className="block text-xs text-muted-foreground">Disarankan aktif — tanpa shift, uang tidak bisa dicocokkan dengan laci.</span>
        </span>
        <Switch checked={req} onCheckedChange={setReq} />
      </label>
      <div className="flex justify-end"><Button onClick={save} disabled={saving}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Simpan</Button></div>
    </div>
  );
}
