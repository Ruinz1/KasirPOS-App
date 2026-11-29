import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';

/** Shift kasir — dipakai di halaman Kasir & Dashboard. */

export interface ShiftSlot {
  name: string;
  start: string; // "HH:MM"
}

export interface ShiftLiveData {
  total_transactions: number;
  paid_transactions?: number;
  total_revenue: number;
  cash_sales: number;
  cash_change: number;
  qris_sales: number;
  card_sales: number;
  paylater_sales: number;
  shopping_expenses: number;
  expected_cash: number;
}

export interface CashierShiftRow {
  id: number;
  user_id: number;
  user?: { id: number; name: string };
  shift_label?: string | null;
  opened_at: string;
  closed_at?: string | null;
  opening_cash: number | string;
  closing_cash?: number | string | null;
  cash_taken?: number | string | null;
  expected_cash?: number | string | null;
  discrepancy?: number | string | null;
  cash_sales?: number | string | null;
  qris_sales?: number | string | null;
  card_sales?: number | string | null;
  total_transactions?: number | null;
  total_revenue?: number | string | null;
  notes_open?: string | null;
  notes_close?: string | null;
  status: 'open' | 'closed';
  ledger?: boolean;
}

export interface CashExpense {
  id: number;
  item_name: string;
  quantity: number | string;
  unit: string;
  total_price: number | string;
  notes?: string | null;
  created_at: string;
}

export interface ShiftStatus {
  shift: CashierShiftRow | null;
  live_data: ShiftLiveData | null;
  require_shift: boolean;
  schedule: ShiftSlot[];
  current_slot: ShiftSlot | null;
  /** Jam kasir boleh membuka shift pertama hari ini (owner bebas). */
  open_window: { start: string; end: string } | null;
  can_open: { allowed: boolean; message: string | null };
  /** Permintaan izin buka shift ke owner (30 menit terakhir). */
  open_request: null | { requested_at: string; granted: boolean };
  /** Hanya untuk owner / pengelola toko. */
  notify_settings: null | { owner_whatsapp: string | null; shift_alert_threshold: number; wa_ready: boolean };
  changeover: null | {
    due: boolean;
    reason: 'schedule' | 'stale';
    message: string;
    next_label: string;
    due_at: string;
  };
  store_open_shift: null | {
    id: number;
    user?: { id: number; name: string };
    shift_label?: string | null;
    opened_at: string;
    // hanya untuk owner / pemegang akses laporan
    opening_cash?: number;
    expected_cash?: number;
    cash_sales?: number;
    qris_sales?: number;
    card_sales?: number;
    total_transactions?: number;
    changeover?: ShiftStatus['changeover'];
  };
  suggested_opening_cash: number | null;
  last_closed_shift: null | { id: number; user?: { name: string }; shift_label?: string | null; closed_at: string; closing_cash: number; cash_taken: number };
  expenses: CashExpense[];
}

export const SHIFT_QUERY_KEY = ['cashier-shift', 'active'];

/** Status shift kasir untuk user login (dipoll tiap 30 detik). */
export function useShift(enabled = true) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const query = useQuery<ShiftStatus>({
    queryKey: SHIFT_QUERY_KEY,
    queryFn: async () => (await api.get('/cashier-shifts/active')).data,
    enabled: enabled && !!user?.store_id,
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
  return { ...query, refresh: () => qc.invalidateQueries({ queryKey: SHIFT_QUERY_KEY }) };
}

export const num = (v: unknown) => Number(v ?? 0) || 0;

export const fmtTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-';

export const fmtDateTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-';

/** Pecahan uang untuk membantu menghitung isi laci. */
export const DENOMINATIONS = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500];
