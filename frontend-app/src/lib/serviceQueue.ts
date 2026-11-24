/**
 * Antrian layanan (apotek/klinik, jasa): tipe data, warna layanan,
 * pengumuman suara, dan cetak tiket nomor antrian.
 */

export type TicketStatus = 'waiting' | 'called' | 'serving' | 'done' | 'skipped' | 'cancelled';
export type ServiceColor = 'blue' | 'green' | 'orange' | 'violet' | 'red' | 'aqua' | 'yellow' | 'magenta';

export interface QueueService {
  id: number;
  name: string;
  code: string;
  description?: string | null;
  color: ServiceColor;
  is_active: boolean;
  sort_order: number;
}

export interface QueueTicket {
  id: number;
  queue_service_id: number;
  queue_date: string;
  number: number;
  code: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  notes?: string | null;
  status: TicketStatus;
  counter?: string | null;
  call_count: number;
  called_at?: string | null;
  served_at?: string | null;
  done_at?: string | null;
  created_at: string;
  service?: Pick<QueueService, 'id' | 'name' | 'code' | 'color'>;
  transferred_from?: { id: number; code: string } | null;
}

export interface ServiceStats {
  service_id: number;
  total: number;
  waiting: number;
  called: number;
  serving: number;
  done: number;
  skipped: number;
  avg_wait_minutes: number | null;
  avg_service_minutes: number | null;
}

export interface DisplayData {
  store: { id: number; name: string; business_type: string; logo?: string | null };
  board: Array<{
    service: Pick<QueueService, 'id' | 'name' | 'code' | 'color' | 'description'>;
    current: { id: number; code: string; counter?: string | null; status: TicketStatus; customer_name?: string | null } | null;
    next: string[];
    waiting: number;
    done: number;
  }>;
  recent_calls: Array<{ id: number; code: string; counter?: string | null; service_name?: string | null; call_count: number; called_at: string }>;
  server_time: string;
}

/** Warna aksen layanan (palet kategorikal yang sama dengan grafik) + warna teks di atasnya. */
export const SERVICE_COLORS: Record<ServiceColor, { bg: string; fg: string; label: string }> = {
  blue: { bg: '#2a78d6', fg: '#ffffff', label: 'Biru' },
  green: { bg: '#008300', fg: '#ffffff', label: 'Hijau' },
  orange: { bg: '#eb6834', fg: '#0b0b0b', label: 'Oranye' },
  violet: { bg: '#6250d6', fg: '#ffffff', label: 'Ungu' },
  red: { bg: '#e34948', fg: '#ffffff', label: 'Merah' },
  aqua: { bg: '#1baf7a', fg: '#0b0b0b', label: 'Toska' },
  yellow: { bg: '#eda100', fg: '#0b0b0b', label: 'Kuning' },
  magenta: { bg: '#e87ba4', fg: '#0b0b0b', label: 'Merah muda' },
};
export const colorOf = (c?: string | null) => SERVICE_COLORS[(c as ServiceColor) ?? 'blue'] ?? SERVICE_COLORS.blue;

export const STATUS_META: Record<TicketStatus, { label: string; className: string }> = {
  waiting: { label: 'Menunggu', className: 'bg-secondary text-foreground border-border' },
  called: { label: 'Dipanggil', className: 'bg-primary/10 text-primary border-primary/30' },
  serving: { label: 'Dilayani', className: 'bg-success/10 text-success border-success/30' },
  done: { label: 'Selesai', className: 'bg-muted text-muted-foreground border-border' },
  skipped: { label: 'Dilewati', className: 'bg-warning/10 text-warning border-warning/30' },
  cancelled: { label: 'Batal', className: 'bg-destructive/10 text-destructive border-destructive/30' },
};

/** Label menu antrian sesuai jenis usaha. */
export function serviceQueueLabel(businessType?: string) {
  if (businessType === 'apotek') return 'Antrian Pasien';
  return 'Antrian Pelanggan';
}

export const timeOf = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-';

export function minutesSince(iso?: string | null) {
  if (!iso) return null;
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
}

// ─── Suara panggilan ────────────────────────────────────────────────────────
let audioCtx: AudioContext | null = null;

/** Harus dipanggil dari klik pengguna sekali agar browser mengizinkan suara. */
export function unlockAudio() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = audioCtx ?? new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    // "Pancing" speechSynthesis agar daftar suara termuat
    window.speechSynthesis?.getVoices();
  } catch {
    /* perangkat tanpa audio */
  }
}

function chime(): Promise<void> {
  return new Promise((resolve) => {
    if (!audioCtx) return resolve();
    const notes = [880, 660];
    notes.forEach((freq, i) => {
      const osc = audioCtx!.createOscillator();
      const gain = audioCtx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = audioCtx!.currentTime + i * 0.35;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.35, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
      osc.connect(gain).connect(audioCtx!.destination);
      osc.start(start);
      osc.stop(start + 0.65);
    });
    setTimeout(resolve, 1000);
  });
}

/** "A-012" -> "A, 12" agar dibaca "A, dua belas" oleh suara bahasa Indonesia. */
export function spokenCode(code: string) {
  const [prefix, num] = code.split('-');
  return `${prefix.split('').join(' ')}, ${parseInt(num ?? '0', 10)}`;
}

export async function announce(code: string, destination?: string | null) {
  await chime();
  const synth = window.speechSynthesis;
  if (!synth) return;
  const text = `Nomor antrian, ${spokenCode(code)}. Silakan menuju ${destination || 'loket'}.`;
  await new Promise<void>((resolve) => {
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'id-ID';
    utter.rate = 0.9;
    const voice = synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith('id'));
    if (voice) utter.voice = voice;
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    synth.speak(utter);
    setTimeout(resolve, 9000); // pengaman bila onend tidak terpanggil
  });
}

// ─── Cetak tiket ────────────────────────────────────────────────────────────
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function printTicket(ticket: QueueTicket, opts: { storeName?: string; serviceName?: string; waitingAhead?: number }) {
  const win = window.open('', '_blank', 'width=320,height=480');
  if (!win) return false;
  const when = new Date(ticket.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(ticket.code)}</title>
<style>
  @page { size: 58mm auto; margin: 4mm; }
  body { font-family: Arial, sans-serif; text-align: center; margin: 0; color: #000; }
  .store { font-weight: 700; font-size: 14px; }
  .svc { font-size: 13px; margin-top: 6px; }
  .code { font-size: 44px; font-weight: 800; letter-spacing: 1px; margin: 8px 0; }
  .meta { font-size: 11px; }
  hr { border: 0; border-top: 1px dashed #000; margin: 8px 0; }
</style></head><body>
  <div class="store">${escapeHtml(opts.storeName ?? '')}</div>
  <div class="svc">${escapeHtml(opts.serviceName ?? ticket.service?.name ?? '')}</div>
  <div class="code">${escapeHtml(ticket.code)}</div>
  ${ticket.customer_name ? `<div class="meta">${escapeHtml(ticket.customer_name)}</div>` : ''}
  <hr>
  <div class="meta">${escapeHtml(when)}</div>
  ${opts.waitingAhead !== undefined ? `<div class="meta">${opts.waitingAhead} antrian di depan Anda</div>` : ''}
  <div class="meta" style="margin-top:6px">Mohon menunggu nomor Anda dipanggil</div>
  <script>window.onload = function () { window.print(); setTimeout(function () { window.close(); }, 300); };</script>
</body></html>`);
  win.document.close();
  return true;
}
