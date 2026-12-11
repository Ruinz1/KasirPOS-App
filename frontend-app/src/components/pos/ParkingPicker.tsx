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
        className="w-full flex items-center justify-between gap-2 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-secondary/50"
      >
        <span className="flex items-center gap-1.5"><SquareParking className="w-3.5 h-3.5" />Bawa kendaraan? Tambah parkir</span>
        <Plus className="w-3.5 h-3.5" />
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-background px-2.5 py-2 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold">
          <SquareParking className="w-3.5 h-3.5 text-primary" />Parkir
        </span>
        <span className="flex items-center gap-1.5">
          {total > 0 && <span className="text-xs font-semibold">{formatCurrency(total)}</span>}
          <button
            type="button"
            onClick={() => { if (value.length > 0) onChange([]); setOpen(false); }}
            title={value.length > 0 ? 'Hapus parkir dari bon ini' : 'Tutup'}
            className="p-0.5 rounded hover:bg-secondary text-muted-foreground"
            aria-label="Tutup parkir"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </span>
      </div>

      {/* Satu baris per jenis kendaraan: hemat tempat, tetap jelas. */}
      <div className="space-y-1">
        {KINDS.map(({ kind, icon: Icon, hint }) => {
          const n = count(kind);
          return (
            <div
              key={kind}
              className={`flex items-center gap-2 rounded-md px-1.5 py-0.5 ${n > 0 ? 'bg-primary/10' : ''}`}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 ${n > 0 ? 'text-primary' : 'text-muted-foreground'}`} />
              <span className="flex-1 min-w-0 text-xs truncate">
                <span className={n > 0 ? 'font-semibold' : ''}>{VEHICLE_LABEL[kind]}</span>
                <span className="text-muted-foreground"> · {hint(fees)}</span>
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button type="button" onClick={() => remove(kind)} disabled={n === 0}
                  className="h-6 w-6 rounded border border-border flex items-center justify-center disabled:opacity-30 hover:bg-secondary"
                  aria-label={`Kurangi ${VEHICLE_LABEL[kind]}`}>
                  <Minus className="w-3 h-3" />
                </button>
                <span className={`w-5 text-center text-xs font-bold tabular-nums ${n > 0 ? '' : 'text-muted-foreground'}`}>{n}</span>
                <button type="button" onClick={() => add(kind)}
                  className="h-6 w-6 rounded border border-border flex items-center justify-center hover:bg-secondary"
                  aria-label={`Tambah ${VEHICLE_LABEL[kind]}`}>
                  <Plus className="w-3 h-3" />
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
