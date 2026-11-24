import { useEffect, useState } from 'react';
import { Bike, Car, Loader2, SquareParking, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatCurrency } from '@/utils/calculations';
import { ParkingPicker } from '@/components/pos/ParkingPicker';
import { type OrderParkingTicket, type ParkingFees, type ParkingVehicle, parkingTotal, vehicleKind, VEHICLE_LABEL } from '@/lib/parking';

/**
 * Tambah / hapus kendaraan pada bon yang belum lunas — mis. teman menyusul
 * ke meja yang sama. Biaya parkirnya langsung ikut ditagih di bon.
 */
export function OrderParkingDialog({
  order,
  fees,
  onOpenChange,
  onChanged,
}: {
  order: { id: number; daily_number?: number; parking_tickets?: OrderParkingTicket[]; payment_status?: string } | null;
  fees: ParkingFees;
  onOpenChange: (open: boolean) => void;
  onChanged: (order: any) => void;
}) {
  const [tickets, setTickets] = useState<OrderParkingTicket[]>([]);
  const [draft, setDraft] = useState<ParkingVehicle[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTickets(order?.parking_tickets ?? []);
    setDraft([]);
  }, [order?.id]);

  const save = async () => {
    if (!order || draft.length === 0) return;
    setSaving(true);
    try {
      const { data } = await api.post(`/orders/${order.id}/parking`, { vehicles: draft });
      setTickets(data.parking_tickets ?? []);
      setDraft([]);
      toast.success(`Parkir ditambahkan ke bon (${formatCurrency(parkingTotal(draft, fees))})`);
      onChanged(data);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menambah parkir');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: OrderParkingTicket) => {
    if (!order) return;
    try {
      const { data } = await api.delete(`/orders/${order.id}/parking/${t.id}`);
      setTickets(data.parking_tickets ?? []);
      onChanged(data);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menghapus kendaraan');
    }
  };

  return (
    <Dialog open={!!order} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SquareParking className="w-5 h-5 text-primary" />Parkir Bon #{order?.daily_number}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {tickets.length > 0 ? (
            <div className="space-y-1.5">
              {tickets.map((t) => {
                const kind = vehicleKind(t);
                const Icon = kind === 'mobil' ? Car : Bike;
                return (
                  <div key={t.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="font-mono text-xs">#{t.ticket_number}</span>
                    <span className="font-medium">{VEHICLE_LABEL[kind]}</span>
                    {t.plate_number && <span className="text-xs text-muted-foreground">{t.plate_number}</span>}
                    <span className="ml-auto">{t.fee ? formatCurrency(t.fee) : 'Gratis'}</span>
                    {order?.payment_status !== 'paid' && (
                      <button onClick={() => remove(t)} className="p-1 rounded hover:bg-destructive/10 text-destructive" aria-label="Hapus kendaraan">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Belum ada kendaraan di bon ini.</p>
          )}

          {order?.payment_status !== 'paid' ? (
            <>
              <ParkingPicker value={draft} onChange={setDraft} fees={fees} defaultOpen />
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>Tutup</Button>
                <Button onClick={save} disabled={saving || draft.length === 0}>
                  {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  Tambah {draft.length > 0 ? `${draft.length} kendaraan` : ''}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Bon sudah lunas — kendaraan baru dicetak lewat menu Parkir.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
