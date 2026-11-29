import { useEffect, useState } from 'react';
import { AlertTriangle, Clock, Loader2, LockOpen, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/useAuth';
import { formatCurrency } from '@/utils/calculations';
import { type ShiftStatus, fmtTime } from '@/lib/shift';
import { CloseShiftDialog } from '@/components/shift/CloseShiftDialog';

/**
 * Layar "Buka Shift" di halaman Kasir. Transaksi baru bisa dilakukan setelah
 * shift dibuka, supaya setiap uang yang masuk tercatat ke laci yang benar.
 */
export function ShiftOpenGate({ status, onOpened }: { status: ShiftStatus; onOpened: () => void }) {
  const { user, isOwner, hasPermission } = useAuth();
  // Urutan shift ditentukan sistem: shift pertama hari ini selalu shift pertama di jadwal
  const label = status.current_slot?.name ?? 'Shift';
  const [cash, setCash] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [closingOther, setClosingOther] = useState(false);
  const [reason, setReason] = useState('');
  const [requesting, setRequesting] = useState(false);

  const requestOpen = async () => {
    setRequesting(true);
    try {
      const { data } = await api.post('/cashier-shifts/request-open', { reason: reason || null });
      toast.success(data.message, { description: 'Tombol Buka Shift aktif otomatis setelah owner mengizinkan.' });
      onOpened();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal mengirim permintaan');
    } finally {
      setRequesting(false);
    }
  };

  useEffect(() => {
    if (status.suggested_opening_cash !== null && cash === '') setCash(String(status.suggested_opening_cash));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.suggested_opening_cash]);

  const other = status.store_open_shift;
  const canCloseOther = isOwner() || hasPermission('manage_store');

  const open = async () => {
    setSaving(true);
    try {
      await api.post('/cashier-shifts/open', { opening_cash: Number(cash) || 0, notes_open: notes || null });
      toast.success(`${label || 'Shift'} dibuka — selamat bertugas, ${user?.name?.split(' ')[0]}!`);
      onOpened();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal membuka shift');
      onOpened();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-80px)] flex items-center justify-center p-4 bg-secondary/20">
      <div className="w-full max-w-lg rounded-2xl border bg-card shadow-sm p-6 space-y-5">
        <div className="text-center space-y-1">
          <div className="mx-auto w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center">
            <LockOpen className="w-7 h-7 text-primary" />
          </div>
          <h2 className="text-2xl font-display font-bold">Buka Shift Kasir</h2>
          <p className="text-sm text-muted-foreground">
            Sebelum melayani, hitung uang modal di laci lalu buka shift. Semua uang yang masuk sampai shift ditutup
            dicatat ke shift ini, jadi saat serah terima / tutup kasir hitungannya jelas.
          </p>
        </div>

        {/* Jadwal */}
        {status.schedule.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <Clock className="w-4 h-4 text-muted-foreground" />
            {status.schedule.map((s) => (
              <span key={s.name} className={`px-2.5 py-1 rounded-full text-xs border ${s.name === status.current_slot?.name ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border text-muted-foreground'}`}>
                {s.name} · mulai {s.start}
              </span>
            ))}
          </div>
        )}

        {other ? (
          <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 space-y-2">
            <p className="flex items-center gap-2 font-semibold text-warning"><AlertTriangle className="w-5 h-5" />Shift lain masih terbuka</p>
            <p className="text-sm">
              <b>{other.shift_label || 'Shift'}</b> oleh <b>{other.user?.name}</b> masih terbuka sejak {fmtTime(other.opened_at)}.
              Satu outlet hanya boleh satu shift (satu laci). Minta {other.user?.name?.split(' ')[0]} melakukan
              <b> Serah Terima</b> di halaman Kasir-nya dulu.
            </p>
            {canCloseOther && (
              <>
                <Button variant="outline" size="sm" onClick={() => setClosingOther(true)}>
                  Tutup shift {other.user?.name?.split(' ')[0]} (owner)
                </Button>
                <CloseShiftDialog
                  open={closingOther}
                  onOpenChange={setClosingOther}
                  shiftId={other.id}
                  title={`Tutup ${other.shift_label || 'shift'} milik ${other.user?.name}`}
                  onClosed={() => { setClosingOther(false); onOpened(); }}
                />
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border bg-secondary/40 px-3 py-2 text-sm">
              Yang dibuka: <b>{label}</b>
              {status.schedule[0]?.name === label
                ? ' — shift pertama hari ini (selalu dimulai dari shift pertama, walau dibuka sore).'
                : ' — melanjutkan shift sebelumnya hari ini.'}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="opening-cash" className="text-sm font-medium flex items-center gap-1.5"><Wallet className="w-4 h-4" />Modal awal di laci</label>
              <Input id="opening-cash" type="number" inputMode="numeric" min={0} className="h-11 text-lg" placeholder="0"
                value={cash} onChange={(e) => setCash(e.target.value)} />
              {status.last_closed_shift && (
                <p className="text-xs text-muted-foreground">
                  {status.last_closed_shift.shift_label || 'Shift'} sebelumnya ({status.last_closed_shift.user?.name}, tutup {fmtTime(status.last_closed_shift.closed_at)}):
                  kas akhir {formatCurrency(status.last_closed_shift.closing_cash)}
                  {status.last_closed_shift.cash_taken > 0 && <>, disetor {formatCurrency(status.last_closed_shift.cash_taken)}</>}
                  {status.suggested_opening_cash !== null && <> → sisa di laci <b>{formatCurrency(status.suggested_opening_cash)}</b></>}
                </p>
              )}
            </div>
            <Input placeholder="Catatan (opsional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
            {status.open_window && (
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Jam buka shift pertama untuk kasir: <b>{status.open_window.start}–{status.open_window.end}</b>
                {isOwner() && ' · Anda owner, bisa buka kapan pun.'}
              </p>
            )}
            {status.can_open && !status.can_open.allowed && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{status.can_open.message}
              </div>
            )}
            {status.can_open && !status.can_open.allowed && (
              status.open_request ? (
                <div className="rounded-lg border bg-secondary/40 p-3 text-sm flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-primary" />
                  Permintaan izin terkirim {fmtTime(status.open_request.requested_at)} — menunggu owner mengizinkan.
                  Halaman ini otomatis terbuka setelah diizinkan.
                </div>
              ) : (
                <div className="space-y-2">
                  <Input placeholder="Alasan (mis. kasir pagi berhalangan)" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <Button variant="outline" className="w-full" onClick={requestOpen} disabled={requesting}>
                    {requesting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Minta Izin Owner Buka Shift
                  </Button>
                  <p className="text-xs text-muted-foreground">Owner menerima notifikasi (dan WA bila diatur), lalu bisa mengizinkan Anda buka shift selama 30 menit.</p>
                </div>
              )
            )}
            <Button className="w-full h-11 text-base" onClick={open} disabled={saving || (status.can_open && !status.can_open.allowed)}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Buka {label || 'Shift'} & Mulai Melayani
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
