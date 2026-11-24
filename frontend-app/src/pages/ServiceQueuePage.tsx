import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft, BellRing, CheckCircle2, Monitor, Play, Plus, Printer, RotateCcw, Settings2,
  SkipForward, Tablet, Ticket, Trash2, Undo2, UserRound, Volume2, X,
} from 'lucide-react';
import { MainLayout } from '@/components/layout/MainLayout';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { useBusiness } from '@/lib/business';
import {
  QueueService, QueueTicket, SERVICE_COLORS, STATUS_META, ServiceColor, ServiceStats, announce, colorOf,
  minutesSince, printTicket, serviceQueueLabel, timeOf, unlockAudio,
} from '@/lib/serviceQueue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';

const COUNTER_KEY = 'serviceQueue.counter.';
const SERVICE_KEY = 'serviceQueue.service';
const AUTO_PRINT_KEY = 'serviceQueue.autoPrint';

const readLocal = (key: string, fallback = '') => {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
};
const writeLocal = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* abaikan */ }
};

function ServiceDot({ color }: { color?: string }) {
  return <span className="inline-block w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: colorOf(color).bg }} aria-hidden />;
}

function StatusBadge({ status }: { status: QueueTicket['status'] }) {
  const meta = STATUS_META[status];
  return <span className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium ${meta.className}`}>{meta.label}</span>;
}

export default function ServiceQueuePage() {
  const { user, isOwner, isAdmin, hasPermission } = useAuth();
  const { store, type } = useBusiness();
  const queryClient = useQueryClient();
  const canSettings = isOwner() || isAdmin() || hasPermission('manage_store');
  const title = serviceQueueLabel(type);
  const allMode = !!user?.view_all_stores;

  const { data: services = [] } = useQuery<QueueService[]>({
    queryKey: ['sq-services'],
    queryFn: async () => (await api.get('/service-queue/services')).data,
    enabled: !allMode,
  });
  const { data: ticketData } = useQuery<{ tickets: QueueTicket[]; stats: ServiceStats[] }>({
    queryKey: ['sq-tickets'],
    queryFn: async () => (await api.get('/service-queue/tickets')).data,
    refetchInterval: 4000,
    enabled: !allMode,
  });
  const tickets = useMemo(() => ticketData?.tickets ?? [], [ticketData]);
  const activeServices = useMemo(() => services.filter((s) => s.is_active), [services]);

  const [serviceId, setServiceId] = useState<number | null>(() => Number(readLocal(SERVICE_KEY)) || null);
  useEffect(() => {
    if (activeServices.length && !activeServices.some((s) => s.id === serviceId)) {
      setServiceId(activeServices[0].id);
    }
  }, [activeServices, serviceId]);
  const service = activeServices.find((s) => s.id === serviceId) ?? null;

  const [counter, setCounter] = useState('');
  useEffect(() => {
    if (service) setCounter(readLocal(COUNTER_KEY + service.id, service.name));
  }, [service?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectService = (id: number) => {
    setServiceId(id);
    writeLocal(SERVICE_KEY, String(id));
  };

  const statsFor = (id: number) => ticketData?.stats.find((s) => s.service_id === id);
  const serviceTickets = useMemo(() => tickets.filter((t) => t.queue_service_id === serviceId), [tickets, serviceId]);
  const activeTickets = serviceTickets.filter((t) => t.status === 'called' || t.status === 'serving')
    .sort((a, b) => (b.called_at ?? '').localeCompare(a.called_at ?? ''));
  const waitingTickets = serviceTickets.filter((t) => t.status === 'waiting');
  const skippedTickets = serviceTickets.filter((t) => t.status === 'skipped');
  const finishedTickets = serviceTickets.filter((t) => t.status === 'done' || t.status === 'cancelled').reverse();

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sq-tickets'] });
  const errorMessage = (e: any, fallback: string) => e?.response?.data?.message || fallback;

  // Suara di perangkat operator (opsional; layar TV juga mengumumkan)
  const [speakHere, setSpeakHere] = useState(() => readLocal('serviceQueue.speakHere') === '1');
  const speak = (t: QueueTicket) => { if (speakHere) announce(t.code, t.counter || t.service?.name); };

  const callNext = useMutation({
    mutationFn: async () => {
      writeLocal(COUNTER_KEY + serviceId, counter);
      return (await api.post(`/service-queue/services/${serviceId}/call-next`, { counter: counter || null })).data as QueueTicket;
    },
    onSuccess: (t) => { toast.success(`Memanggil ${t.code}`); speak(t); refresh(); },
    onError: (e) => toast.info(errorMessage(e, 'Gagal memanggil')),
  });

  const act = useMutation({
    mutationFn: async ({ ticket, action, body }: { ticket: QueueTicket; action: string; body?: Record<string, unknown> }) =>
      (await api.post(`/service-queue/tickets/${ticket.id}/${action}`, body ?? {})).data as { ticket: QueueTicket; new_ticket: QueueTicket | null },
    onSuccess: (res, vars) => {
      if (vars.action === 'recall') speak(res.ticket);
      if (vars.action === 'transfer' && res.new_ticket) {
        toast.success(`${res.ticket.code} dipindah ke ${res.new_ticket.service?.name} sebagai ${res.new_ticket.code}`);
      }
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e, 'Aksi gagal')),
  });

  // ── Ambil nomor ──
  const [takeForm, setTakeForm] = useState({ service_id: 0, customer_name: '', customer_phone: '', notes: '' });
  const [autoPrint, setAutoPrint] = useState(() => readLocal(AUTO_PRINT_KEY, '1') === '1');
  const take = useMutation({
    mutationFn: async () => (await api.post('/service-queue/tickets', {
      queue_service_id: takeForm.service_id || serviceId,
      customer_name: takeForm.customer_name || null,
      customer_phone: takeForm.customer_phone || null,
      notes: takeForm.notes || null,
    })).data as QueueTicket,
    onSuccess: (t) => {
      toast.success(`Nomor ${t.code} dibuat`);
      if (autoPrint) {
        const ahead = (statsFor(t.queue_service_id)?.waiting ?? 0);
        if (!printTicket(t, { storeName: store?.name, waitingAhead: ahead })) toast.info('Izinkan pop-up untuk mencetak tiket');
      }
      setTakeForm((f) => ({ ...f, customer_name: '', customer_phone: '', notes: '' }));
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e, 'Gagal membuat nomor')),
  });

  if (allMode) {
    return <MainLayout><div className="p-8 text-center text-muted-foreground">Pilih salah satu outlet di sidebar untuk membuka antrian.</div></MainLayout>;
  }

  const openScreen = (path: string) => window.open(path, '_blank', 'noopener');

  return (
    <MainLayout>
      <div className="p-4 md:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">{title}</h1>
            <p className="text-muted-foreground mt-1">Ambil nomor, panggil ke loket/ruang, lalu layani sampai selesai.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => openScreen('/service-queue/display')}><Monitor className="w-4 h-4 mr-2" />Layar TV</Button>
            <Button variant="outline" onClick={() => openScreen('/service-queue/kiosk')}><Tablet className="w-4 h-4 mr-2" />Mode Kiosk</Button>
          </div>
        </div>

        {/* Ringkasan per layanan */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          {activeServices.map((s) => {
            const st = statsFor(s.id);
            const selected = s.id === serviceId;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => selectService(s.id)}
                aria-pressed={selected}
                className={`text-left rounded-xl border-2 bg-card p-3 transition-colors ${selected ? 'border-primary' : 'border-border hover:border-primary/40'}`}
                style={{ borderTopColor: colorOf(s.color).bg, borderTopWidth: 4 }}
              >
                <p className="text-sm font-semibold truncate">{s.name} <span className="text-muted-foreground font-normal">({s.code})</span></p>
                <p className="text-2xl font-bold font-display tabular-nums mt-1">{st?.waiting ?? 0}<span className="text-xs font-normal text-muted-foreground ml-1">menunggu</span></p>
                <p className="text-[11px] text-muted-foreground">
                  {st?.done ?? 0} selesai{st?.avg_wait_minutes != null ? ` · tunggu ±${st.avg_wait_minutes} mnt` : ''}
                </p>
              </button>
            );
          })}
        </div>

        <Tabs defaultValue="operate">
          <TabsList>
            <TabsTrigger value="operate"><BellRing className="w-4 h-4 mr-1.5" />Panggil</TabsTrigger>
            <TabsTrigger value="take"><Ticket className="w-4 h-4 mr-1.5" />Ambil Nomor</TabsTrigger>
            {canSettings && <TabsTrigger value="settings"><Settings2 className="w-4 h-4 mr-1.5" />Atur Layanan</TabsTrigger>}
          </TabsList>

          {/* ── Operator ── */}
          <TabsContent value="operate" className="mt-4">
            {!service ? (
              <p className="text-muted-foreground">Belum ada layanan aktif. {canSettings && 'Tambahkan di tab Atur Layanan.'}</p>
            ) : (
              <div className="grid lg:grid-cols-[1fr_360px] gap-6">
                <div className="space-y-4">
                  <div className="card-elevated p-4 md:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                      <div className="flex-1 space-y-1.5">
                        <Label htmlFor="counter">Loket / Ruang Anda</Label>
                        <Input id="counter" value={counter} onChange={(e) => setCounter(e.target.value)} placeholder="Mis. Loket 1, Ruang Dokter 2" />
                      </div>
                      <label className="flex items-center gap-2 text-sm pb-2">
                        <Switch checked={speakHere} onCheckedChange={(v) => { setSpeakHere(v); writeLocal('serviceQueue.speakHere', v ? '1' : '0'); if (v) unlockAudio(); }} />
                        <Volume2 className="w-4 h-4" /> Suara di sini
                      </label>
                    </div>
                    <Button
                      size="lg"
                      className="w-full h-16 text-lg"
                      disabled={callNext.isPending || waitingTickets.length === 0}
                      onClick={() => { if (speakHere) unlockAudio(); callNext.mutate(); }}
                    >
                      <BellRing className="w-5 h-5 mr-2" />
                      {waitingTickets.length === 0 ? `Tidak ada antrian di ${service.name}` : `Panggil Berikutnya — ${waitingTickets[0].code}`}
                    </Button>
                  </div>

                  {activeTickets.length === 0 ? (
                    <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">Belum ada nomor yang dipanggil di {service.name}.</div>
                  ) : activeTickets.map((t) => (
                    <ActiveTicketCard
                      key={t.id}
                      ticket={t}
                      services={activeServices}
                      busy={act.isPending}
                      onAction={(action, body) => act.mutate({ ticket: t, action, body })}
                      counter={counter}
                    />
                  ))}
                </div>

                {/* Daftar antrian layanan terpilih */}
                <div className="space-y-4">
                  <TicketList title={`Menunggu (${waitingTickets.length})`} tickets={waitingTickets} empty="Tidak ada yang menunggu"
                    action={(t) => (
                      <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Batalkan ${t.code}`} title="Batalkan"
                        onClick={() => confirm(`Batalkan nomor ${t.code}?`) && act.mutate({ ticket: t, action: 'cancel' })}>
                        <X className="w-4 h-4" />
                      </Button>
                    )} />
                  {skippedTickets.length > 0 && (
                    <TicketList title={`Dilewati (${skippedTickets.length})`} tickets={skippedTickets} empty=""
                      action={(t) => (
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => act.mutate({ ticket: t, action: 'recall', body: { counter } })}>
                            <RotateCcw className="w-3 h-3 mr-1" />Panggil
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => act.mutate({ ticket: t, action: 'requeue' })}>
                            <Undo2 className="w-3 h-3 mr-1" />Antrikan
                          </Button>
                        </div>
                      )} />
                  )}
                  <TicketList title={`Selesai (${finishedTickets.length})`} tickets={finishedTickets.slice(0, 15)} empty="Belum ada" />
                </div>
              </div>
            )}
          </TabsContent>

          {/* ── Ambil nomor (petugas) ── */}
          <TabsContent value="take" className="mt-4">
            <div className="card-elevated p-4 md:p-6 max-w-2xl space-y-4">
              <div className="space-y-2">
                <Label>Layanan tujuan</Label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {activeServices.map((s) => {
                    const selected = (takeForm.service_id || serviceId) === s.id;
                    return (
                      <button key={s.id} type="button" onClick={() => setTakeForm({ ...takeForm, service_id: s.id })}
                        aria-pressed={selected}
                        className={`rounded-lg border-2 p-3 text-left ${selected ? 'border-primary bg-primary/5' : 'border-border'}`}>
                        <span className="flex items-center gap-2 font-medium text-sm"><ServiceDot color={s.color} />{s.name}</span>
                        <span className="text-[11px] text-muted-foreground">{statsFor(s.id)?.waiting ?? 0} menunggu</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="cust-name">Nama {type === 'apotek' ? 'pasien' : 'pelanggan'}</Label>
                  <Input id="cust-name" value={takeForm.customer_name} onChange={(e) => setTakeForm({ ...takeForm, customer_name: e.target.value })} placeholder="Opsional" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cust-phone">No. HP</Label>
                  <Input id="cust-phone" inputMode="tel" value={takeForm.customer_phone} onChange={(e) => setTakeForm({ ...takeForm, customer_phone: e.target.value })} placeholder="Opsional" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cust-notes">Keluhan / catatan</Label>
                <Input id="cust-notes" value={takeForm.notes} onChange={(e) => setTakeForm({ ...takeForm, notes: e.target.value })} placeholder={type === 'apotek' ? 'Mis. demam 2 hari, kontrol, tebus resep' : 'Opsional'} />
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={autoPrint} onCheckedChange={(v) => { setAutoPrint(v); writeLocal(AUTO_PRINT_KEY, v ? '1' : '0'); }} />
                  <Printer className="w-4 h-4" /> Cetak tiket otomatis
                </label>
                <Button size="lg" disabled={take.isPending || !(takeForm.service_id || serviceId)} onClick={() => take.mutate()}>
                  <Ticket className="w-4 h-4 mr-2" />Ambil Nomor
                </Button>
              </div>
            </div>
          </TabsContent>

          {canSettings && (
            <TabsContent value="settings" className="mt-4">
              <ServiceSettings services={services} />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </MainLayout>
  );
}

function ActiveTicketCard({ ticket, services, busy, onAction, counter }: {
  ticket: QueueTicket;
  services: QueueService[];
  busy: boolean;
  counter: string;
  onAction: (action: string, body?: Record<string, unknown>) => void;
}) {
  const [transferTo, setTransferTo] = useState('');
  const others = services.filter((s) => s.id !== ticket.queue_service_id);
  const waitedSince = ticket.status === 'serving' ? ticket.served_at : ticket.called_at;
  const mins = minutesSince(waitedSince);

  return (
    <div className="card-elevated p-4 md:p-5 border-l-4" style={{ borderLeftColor: colorOf(ticket.service?.color).bg }}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <span className="text-4xl font-display font-extrabold tabular-nums">{ticket.code}</span>
            <StatusBadge status={ticket.status} />
          </div>
          <p className="text-sm mt-1 flex items-center gap-1.5">
            <UserRound className="w-4 h-4 text-muted-foreground" />{ticket.customer_name || 'Tanpa nama'}
            {ticket.customer_phone && <span className="text-muted-foreground">· {ticket.customer_phone}</span>}
          </p>
          {ticket.notes && <p className="text-sm text-muted-foreground mt-0.5">{ticket.notes}</p>}
          <p className="text-xs text-muted-foreground mt-1">
            {ticket.counter ? `${ticket.counter} · ` : ''}dipanggil {ticket.call_count}× · {ticket.status === 'serving' ? 'dilayani' : 'dipanggil'} {mins ?? 0} mnt lalu
            {ticket.transferred_from && ` · dari ${ticket.transferred_from.code}`}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mt-4">
        <Button variant="outline" disabled={busy} onClick={() => onAction('recall', { counter })}><RotateCcw className="w-4 h-4 mr-1.5" />Panggil Ulang</Button>
        {ticket.status === 'called' && (
          <Button variant="outline" disabled={busy} onClick={() => onAction('serve')}><Play className="w-4 h-4 mr-1.5" />Mulai Layani</Button>
        )}
        <Button disabled={busy} onClick={() => onAction('done')}><CheckCircle2 className="w-4 h-4 mr-1.5" />Selesai</Button>
        {ticket.status === 'called' && (
          <Button variant="ghost" disabled={busy} onClick={() => onAction('skip')}><SkipForward className="w-4 h-4 mr-1.5" />Lewati</Button>
        )}
      </div>

      {others.length > 0 && (
        <div className="flex flex-col sm:flex-row gap-2 mt-3 pt-3 border-t">
          <Select value={transferTo} onValueChange={setTransferTo}>
            <SelectTrigger className="sm:w-64" aria-label="Pindah ke layanan"><SelectValue placeholder="Lanjut ke layanan..." /></SelectTrigger>
            <SelectContent>
              {others.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="secondary" disabled={!transferTo || busy} onClick={() => { onAction('transfer', { queue_service_id: Number(transferTo) }); setTransferTo(''); }}>
            <ArrowRightLeft className="w-4 h-4 mr-1.5" />Selesai & Pindahkan
          </Button>
        </div>
      )}
    </div>
  );
}

function TicketList({ title, tickets, empty, action }: { title: string; tickets: QueueTicket[]; empty: string; action?: (t: QueueTicket) => React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card">
      <p className="px-4 py-2.5 border-b text-sm font-semibold">{title}</p>
      {tickets.length === 0 ? (
        empty ? <p className="px-4 py-4 text-sm text-muted-foreground">{empty}</p> : null
      ) : (
        <ul className="divide-y max-h-80 overflow-y-auto">
          {tickets.map((t) => (
            <li key={t.id} className="px-4 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold tabular-nums">{t.code} <span className="font-normal text-sm text-muted-foreground">{t.customer_name}</span></p>
                <p className="text-[11px] text-muted-foreground">
                  Ambil {timeOf(t.created_at)}{t.done_at ? ` · selesai ${timeOf(t.done_at)}` : ''}{t.status === 'cancelled' ? ' · batal' : ''}
                </p>
              </div>
              {action?.(t)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ServiceSettings({ services }: { services: QueueService[] }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: '', code: '', description: '', color: 'blue' as ServiceColor });
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['sq-services'] });
    queryClient.invalidateQueries({ queryKey: ['sq-tickets'] });
  };
  const errorMessage = (e: any, fallback: string) => e?.response?.data?.message || fallback;

  const create = useMutation({
    mutationFn: async () => api.post('/service-queue/services', form),
    onSuccess: () => { toast.success('Layanan ditambahkan'); setForm({ name: '', code: '', description: '', color: 'blue' }); invalidate(); },
    onError: (e) => toast.error(errorMessage(e, 'Gagal menambah layanan')),
  });
  const update = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Partial<QueueService> }) => api.put(`/service-queue/services/${id}`, data),
    onSuccess: invalidate,
    onError: (e) => toast.error(errorMessage(e, 'Gagal menyimpan')),
  });
  const remove = useMutation({
    mutationFn: async (id: number) => api.delete(`/service-queue/services/${id}`),
    onSuccess: () => { toast.success('Layanan dihapus'); invalidate(); },
    onError: (e) => toast.error(errorMessage(e, 'Gagal menghapus')),
  });

  return (
    <div className="grid lg:grid-cols-[1fr_340px] gap-6">
      <div className="rounded-xl border bg-card divide-y">
        {services.map((s) => (
          <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <span className="w-10 h-10 rounded-lg flex items-center justify-center font-bold shrink-0" style={{ backgroundColor: colorOf(s.color).bg, color: colorOf(s.color).fg }}>{s.code}</span>
              <div className="min-w-0">
                <p className="font-medium truncate">{s.name}</p>
                <p className="text-xs text-muted-foreground truncate">{s.description || 'Nomor: ' + s.code + '-001, ' + s.code + '-002, ...'}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Select value={s.color} onValueChange={(v) => update.mutate({ id: s.id, data: { color: v as ServiceColor } })}>
                <SelectTrigger className="w-32 h-9" aria-label={`Warna ${s.name}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(SERVICE_COLORS) as ServiceColor[]).map((c) => (
                    <SelectItem key={c} value={c}><span className="flex items-center gap-2"><ServiceDot color={c} />{SERVICE_COLORS[c].label}</span></SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="flex items-center gap-1.5 text-xs">
                <Switch checked={s.is_active} onCheckedChange={(v) => update.mutate({ id: s.id, data: { is_active: v } })} aria-label={`Aktifkan ${s.name}`} />
                Aktif
              </label>
              <Button size="icon" variant="ghost" aria-label={`Hapus ${s.name}`} onClick={() => confirm(`Hapus layanan ${s.name}?`) && remove.mutate(s.id)}>
                <Trash2 className="w-4 h-4 text-destructive" />
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border bg-card p-4 space-y-3 h-fit">
        <p className="font-semibold">Tambah layanan / poli / loket</p>
        <div className="space-y-1.5">
          <Label htmlFor="svc-name">Nama</Label>
          <Input id="svc-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Mis. Poli Anak, Laboratorium" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="svc-code">Kode huruf</Label>
            <Input id="svc-code" maxLength={3} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase() })} placeholder="E" />
          </div>
          <div className="space-y-1.5">
            <Label>Warna</Label>
            <Select value={form.color} onValueChange={(v) => setForm({ ...form, color: v as ServiceColor })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(SERVICE_COLORS) as ServiceColor[]).map((c) => (
                  <SelectItem key={c} value={c}><span className="flex items-center gap-2"><ServiceDot color={c} />{SERVICE_COLORS[c].label}</span></SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-desc">Keterangan</Label>
          <Input id="svc-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Tampil di kiosk" />
        </div>
        <Button className="w-full" disabled={!form.name.trim() || !form.code || create.isPending} onClick={() => create.mutate()}>
          <Plus className="w-4 h-4 mr-2" />Tambah
        </Button>
      </div>
    </div>
  );
}
