import { useState } from 'react';
import { BellRing, Loader2, Smartphone, Volume2, VolumeX } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { disablePush, enablePush, isSoundMuted, playTing, setSoundMuted, unlockSound, usePushStatus } from '@/lib/push';

const HINT: Record<string, string> = {
  unsupported: 'Browser ini belum mendukung notifikasi push. Di Android pakai Chrome.',
  'ios-install': 'iPhone: buka di Safari → tombol Bagikan → "Tambah ke Layar Utama", lalu buka KedaiPOS dari ikon itu dan aktifkan notifikasi.',
  'server-off': 'Notifikasi HP belum diaktifkan oleh pengelola server.',
  denied: 'Izin notifikasi diblokir. Buka pengaturan situs/aplikasi di HP → Notifikasi → Izinkan, lalu muat ulang.',
};

/**
 * Pengaturan notifikasi perangkat ini: push ke HP (bunyi walau aplikasi ditutup)
 * dan bunyi di dalam aplikasi.
 * - variant "banner": ajakan singkat (hanya tampil bila belum aktif)
 * - variant "row": baris pengaturan lengkap
 */
export function PushToggle({ variant = 'row' }: { variant?: 'banner' | 'row' }) {
  const { status, setStatus, refresh } = usePushStatus();
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(isSoundMuted);

  const enable = async () => {
    setBusy(true);
    try {
      const s = await enablePush();
      setStatus(s);
      if (s === 'on') toast.success('Notifikasi HP aktif. Pesan & notifikasi baru akan berbunyi.');
      else if (HINT[s]) toast.warning(HINT[s], { duration: 9000 });
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Gagal mengaktifkan notifikasi');
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    await disablePush();
    setBusy(false);
    refresh();
    toast('Notifikasi HP dimatikan untuk perangkat ini.');
  };

  const test = async () => {
    setBusy(true);
    try {
      await api.post('/push/test');
      toast.success('Notifikasi tes dikirim. Kunci layar / tutup aplikasi untuk mencoba.');
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Gagal mengirim tes');
    } finally {
      setBusy(false);
    }
  };

  const toggleSound = () => {
    const m = !muted;
    setMuted(m);
    setSoundMuted(m);
    if (!m) { unlockSound(); setTimeout(() => playTing('chat'), 50); }
  };

  if (variant === 'banner') {
    if (status !== 'off' && status !== 'ios-install') return null;
    return (
      <div className="m-2 p-2.5 rounded-lg bg-primary/10 text-xs flex items-start gap-2">
        <Smartphone className="w-4 h-4 text-primary shrink-0 mt-0.5" />
        {status === 'off' ? (
          <>
            <span className="flex-1">Aktifkan supaya pesan baru <b>berbunyi di HP</b> walau aplikasi ditutup.</span>
            <button onClick={enable} disabled={busy} className="shrink-0 px-2 py-1 rounded-md bg-primary text-primary-foreground font-semibold">
              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Aktifkan'}
            </button>
          </>
        ) : (
          <span className="flex-1">{HINT['ios-install']}</span>
        )}
      </div>
    );
  }

  return (
    <div className="px-3 py-2 border-t text-xs space-y-1.5">
      <div className="flex items-center gap-2">
        <BellRing className={`w-4 h-4 shrink-0 ${status === 'on' ? 'text-emerald-600' : 'text-muted-foreground'}`} />
        <span className="flex-1 font-medium">
          Notifikasi HP {status === 'on' ? <span className="text-emerald-600">· aktif</span> : status === 'loading' ? '' : <span className="text-muted-foreground">· belum aktif</span>}
        </span>
        {busy || status === 'loading' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : status === 'on' ? (
          <>
            <button onClick={test} className="text-primary hover:underline">Tes</button>
            <button onClick={disable} className="text-muted-foreground hover:underline">Matikan</button>
          </>
        ) : status === 'off' ? (
          <button onClick={enable} className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground font-semibold">Aktifkan</button>
        ) : null}
        <button onClick={toggleSound} title={muted ? 'Nyalakan bunyi di aplikasi' : 'Matikan bunyi di aplikasi'} className="p-1 rounded hover:bg-secondary" aria-label="Bunyi di aplikasi">
          {muted ? <VolumeX className="w-3.5 h-3.5 text-muted-foreground" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>
      </div>
      {HINT[status] && <p className="text-muted-foreground leading-snug">{HINT[status]}</p>}
    </div>
  );
}
