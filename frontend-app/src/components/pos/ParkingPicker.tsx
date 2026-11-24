import { useState } from 'react';
import { Bike, Car, ChevronDown, ChevronUp, Minus, Plus, SquareParking, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { formatCurrency } from '@/utils/calculations';
import { type ParkingFees, type ParkingVehicle, parkingTotal, vehicleFee, vehicleKind, VEHICLE_LABEL } from '@/lib/parking';

type Kind = 'motor' | 'mobil' | 'ojol';

const KINDS: { kind: Kind; icon: typeof Bike; hint: (f: ParkingFees) => string }[] = [
  { kind: 'motor', icon: Bike, hint: (f) => formatCurrency(f.motor) },
  { kind: 'mobil', icon: Car, hint: (f) => formatCurrency(f.mobil) },
  { kind: 'ojol', icon: Bike, hint: () => 'Gratis' },
];

const toVehicle = (kind: Kind): ParkingVehicle =>
  kind === 'ojol' ? { vehicle_type: 'motor', is_ojol: true } : { vehicle_type: kind };

/**
 * Pilih kendaraan pelanggan langsung di kasir. 1 meja bisa beberapa kendaraan;
 * biayanya ikut ditagih di bon (tanpa pajak). Ojol (Grab/Gojek) tercatat gratis.
 */
export function ParkingPicker({
  value,
  onChange,
  fees,
  defaultOpen = false,
}: {
  value: ParkingVehicle[];
  onChange: (v: ParkingVehicle[]) => void;
  fees: ParkingFees;
  defaultOpen?: boolean;
}) {
  const [showPlates, setShowPlates] = useState(false);
  const [open, setOpen] = useState(defaultOpen);
  const count = (k: Kind) => value.filter((v) => vehicleKind(v) === k).length;
  const total = parkingTotal(value, fees);

  const add = (k: Kind) => onChange([...value, toVehicle(k)]);
  const remove = (k: Kind) => {
    const idx = value.map(vehicleKind).lastIndexOf(k);
    if (idx >= 0) onChange(value.filter((_, i) => i !== idx));
  };

  if (!open && value.length === 0) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-between gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground hover:bg-secondary/50"
      >
        <span className="flex items-center gap-2"><SquareParking className="w-4 h-4" />Bawa kendaraan? Tambah parkir</span>
        <Plus className="w-4 h-4" />
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-background p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <SquareParking className="w-4 h-4 text-primary" />Parkir
        </span>
        <span className="flex items-center gap-2">
          {value.length > 0 && <span className="text-sm font-semibold">{formatCurrency(total)}</span>}
          {value.length === 0 && (
            <button type="button" onClick={() => setOpen(false)} className="p-1 rounded hover:bg-secondary" aria-label="Tutup parkir">
              <X className="w-4 h-4" />
            </button>
          )}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {KINDS.map(({ kind, icon: Icon, hint }) => {
          const n = count(kind);
          return (
            <div key={kind} className={`rounded-lg border p-1.5 text-center ${n > 0 ? 'border-primary bg-primary/5' : 'border-border'}`}>
              <div className="flex items-center justify-center gap-1 text-xs font-medium">
                <Icon className="w-3.5 h-3.5" />{VEHICLE_LABEL[kind]}
              </div>
              <div className="text-[10px] text-muted-foreground">{hint(fees)}</div>
              <div className="mt-1 flex items-center justify-between">
                <button type="button" onClick={() => remove(kind)} disabled={n === 0}
                  className="h-7 w-7 rounded-md border border-border flex items-center justify-center disabled:opacity-30 hover:bg-secondary"
                  aria-label={`Kurangi ${VEHICLE_LABEL[kind]}`}>
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="text-sm font-bold tabular-nums">{n}</span>
                <button type="button" onClick={() => add(kind)}
                  className="h-7 w-7 rounded-md border border-border flex items-center justify-center hover:bg-secondary"
                  aria-label={`Tambah ${VEHICLE_LABEL[kind]}`}>
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {value.length > 0 && (
        <>
          <button type="button" onClick={() => setShowPlates(!showPlates)}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            {showPlates ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            Plat nomor (opsional)
          </button>
          {showPlates && (
            <div className="space-y-1.5">
              {value.map((v, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-xs">
                    {VEHICLE_LABEL[vehicleKind(v)]} {value.slice(0, i + 1).filter((x) => vehicleKind(x) === vehicleKind(v)).length}
                  </span>
                  <Input className="h-8 text-xs uppercase" placeholder="DD 1234 AB" maxLength={20}
                    value={v.plate_number ?? ''}
                    onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, plate_number: e.target.value } : x)))} />
                  <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">
                    {vehicleFee(v, fees) ? formatCurrency(vehicleFee(v, fees)) : 'Gratis'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
