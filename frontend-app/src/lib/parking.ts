/** Parkir yang ikut ditagih di bon (input langsung dari kasir). */

export type VehicleType = 'motor' | 'mobil';

export interface ParkingVehicle {
  vehicle_type: VehicleType;
  /** Ojol (Grab/Gojek): tercatat tapi gratis. */
  is_ojol?: boolean;
  plate_number?: string;
}

export interface OrderParkingTicket {
  id: number;
  ticket_number: string;
  vehicle_type: VehicleType;
  is_ojol?: boolean;
  plate_number?: string | null;
  fee: number;
  status: 'active' | 'checked_out';
}

export interface ParkingFees {
  motor: number;
  mobil: number;
}

export const vehicleFee = (v: ParkingVehicle, fees: ParkingFees) =>
  v.is_ojol ? 0 : v.vehicle_type === 'mobil' ? fees.mobil : fees.motor;

export const parkingTotal = (vehicles: ParkingVehicle[], fees: ParkingFees) =>
  vehicles.reduce((sum, v) => sum + vehicleFee(v, fees), 0);

export const vehicleKind = (v: { vehicle_type: VehicleType; is_ojol?: boolean | null }): 'motor' | 'mobil' | 'ojol' =>
  v.is_ojol ? 'ojol' : v.vehicle_type;

export const VEHICLE_LABEL: Record<'motor' | 'mobil' | 'ojol', string> = {
  motor: 'Motor',
  mobil: 'Mobil',
  ojol: 'Ojol',
};

/**
 * Ringkas daftar kendaraan per jenis untuk struk & daftar pesanan,
 * mis. [{ kind: 'motor', count: 2, fee: 4000 }, { kind: 'ojol', count: 1, fee: 0 }].
 */
export function summarizeVehicles(list: { vehicle_type: VehicleType; is_ojol?: boolean | null; fee?: number }[], fees?: ParkingFees) {
  const out: { kind: 'motor' | 'mobil' | 'ojol'; count: number; fee: number }[] = [];
  for (const v of list) {
    const kind = vehicleKind(v);
    const fee = v.fee ?? (fees ? vehicleFee(v as ParkingVehicle, fees) : 0);
    const row = out.find((r) => r.kind === kind);
    if (row) {
      row.count += 1;
      row.fee += fee;
    } else {
      out.push({ kind, count: 1, fee });
    }
  }
  const order = { motor: 0, mobil: 1, ojol: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]);
}

export const summarizeVehiclesText = (list: Parameters<typeof summarizeVehicles>[0]) =>
  summarizeVehicles(list).map((r) => `${r.count} ${VEHICLE_LABEL[r.kind]}`).join(' · ');
