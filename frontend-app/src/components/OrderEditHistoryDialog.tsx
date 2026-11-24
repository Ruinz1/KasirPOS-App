import { useQuery } from '@tanstack/react-query';
import { ArrowRight, History, MinusCircle, Pencil, PlusCircle, Tag } from 'lucide-react';
import api from '@/lib/api';
import { formatCurrency } from '@/utils/calculations';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';

interface EditChange {
  type: 'added' | 'removed' | 'quantity' | 'price' | 'note' | 'field';
  label: string;
  before: string | number;
  after: string | number;
  price?: number;
}

interface OrderEditRow {
  id: number;
  user_name?: string | null;
  source?: string | null;
  reason?: string | null;
  changes: EditChange[];
  total_before: number;
  total_after: number;
  payment_status_before?: string | null;
  created_at: string;
}

interface EditsResponse {
  order: { id: number; daily_number: number; customer_name?: string | null; total: number; edit_count: number; created_at: string };
  edits: OrderEditRow[];
  sources: Record<string, string>;
}

/** Penanda kecil "Diedit n×" — klik untuk melihat rinciannya. */
export function EditedBadge({ count, onClick }: { count?: number | null; onClick: () => void }) {
  if (!count) return null;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-warning/15 text-warning border border-warning/30 hover:bg-warning/25 whitespace-nowrap"
      title="Bon ini sudah diedit — klik untuk melihat perubahannya"
    >
      <Pencil className="w-3 h-3" /> Diedit {count}×
    </button>
  );
}

const CHANGE_META: Record<EditChange['type'], { icon: any; className: string; verb: string }> = {
  added: { icon: PlusCircle, className: 'text-success', verb: 'Ditambah' },
  removed: { icon: MinusCircle, className: 'text-destructive', verb: 'Dihapus' },
  quantity: { icon: Pencil, className: 'text-primary', verb: 'Jumlah' },
  price: { icon: Tag, className: 'text-warning', verb: 'Harga' },
  note: { icon: Pencil, className: 'text-primary', verb: 'Catatan' },
  field: { icon: Pencil, className: 'text-muted-foreground', verb: '' },
};

function ChangeLine({ change }: { change: EditChange }) {
  const meta = CHANGE_META[change.type] ?? CHANGE_META.field;
  const Icon = meta.icon;
  const money = (v: string | number) => formatCurrency(Number(v));

  let detail: React.ReactNode;
  switch (change.type) {
    case 'added':
      detail = <>{change.after}× {change.label}{change.price ? <span className="text-muted-foreground"> @ {money(change.price)}</span> : null}</>;
      break;
    case 'removed':
      detail = <span className="line-through">{change.before}× {change.label}</span>;
      break;
    case 'quantity':
      detail = <>{change.label}: <b>{change.before}</b> <ArrowRight className="inline w-3 h-3" /> <b>{change.after}</b></>;
      break;
    case 'price':
      detail = <>{change.label}: {money(change.before)} <ArrowRight className="inline w-3 h-3" /> <b>{money(change.after)}</b></>;
      break;
    case 'note':
      detail = <>{change.label}: <span className="text-muted-foreground">{String(change.before)}</span> <ArrowRight className="inline w-3 h-3" /> <b>{String(change.after)}</b></>;
      break;
    default:
      detail = <>{change.label}: <span className="text-muted-foreground">{typeof change.before === 'number' && change.label === 'Total' ? money(change.before) : String(change.before)}</span> <ArrowRight className="inline w-3 h-3" /> <b>{typeof change.after === 'number' && change.label === 'Total' ? money(change.after) : String(change.after)}</b></>;
  }

  return (
    <li className="flex items-start gap-2 text-sm">
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${meta.className}`} aria-hidden />
      <span>
        {meta.verb && <span className={`font-medium ${meta.className}`}>{meta.verb}: </span>}
        {detail}
      </span>
    </li>
  );
}

/**
 * Riwayat edit satu bon: siapa, kapan, dari mana, alasannya, dan apa yang berubah.
 */
export function OrderEditHistoryDialog({ orderId, onOpenChange }: { orderId: number | null; onOpenChange: (open: boolean) => void }) {
  const { data, isLoading } = useQuery<EditsResponse>({
    queryKey: ['order-edits', orderId],
    queryFn: async () => (await api.get(`/orders/${orderId}/edits`)).data,
    enabled: !!orderId,
  });

  return (
    <Dialog open={!!orderId} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><History className="w-5 h-5 text-warning" />Riwayat Edit Bon</DialogTitle>
          <DialogDescription>
            {data ? `#${data.order.daily_number} · ${data.order.customer_name || 'Pelanggan'} · dibuat ${new Date(data.order.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Memuat...'}
          </DialogDescription>
        </DialogHeader>

        {isLoading || !data ? (
          <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
        ) : data.edits.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">Bon ini belum pernah diedit.</p>
        ) : (
          <ol className="space-y-4">
            {data.edits.map((edit, i) => {
              const diff = edit.total_after - edit.total_before;
              return (
                <li key={edit.id} className="rounded-xl border p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-sm">Edit ke-{data.edits.length - i}</p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(edit.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                        {' · '}{edit.user_name || 'Tidak diketahui'}
                        {edit.source && ` · ${data.sources[edit.source] ?? edit.source}`}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs text-muted-foreground tabular-nums">{formatCurrency(edit.total_before)} → {formatCurrency(edit.total_after)}</p>
                      {diff !== 0 && (
                        <p className={`text-sm font-semibold tabular-nums ${diff > 0 ? 'text-success' : 'text-destructive'}`}>
                          {diff > 0 ? '+' : ''}{formatCurrency(diff)}
                        </p>
                      )}
                    </div>
                  </div>
                  {edit.reason && (
                    <p className="text-sm rounded-lg bg-secondary/60 px-3 py-2"><span className="text-muted-foreground">Alasan:</span> {edit.reason}</p>
                  )}
                  <ul className="space-y-1.5">
                    {edit.changes.map((c, idx) => <ChangeLine key={idx} change={c} />)}
                  </ul>
                  {edit.payment_status_before === 'paid' && (
                    <p className="text-[11px] text-warning">Diedit setelah bon lunas</p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
