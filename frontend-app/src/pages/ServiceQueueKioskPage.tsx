import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Maximize, Printer } from 'lucide-react';
import api from '@/lib/api';
import { DisplayData, QueueTicket, colorOf, printTicket } from '@/lib/serviceQueue';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

/**
 * Kiosk ambil nomor: tablet/layar sentuh di pintu masuk. Pasien/pelanggan
 * memilih layanan, (opsional) mengisi nama, lalu tiket dicetak.
 */
export default function ServiceQueueKioskPage() {
  const [name, setName] = useState('');
  const [issued, setIssued] = useState<{ ticket: QueueTicket; ahead: number } | null>(null);

  const { data } = useQuery<DisplayData>({
    queryKey: ['sq-display'],
    queryFn: async () => (await api.get('/service-queue/display')).data,
    refetchInterval: 5000,
  });

  const take = useMutation({
    mutationFn: async (serviceId: number) =>
      (await api.post('/service-queue/tickets', { queue_service_id: serviceId, customer_name: name.trim() || null })).data as QueueTicket,
    onSuccess: (ticket, serviceId) => {
      const ahead = data?.board.find((b) => b.service.id === serviceId)?.waiting ?? 0;
      setIssued({ ticket, ahead });
      setName('');
      printTicket(ticket, { storeName: data?.store.name, waitingAhead: ahead });
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || 'Gagal mengambil nomor, silakan hubungi petugas'),
  });

  // Kembali ke layar awal setelah beberapa detik
  useEffect(() => {
    if (!issued) return;
    const id = setTimeout(() => setIssued(null), 8000);
    return () => clearTimeout(id);
  }, [issued]);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="flex items-center justify-between px-6 py-4 border-b">
        <div>
          <h1 className="text-2xl md:text-3xl font-display font-bold">{data?.store.name ?? 'Ambil Nomor Antrian'}</h1>
          <p className="text-muted-foreground">Pilih layanan untuk mengambil nomor antrian</p>
        </div>
        <button onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)} className="p-2 rounded-lg border hover:bg-secondary" aria-label="Layar penuh">
          <Maximize className="w-5 h-5" />
        </button>
      </header>

      {issued ? (
        <main className="flex-1 flex flex-col items-center justify-center text-center p-6" aria-live="polite">
          <p className="text-2xl text-muted-foreground">Nomor antrian Anda</p>
          <p className="font-display font-extrabold tabular-nums my-4" style={{ fontSize: 'clamp(5rem, 18vw, 11rem)', color: colorOf(issued.ticket.service?.color).bg }}>
            {issued.ticket.code}
          </p>
          <p className="text-2xl font-semibold">{issued.ticket.service?.name}</p>
          <p className="text-lg text-muted-foreground mt-2">{issued.ahead} antrian di depan Anda · silakan ambil tiket & tunggu panggilan</p>
          <div className="flex gap-3 mt-8">
            <button className="px-5 py-3 rounded-xl border text-lg flex items-center gap-2 hover:bg-secondary"
              onClick={() => printTicket(issued.ticket, { storeName: data?.store.name, waitingAhead: issued.ahead })}>
              <Printer className="w-5 h-5" />Cetak ulang
            </button>
            <button className="px-5 py-3 rounded-xl bg-primary text-primary-foreground text-lg" onClick={() => setIssued(null)}>Selesai</button>
          </div>
        </main>
      ) : (
        <main className="flex-1 p-6 max-w-5xl w-full mx-auto space-y-6">
          <div className="max-w-md">
            <label htmlFor="kiosk-name" className="text-lg font-medium">Nama (opsional)</label>
            <Input id="kiosk-name" className="h-14 text-lg mt-2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Tulis nama Anda" />
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            {data?.board.map((b) => {
              const c = colorOf(b.service.color);
              return (
                <button
                  key={b.service.id}
                  disabled={take.isPending}
                  onClick={() => take.mutate(b.service.id)}
                  className="rounded-3xl p-6 text-left min-h-[150px] flex flex-col justify-between transition-transform active:scale-[0.98] disabled:opacity-60"
                  style={{ backgroundColor: c.bg, color: c.fg }}
                >
                  <div>
                    <p className="text-3xl font-display font-bold">{b.service.name}</p>
                    {b.service.description && <p className="text-lg opacity-90 mt-1">{b.service.description}</p>}
                  </div>
                  <p className="text-base opacity-90 mt-4">{b.waiting} menunggu · sedang dilayani {b.current?.code ?? '—'}</p>
                </button>
              );
            })}
          </div>
        </main>
      )}
    </div>
  );
}
