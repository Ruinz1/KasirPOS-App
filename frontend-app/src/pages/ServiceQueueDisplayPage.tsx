import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Maximize, Volume2, VolumeX } from 'lucide-react';
import api from '@/lib/api';
import { storageUrl } from '@/lib/utils';
import { DisplayData, announce, colorOf, unlockAudio } from '@/lib/serviceQueue';

/**
 * Layar TV antrian: buka di tab terpisah pada TV/monitor ruang tunggu (login
 * dengan akun outlet). Nomor yang dipanggil diumumkan dengan suara.
 */
export default function ServiceQueueDisplayPage() {
  const [soundOn, setSoundOn] = useState(false);
  const [now, setNow] = useState(new Date());
  const [highlight, setHighlight] = useState<number | null>(null);
  const seen = useRef<Map<number, number> | null>(null);
  const speaking = useRef(false);
  const pending = useRef<DisplayData['recent_calls']>([]);

  const { data, isError } = useQuery<DisplayData>({
    queryKey: ['sq-display'],
    queryFn: async () => (await api.get('/service-queue/display')).data,
    refetchInterval: 3000,
    refetchIntervalInBackground: true,
  });

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Deteksi panggilan baru / panggil ulang -> umumkan berurutan
  useEffect(() => {
    if (!data) return;
    const calls = data.recent_calls;
    if (seen.current === null) {
      seen.current = new Map(calls.map((c) => [c.id, c.call_count]));
      return;
    }
    const fresh = calls
      .filter((c) => (seen.current!.get(c.id) ?? 0) < c.call_count)
      .sort((a, b) => a.called_at.localeCompare(b.called_at));
    fresh.forEach((c) => seen.current!.set(c.id, c.call_count));
    if (fresh.length === 0) return;
    pending.current.push(...fresh);
    const run = async () => {
      if (speaking.current) return;
      speaking.current = true;
      while (pending.current.length) {
        const call = pending.current.shift()!;
        setHighlight(call.id);
        if (soundOn) await announce(call.code, call.counter || call.service_name);
        else await new Promise((r) => setTimeout(r, 2500));
      }
      speaking.current = false;
      setHighlight(null);
    };
    run();
  }, [data, soundOn]);

  const latest = data?.recent_calls[0];
  const latestBoard = data?.board.find((b) => b.current?.id === latest?.id);
  const accent = colorOf(latestBoard?.service.color);

  const enableSound = () => {
    unlockAudio();
    setSoundOn(true);
  };
  const fullscreen = () => document.documentElement.requestFullscreen?.().catch(() => undefined);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between gap-4 px-6 py-4 border-b">
        <div className="flex items-center gap-3 min-w-0">
          {data?.store.logo && <img src={storageUrl(data.store.logo)} alt="" className="w-12 h-12 rounded-full object-cover" />}
          <div className="min-w-0">
            <h1 className="text-2xl md:text-3xl font-display font-bold truncate">{data?.store.name ?? 'Antrian'}</h1>
            <p className="text-sm text-muted-foreground">Nomor antrian</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-3xl md:text-4xl font-display font-bold tabular-nums">{now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</p>
            <p className="text-xs text-muted-foreground">{now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
          </div>
          <button onClick={soundOn ? () => setSoundOn(false) : enableSound} className="p-2 rounded-lg border hover:bg-secondary" aria-label={soundOn ? 'Matikan suara' : 'Aktifkan suara'}>
            {soundOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
          </button>
          <button onClick={fullscreen} className="p-2 rounded-lg border hover:bg-secondary" aria-label="Layar penuh"><Maximize className="w-5 h-5" /></button>
        </div>
      </header>

      {!soundOn && (
        <button onClick={enableSound} className="mx-6 mt-4 rounded-lg border border-primary/40 bg-primary/10 text-primary py-3 font-medium">
          Ketuk di sini untuk mengaktifkan suara panggilan
        </button>
      )}
      {isError && <p className="mx-6 mt-4 text-destructive">Gagal memuat data. Pastikan sudah login & memilih outlet.</p>}

      <main className="flex-1 grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6 p-6">
        {/* Panggilan terakhir */}
        <section
          className={`rounded-3xl flex flex-col items-center justify-center text-center p-8 transition-transform ${highlight && highlight === latest?.id ? 'scale-[1.02]' : ''}`}
          style={{ backgroundColor: latest ? accent.bg : 'hsl(var(--secondary))', color: latest ? accent.fg : undefined }}
          aria-live="assertive"
        >
          {latest ? (
            <>
              <p className="text-2xl md:text-3xl font-medium opacity-90">Nomor antrian</p>
              <p className="font-display font-extrabold leading-none my-4 tabular-nums" style={{ fontSize: 'clamp(5rem, 14vw, 12rem)' }}>{latest.code}</p>
              <p className="text-2xl md:text-4xl font-semibold">Silakan ke {latest.counter || latest.service_name}</p>
            </>
          ) : (
            <p className="text-3xl text-muted-foreground">Belum ada panggilan</p>
          )}
        </section>

        {/* Per layanan */}
        <section className="grid sm:grid-cols-2 gap-4 content-start">
          {data?.board.map((b) => {
            const c = colorOf(b.service.color);
            return (
              <div key={b.service.id} className="rounded-2xl border bg-card overflow-hidden flex flex-col">
                <div className="px-4 py-2.5 flex items-center justify-between" style={{ backgroundColor: c.bg, color: c.fg }}>
                  <p className="font-semibold text-lg truncate">{b.service.name}</p>
                  <p className="text-sm opacity-90 tabular-nums">{b.waiting} menunggu</p>
                </div>
                <div className="p-4 flex items-end justify-between gap-3 flex-1">
                  <div>
                    <p className="text-xs text-muted-foreground">Sedang dilayani</p>
                    <p className="text-5xl font-display font-extrabold tabular-nums">{b.current?.code ?? '—'}</p>
                    {b.current?.counter && <p className="text-sm text-muted-foreground">{b.current.counter}</p>}
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground mb-1">Berikutnya</p>
                    <div className="flex flex-col items-end gap-0.5">
                      {b.next.length === 0 ? <span className="text-muted-foreground text-sm">-</span> : b.next.map((n) => (
                        <span key={n} className="text-lg font-semibold tabular-nums">{n}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      </main>

      {/* Riwayat panggilan */}
      {data && data.recent_calls.length > 1 && (
        <footer className="border-t px-6 py-3 flex items-center gap-4 overflow-x-auto">
          <span className="text-sm text-muted-foreground shrink-0">Panggilan sebelumnya</span>
          {data.recent_calls.slice(1).map((c) => (
            <span key={c.id} className="shrink-0 rounded-lg bg-secondary px-3 py-1.5 text-sm">
              <b className="tabular-nums">{c.code}</b> → {c.counter || c.service_name}
            </span>
          ))}
        </footer>
      )}
    </div>
  );
}
