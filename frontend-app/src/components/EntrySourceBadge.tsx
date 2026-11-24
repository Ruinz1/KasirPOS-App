import { CloudOff, NotebookPen } from 'lucide-react';

export type EntrySource = 'system' | 'offline' | 'manual';

export interface EntrySourceOrder {
  entry_source?: EntrySource | null;
  created_at: string;
  entered_at?: string | null;
  manual_reference?: string | null;
  manual_reason?: string | null;
}

export const ENTRY_SOURCE_LABEL: Record<EntrySource, string> = {
  system: 'Sistem',
  offline: 'Offline',
  manual: 'Input Manual',
};

const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-';

/** Rincian sumber bon dalam satu kalimat (untuk tooltip & detail). */
export function entrySourceDetail(order: EntrySourceOrder): string {
  if (order.entry_source === 'manual') {
    return [
      `Dicatat manual (jam asli ${fmt(order.created_at)})`,
      `diinput ke sistem ${fmt(order.entered_at)}`,
      order.manual_reference ? `bon kertas ${order.manual_reference}` : null,
      order.manual_reason ? `alasan: ${order.manual_reason}` : null,
    ].filter(Boolean).join(' · ');
  }
  if (order.entry_source === 'offline') {
    return `Dibuat saat offline ${fmt(order.created_at)} · masuk ke server ${fmt(order.entered_at)}`;
  }
  return 'Dibuat langsung di sistem';
}

/**
 * Penanda bon yang tidak dibuat langsung di sistem:
 *  - Offline      : dibuat saat internet putus, terkirim otomatis kemudian.
 *  - Input Manual : dicatat di kertas saat sistem down, diinput belakangan.
 * Bon normal (sistem) tidak diberi penanda.
 */
export function EntrySourceBadge({ order, showReference = true }: { order: EntrySourceOrder; showReference?: boolean }) {
  if (!order.entry_source || order.entry_source === 'system') return null;
  const manual = order.entry_source === 'manual';
  const Icon = manual ? NotebookPen : CloudOff;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${manual
        ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/30'
        : 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30'}`}
      title={entrySourceDetail(order)}
    >
      <Icon className="w-3 h-3" aria-hidden />
      {ENTRY_SOURCE_LABEL[order.entry_source]}
      {manual && showReference && order.manual_reference ? ` · ${order.manual_reference}` : ''}
    </span>
  );
}
