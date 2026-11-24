import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, Boxes, CalendarX, ChevronRight, CircleDashed,
  ClipboardList, DollarSign, Moon, Search, ShoppingBag, Store as StoreIcon, Utensils,
} from 'lucide-react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { MainLayout } from '@/components/layout/MainLayout';
import { formatCurrency } from '@/utils/calculations';
import { BUSINESS_TYPE_ICON, BusinessType } from '@/lib/business';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';

// ─── Tipe data ───────────────────────────────────────────────────────────────
type ActivityStatus = 'aktif' | 'sepi' | 'tidak_aktif' | 'belum_transaksi';

interface StoreRow {
  id: number;
  name: string;
  location?: string | null;
  business_type: BusinessType;
  business_type_label: string;
  owner_name?: string | null;
  employees: number;
  orders_today: number;
  revenue_today: number;
  orders_month: number;
  revenue_month: number;
  profit_month: number;
  revenue_prev_month: number;
  growth: number | null;
  daily_target: number;
  target_progress: number | null;
  last_order_at: string | null;
  activity: ActivityStatus;
  idle_days: number | null;
}

interface TypeRow {
  key: BusinessType;
  label: string;
  stores: number;
  active_today: number;
  revenue_today: number;
  revenue_month: number;
  orders_month: number;
}

interface Overview {
  summary: {
    total_stores: number; total_owners: number; total_employees: number; active_today: number; inactive: number;
    new_this_month: number; orders_today: number; revenue_today: number; orders_month: number; revenue_month: number;
    profit_month: number; revenue_prev_month: number; growth: number | null;
  };
  by_type: TypeRow[];
  trend: Array<{ date: string; total: number; orders: number } & Record<BusinessType, number>>;
  stores: StoreRow[];
}

// ─── Warna per jenis usaha (palet kategorikal tervalidasi, urutan tetap) ────
// Warna mengikuti jenis usaha, bukan peringkat — filter tidak mengecat ulang.
const TYPE_ORDER: BusinessType[] = ['fnb', 'retail', 'apotek', 'jasa', 'lainnya'];
const TYPE_COLOR_LIGHT: Record<BusinessType, string> = {
  fnb: '#2a78d6', retail: '#eb6834', apotek: '#1baf7a', jasa: '#eda100', lainnya: '#e87ba4',
};
const TYPE_COLOR_DARK: Record<BusinessType, string> = {
  fnb: '#3987e5', retail: '#d95926', apotek: '#199e70', jasa: '#c98500', lainnya: '#d55181',
};
function useTypeColors() {
  const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  return isDark ? TYPE_COLOR_DARK : TYPE_COLOR_LIGHT;
}

const ACTIVITY_META: Record<ActivityStatus, { label: string; className: string; icon: any }> = {
  aktif: { label: 'Aktif', className: 'bg-success/10 text-success border-success/30', icon: Activity },
  sepi: { label: 'Sepi', className: 'bg-warning/10 text-warning border-warning/30', icon: Moon },
  tidak_aktif: { label: 'Tidak aktif', className: 'bg-destructive/10 text-destructive border-destructive/30', icon: AlertTriangle },
  belum_transaksi: { label: 'Belum transaksi', className: 'bg-muted text-muted-foreground border-border', icon: CircleDashed },
};

const compactRupiah = (v: number) => {
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1).replace('.0', '')} M`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace('.0', '')} jt`;
  if (v >= 1_000) return `${Math.round(v / 1_000)} rb`;
  return String(Math.round(v));
};
const shortDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });

function Growth({ value, suffix = 'vs bln lalu' }: { value: number | null; suffix?: string }) {
  if (value === null) return <span className="text-xs text-muted-foreground">Belum ada pembanding</span>;
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${up ? 'text-success' : 'text-destructive'}`}>
      <Icon className="w-3.5 h-3.5" />{Math.abs(value)}%<span className="text-muted-foreground font-normal ml-1">{suffix}</span>
    </span>
  );
}

function Kpi({ title, value, sub, icon: Icon }: { title: string; value: string; sub?: React.ReactNode; icon: any }) {
  return (
    <div className="stat-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground font-medium">{title}</p>
          <p className="text-2xl font-bold mt-1 font-display tabular-nums truncate">{value}</p>
          {sub && <div className="mt-1">{sub}</div>}
        </div>
        <div className="p-2.5 rounded-xl bg-primary/10 text-primary shrink-0"><Icon className="w-5 h-5" /></div>
      </div>
    </div>
  );
}

function ChartTooltip({ active, payload, label, colors }: any) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p: any) => p.value > 0);
  const total = payload.reduce((s: number, p: any) => s + (p.value || 0), 0);
  return (
    <div className="rounded-lg border bg-popover text-popover-foreground shadow-lg px-3 py-2 text-xs min-w-[160px]">
      <p className="font-semibold mb-1">{shortDate(label)}</p>
      {rows.length === 0 && <p className="text-muted-foreground">Tidak ada transaksi</p>}
      {rows.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: colors?.[p.dataKey] ?? p.color }} />
            {p.name}
          </span>
          <span className="tabular-nums">{formatCurrency(p.value)}</span>
        </div>
      ))}
      {rows.length > 1 && (
        <div className="flex justify-between gap-3 border-t mt-1 pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{formatCurrency(total)}</span></div>
      )}
    </div>
  );
}

// ─── Dashboard utama ─────────────────────────────────────────────────────────
export function AdminDashboard() {
  const { user } = useAuth();
  const colors = useTypeColors();
  const [typeFilter, setTypeFilter] = useState<BusinessType | 'all'>('all');
  const [days, setDays] = useState<'7' | '14' | '30'>('14');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'revenue_month' | 'revenue_today' | 'growth' | 'idle'>('revenue_month');
  const [detailId, setDetailId] = useState<number | null>(null);

  // Data semua jenis (untuk kartu per jenis) — tidak ikut filter agar kartu tetap lengkap
  const { data, isLoading } = useQuery<Overview>({
    queryKey: ['admin-dashboard', days],
    queryFn: async () => (await api.get('/admin/dashboard', { params: { days } })).data,
    placeholderData: keepPreviousData,
    refetchInterval: 1000 * 60 * 2,
  });

  const stores = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (data?.stores ?? []).filter((s) =>
      (typeFilter === 'all' || s.business_type === typeFilter) &&
      (!q || s.name.toLowerCase().includes(q) || (s.owner_name ?? '').toLowerCase().includes(q))
    );
    const idle = (s: StoreRow) => (s.idle_days ?? 9999);
    return [...rows].sort((a, b) => {
      if (sort === 'growth') return (b.growth ?? -Infinity) - (a.growth ?? -Infinity);
      if (sort === 'idle') return idle(b) - idle(a);
      return b[sort] - a[sort];
    });
  }, [data, typeFilter, search, sort]);

  // Ringkasan mengikuti filter jenis usaha
  const scoped = useMemo(() => {
    const rows = (data?.stores ?? []).filter((s) => typeFilter === 'all' || s.business_type === typeFilter);
    const month = rows.reduce((t, s) => t + s.revenue_month, 0);
    const prev = rows.reduce((t, s) => t + s.revenue_prev_month, 0);
    return {
      stores: rows.length,
      active: rows.filter((s) => s.orders_today > 0).length,
      inactive: rows.filter((s) => s.activity === 'tidak_aktif' || s.activity === 'belum_transaksi').length,
      revenueToday: rows.reduce((t, s) => t + s.revenue_today, 0),
      ordersToday: rows.reduce((t, s) => t + s.orders_today, 0),
      revenueMonth: month,
      profitMonth: rows.reduce((t, s) => t + s.profit_month, 0),
      ordersMonth: rows.reduce((t, s) => t + s.orders_month, 0),
      growth: prev > 0 ? Math.round(((month - prev) / prev) * 1000) / 10 : null,
    };
  }, [data, typeFilter]);

  // Seri grafik: hanya jenis usaha yang punya toko (atau jenis yang difilter)
  const chartTypes = TYPE_ORDER.filter((t) =>
    typeFilter === 'all' ? (data?.by_type.find((b) => b.key === t)?.stores ?? 0) > 0 : t === typeFilter
  );
  const typeLabel = (t: BusinessType) => data?.by_type.find((b) => b.key === t)?.label ?? t;

  if (isLoading && !data) {
    return (
      <MainLayout>
        <div className="p-4 md:p-8 space-y-6">
          <Skeleton className="h-8 w-72" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div>
          <Skeleton className="h-80 rounded-xl" />
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="p-4 md:p-8 space-y-6">
        {/* Header + filter (satu baris di atas semua grafik) */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">Dashboard Super Admin</h1>
            <p className="text-muted-foreground mt-1">
              Halo {user?.name}, pantau progres {data?.summary.total_stores ?? 0} toko dari {data?.summary.total_owners ?? 0} owner di semua jenis usaha.
            </p>
          </div>
          <Select value={days} onValueChange={(v) => setDays(v as typeof days)}>
            <SelectTrigger className="w-[160px]" aria-label="Periode grafik"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="7">7 hari terakhir</SelectItem>
              <SelectItem value="14">14 hari terakhir</SelectItem>
              <SelectItem value="30">30 hari terakhir</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Pilih jenis usaha */}
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="tablist" aria-label="Filter jenis usaha">
          <button
            role="tab"
            aria-selected={typeFilter === 'all'}
            onClick={() => setTypeFilter('all')}
            className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium border transition-colors ${typeFilter === 'all' ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-secondary border-border'}`}
          >
            Semua jenis <span className="opacity-70 ml-1">{data?.summary.total_stores ?? 0}</span>
          </button>
          {TYPE_ORDER.map((t) => {
            const row = data?.by_type.find((b) => b.key === t);
            const active = typeFilter === t;
            return (
              <button
                key={t}
                role="tab"
                aria-selected={active}
                onClick={() => setTypeFilter(t)}
                className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium border transition-colors flex items-center gap-2 ${active ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-secondary border-border'}`}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors[t] }} aria-hidden />
                {row?.label ?? t}
                <span className="opacity-70">{row?.stores ?? 0}</span>
              </button>
            );
          })}
        </div>

        {/* KPI */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Kpi title="Toko" value={String(scoped.stores)} icon={StoreIcon}
            sub={<span className="text-xs text-muted-foreground">{scoped.active} transaksi hari ini · {scoped.inactive} tidak aktif</span>} />
          <Kpi title="Omzet Hari Ini" value={formatCurrency(scoped.revenueToday)} icon={DollarSign}
            sub={<span className="text-xs text-muted-foreground">{scoped.ordersToday} transaksi</span>} />
          <Kpi title="Omzet Bulan Ini" value={formatCurrency(scoped.revenueMonth)} icon={Activity} sub={<Growth value={scoped.growth} />} />
          <Kpi title="Laba Bulan Ini" value={formatCurrency(scoped.profitMonth)} icon={ShoppingBag}
            sub={<span className="text-xs text-muted-foreground">{scoped.ordersMonth} transaksi bulan ini</span>} />
        </div>

        {/* Ringkasan per jenis usaha */}
        {typeFilter === 'all' && (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            {TYPE_ORDER.map((t) => {
              const row = data?.by_type.find((b) => b.key === t);
              const empty = !row || row.stores === 0;
              return (
                <button
                  key={t}
                  onClick={() => setTypeFilter(t)}
                  className={`text-left rounded-xl border bg-card p-3 transition-colors hover:border-primary/50 ${empty ? 'opacity-60' : ''}`}
                  style={{ borderTopWidth: 3, borderTopColor: colors[t] }}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xl" aria-hidden>{BUSINESS_TYPE_ICON[t]}</span>
                    <p className="text-sm font-semibold leading-tight line-clamp-2">{row?.label ?? t}</p>
                  </div>
                  <p className="text-lg font-bold font-display mt-2 tabular-nums">{formatCurrency(row?.revenue_month ?? 0)}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {row?.stores ?? 0} toko · {row?.active_today ?? 0} aktif hari ini
                  </p>
                </button>
              );
            })}
          </div>
        )}

        {/* Tren omzet per jenis usaha */}
        <div className="card-elevated p-4 md:p-6">
          <div className="mb-4">
            <h2 className="font-display font-semibold text-lg">
              Omzet harian {typeFilter === 'all' ? 'per jenis usaha' : `— ${typeLabel(typeFilter)}`}
            </h2>
            <p className="text-sm text-muted-foreground">{days} hari terakhir, transaksi yang tidak dibatalkan</p>
          </div>
          {chartTypes.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-muted-foreground">Belum ada toko untuk jenis usaha ini.</div>
          ) : (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.trend ?? []} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid strokeDasharray="0" vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                  <XAxis dataKey="date" tickFormatter={shortDate} tickLine={false} axisLine={false} fontSize={11} stroke="hsl(var(--muted-foreground))" minTickGap={16} />
                  <YAxis tickFormatter={compactRupiah} tickLine={false} axisLine={false} fontSize={11} width={48} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip content={<ChartTooltip colors={colors} />} cursor={{ fill: 'hsl(var(--muted))', opacity: 0.4 }} />
                  {chartTypes.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-foreground">{v}</span>} />}
                  {chartTypes.map((t, i) => (
                    <Bar
                      key={t}
                      dataKey={t}
                      name={typeLabel(t)}
                      stackId="rev"
                      fill={colors[t]}
                      stroke="hsl(var(--card))"
                      strokeWidth={chartTypes.length > 1 ? 1 : 0}
                      radius={i === chartTypes.length - 1 ? [4, 4, 0, 0] : 0}
                      maxBarSize={28}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Progres per toko */}
        <div className="card-elevated p-4 md:p-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display font-semibold text-lg">Progres toko</h2>
              <p className="text-sm text-muted-foreground">Klik toko untuk melihat dashboard sesuai jenis usahanya</p>
            </div>
            <div className="flex gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input className="pl-9 h-9 w-full md:w-56" placeholder="Cari toko / owner" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <Select value={sort} onValueChange={(v) => setSort(v as typeof sort)}>
                <SelectTrigger className="h-9 w-[170px]" aria-label="Urutkan"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="revenue_month">Omzet bulan ini</SelectItem>
                  <SelectItem value="revenue_today">Omzet hari ini</SelectItem>
                  <SelectItem value="growth">Pertumbuhan</SelectItem>
                  <SelectItem value="idle">Paling lama sepi</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="overflow-x-auto -mx-4 md:mx-0">
            <table className="w-full text-sm min-w-[820px]">
              <thead className="border-b text-muted-foreground">
                <tr>
                  <th className="text-left p-3 font-medium">Toko</th>
                  <th className="text-left p-3 font-medium">Jenis</th>
                  <th className="text-right p-3 font-medium">Hari ini</th>
                  <th className="text-right p-3 font-medium">Bulan ini</th>
                  <th className="text-right p-3 font-medium">Trx bulan</th>
                  <th className="text-center p-3 font-medium">Karyawan</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {stores.length === 0 && (
                  <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Tidak ada toko.</td></tr>
                )}
                {stores.map((s) => {
                  const meta = ACTIVITY_META[s.activity];
                  const StatusIcon = meta.icon;
                  return (
                    <tr key={s.id} className="border-b last:border-0 hover:bg-muted/40 cursor-pointer" onClick={() => setDetailId(s.id)}>
                      <td className="p-3">
                        <p className="font-medium">{s.name}</p>
                        <p className="text-xs text-muted-foreground">{s.owner_name ?? 'Tanpa owner'}{s.location ? ` · ${s.location}` : ''}</p>
                      </td>
                      <td className="p-3">
                        <span className="inline-flex items-center gap-1.5 text-xs">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: colors[s.business_type] }} aria-hidden />
                          {s.business_type_label}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <p className="tabular-nums font-medium">{formatCurrency(s.revenue_today)}</p>
                        {s.target_progress !== null ? (
                          <div className="flex items-center justify-end gap-1.5 mt-1" title={`Target harian ${formatCurrency(s.daily_target)}`}>
                            <div className="w-16 h-1.5 rounded-full bg-muted overflow-hidden">
                              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, s.target_progress)}%` }} />
                            </div>
                            <span className="text-[11px] text-muted-foreground tabular-nums">{s.target_progress}%</span>
                          </div>
                        ) : <p className="text-[11px] text-muted-foreground">{s.orders_today} trx</p>}
                      </td>
                      <td className="p-3 text-right">
                        <p className="tabular-nums font-medium">{formatCurrency(s.revenue_month)}</p>
                        <Growth value={s.growth} suffix="" />
                      </td>
                      <td className="p-3 text-right tabular-nums">{s.orders_month}</td>
                      <td className="p-3 text-center tabular-nums">{s.employees}</td>
                      <td className="p-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${meta.className}`}>
                          <StatusIcon className="w-3 h-3" />{meta.label}
                        </span>
                        {s.idle_days !== null && s.idle_days > 0 && (
                          <p className="text-[11px] text-muted-foreground mt-0.5">{s.idle_days} hari tanpa transaksi</p>
                        )}
                      </td>
                      <td className="p-3 text-right"><ChevronRight className="w-4 h-4 text-muted-foreground inline" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <StoreDetailSheet storeId={detailId} onClose={() => setDetailId(null)} colors={colors} />
    </MainLayout>
  );
}

// ─── Detail toko: widget sesuai jenis usaha ─────────────────────────────────
interface StoreDetail {
  store: { id: number; name: string; location?: string | null; business_type: BusinessType; business_type_label: string; item_label: string; owner?: { name: string; email: string } | null; daily_target: number };
  days: number;
  stats: { orders_today: number; revenue_today: number; profit_today: number; orders_period: number; revenue_period: number; profit_period: number; avg_ticket: number; employees: number; members: number; items: number };
  trend: Array<{ date: string; revenue: number; orders: number }>;
  top_items: Array<{ name: string; unit?: string | null; qty: number; revenue: number }>;
  payments: Array<{ method: string; orders: number; revenue: number }>;
  widgets: {
    fnb?: { order_types: Array<{ type: string; orders: number; revenue: number }>; tables: number; queue_today: QueueCounts; low_ingredients: Array<{ name: string; current_stock: string; min_stock: string; unit: string }> };
    stock?: { products: number; stock_value: number; out_of_stock: number; low_stock_count: number; low_stock: Array<{ name: string; stock: string; min_stock: string; unit?: string | null }>; stock_in_period: number };
    expiry?: { expired: number; expiring_30: number; list: Array<{ name: string; stock: string; unit?: string | null; expired_at: string }> };
    service?: { services: number; visits_today: number; queue_today: QueueCounts; member_visits_period: number; avg_wait_minutes?: number | null; busiest_hours: Array<{ hour: number; orders: number }> };
  };
}
interface QueueCounts { waiting: number; in_progress: number; completed: number }

const ORDER_TYPE_LABEL: Record<string, string> = { dine_in: 'Dine In', takeaway: 'Takeaway', delivery: 'Delivery' };
const PAYMENT_LABEL: Record<string, string> = { cash: 'Tunai', qris: 'QRIS', card: 'Kartu', transfer: 'Transfer' };

function MiniStat({ label, value, tone }: { label: string; value: string; tone?: 'warn' | 'bad' }) {
  return (
    <div className="rounded-lg bg-secondary/40 p-3">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`text-lg font-bold font-display tabular-nums ${tone === 'bad' ? 'text-destructive' : tone === 'warn' ? 'text-warning' : ''}`}>{value}</p>
    </div>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon: any; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border p-4 space-y-3">
      <h3 className="font-semibold flex items-center gap-2 text-sm"><Icon className="w-4 h-4 text-primary" />{title}</h3>
      {children}
    </div>
  );
}

function ShareBars({ rows, total }: { rows: Array<{ label: string; value: number; sub: string }>; total: number }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Belum ada data.</p>;
  return (
    <div className="space-y-2">
      {rows.map((r) => {
        const pct = total > 0 ? Math.round((r.value / total) * 100) : 0;
        return (
          <div key={r.label}>
            <div className="flex justify-between text-xs mb-1"><span>{r.label}</span><span className="tabular-nums text-muted-foreground">{r.sub} · {pct}%</span></div>
            <div className="h-2 rounded-full bg-muted overflow-hidden"><div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

function StoreDetailSheet({ storeId, onClose, colors }: { storeId: number | null; onClose: () => void; colors: Record<BusinessType, string> }) {
  const [days, setDays] = useState<'7' | '14' | '30'>('14');
  const { data, isLoading } = useQuery<StoreDetail>({
    queryKey: ['admin-dashboard-store', storeId, days],
    queryFn: async () => (await api.get(`/admin/dashboard/stores/${storeId}`, { params: { days } })).data,
    enabled: !!storeId,
    placeholderData: keepPreviousData,
  });

  const d = data && data.store.id === storeId ? data : null;
  const color = d ? colors[d.store.business_type] : undefined;
  const w = d?.widgets ?? {};
  const paymentTotal = (d?.payments ?? []).reduce((t, p) => t + p.revenue, 0);
  const orderTypeTotal = (w.fnb?.order_types ?? []).reduce((t, p) => t + p.revenue, 0);

  return (
    <Sheet open={!!storeId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
        {!d || isLoading && !d ? (
          <div className="space-y-4 pt-6">
            <Skeleton className="h-8 w-56" /><Skeleton className="h-24" /><Skeleton className="h-56" />
          </div>
        ) : (
          <div className="space-y-5">
            <SheetHeader className="text-left">
              <div className="flex items-center gap-2 text-sm">
                <span className="text-xl" aria-hidden>{BUSINESS_TYPE_ICON[d.store.business_type]}</span>
                <Badge variant="outline" className="gap-1.5">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />
                  {d.store.business_type_label}
                </Badge>
              </div>
              <SheetTitle className="font-display text-2xl">{d.store.name}</SheetTitle>
              <SheetDescription>
                Owner: {d.store.owner?.name ?? '-'}{d.store.location ? ` · ${d.store.location}` : ''}
              </SheetDescription>
            </SheetHeader>

            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">Periode</p>
              <div className="flex gap-1">
                {(['7', '14', '30'] as const).map((p) => (
                  <Button key={p} size="sm" variant={days === p ? 'default' : 'outline'} className="h-8" onClick={() => setDays(p)}>{p} hari</Button>
                ))}
              </div>
            </div>

            {/* Umum */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <MiniStat label="Omzet hari ini" value={formatCurrency(d.stats.revenue_today)} />
              <MiniStat label={`Omzet ${d.days} hari`} value={formatCurrency(d.stats.revenue_period)} />
              <MiniStat label={`Laba ${d.days} hari`} value={formatCurrency(d.stats.profit_period)} />
              <MiniStat label="Rata-rata / transaksi" value={formatCurrency(d.stats.avg_ticket)} />
              <MiniStat label="Transaksi hari ini" value={String(d.stats.orders_today)} />
              <MiniStat label={d.store.item_label} value={String(d.stats.items)} />
              <MiniStat label="Karyawan" value={String(d.stats.employees)} />
              <MiniStat label="Member" value={String(d.stats.members)} />
            </div>

            <Section title="Tren omzet" icon={Activity}>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={d.trend} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="detailFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={color} stopOpacity={0.25} />
                        <stop offset="100%" stopColor={color} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                    <XAxis dataKey="date" tickFormatter={shortDate} tickLine={false} axisLine={false} fontSize={11} stroke="hsl(var(--muted-foreground))" minTickGap={16} />
                    <YAxis tickFormatter={compactRupiah} tickLine={false} axisLine={false} fontSize={11} width={44} stroke="hsl(var(--muted-foreground))" />
                    <Tooltip
                      cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeDasharray: '3 3' }}
                      content={({ active, payload, label }: any) => active && payload?.length ? (
                        <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
                          <p className="font-semibold">{shortDate(label)}</p>
                          <p className="tabular-nums">{formatCurrency(payload[0].payload.revenue)}</p>
                          <p className="text-muted-foreground">{payload[0].payload.orders} transaksi</p>
                        </div>
                      ) : null}
                    />
                    <Area type="monotone" dataKey="revenue" name="Omzet" stroke={color} strokeWidth={2} fill="url(#detailFill)" activeDot={{ r: 4, strokeWidth: 2, stroke: 'hsl(var(--card))' }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Section>

            {/* F&B */}
            {w.fnb && (
              <Section title="Operasional F&B" icon={Utensils}>
                <div className="grid grid-cols-3 gap-2">
                  <MiniStat label="Meja" value={String(w.fnb.tables)} />
                  <MiniStat label="Antrian menunggu" value={String(w.fnb.queue_today.waiting)} tone={w.fnb.queue_today.waiting > 5 ? 'warn' : undefined} />
                  <MiniStat label="Selesai hari ini" value={String(w.fnb.queue_today.completed)} />
                </div>
                <p className="text-xs font-medium text-muted-foreground pt-1">Tipe pesanan</p>
                <ShareBars total={orderTypeTotal} rows={w.fnb.order_types.map((o) => ({ label: ORDER_TYPE_LABEL[o.type] ?? o.type, value: o.revenue, sub: `${o.orders} trx` }))} />
                {w.fnb.low_ingredients.length > 0 && (
                  <>
                    <p className="text-xs font-medium text-muted-foreground pt-1 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 text-warning" />Bahan baku menipis</p>
                    <ul className="text-sm divide-y">
                      {w.fnb.low_ingredients.map((i) => (
                        <li key={i.name} className="flex justify-between py-1.5"><span>{i.name}</span><span className="tabular-nums text-warning">{Number(i.current_stock)} / min {Number(i.min_stock)} {i.unit}</span></li>
                      ))}
                    </ul>
                  </>
                )}
              </Section>
            )}

            {/* Retail / Apotek */}
            {w.stock && (
              <Section title="Produk & Stok" icon={Boxes}>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <MiniStat label="Produk berstok" value={String(w.stock.products)} />
                  <MiniStat label="Nilai stok (modal)" value={formatCurrency(w.stock.stock_value)} />
                  <MiniStat label="Stok habis" value={String(w.stock.out_of_stock)} tone={w.stock.out_of_stock > 0 ? 'bad' : undefined} />
                  <MiniStat label="Stok menipis" value={String(w.stock.low_stock_count)} tone={w.stock.low_stock_count > 0 ? 'warn' : undefined} />
                </div>
                <p className="text-xs text-muted-foreground">Stok masuk {d.days} hari terakhir: <b className="text-foreground tabular-nums">{w.stock.stock_in_period}</b> unit</p>
                {w.stock.low_stock.length > 0 && (
                  <ul className="text-sm divide-y">
                    {w.stock.low_stock.map((i) => (
                      <li key={i.name} className="flex justify-between py-1.5">
                        <span>{i.name}</span>
                        <span className={`tabular-nums ${Number(i.stock) <= 0 ? 'text-destructive' : 'text-warning'}`}>{Number(i.stock)} / min {Number(i.min_stock)} {i.unit ?? ''}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )}

            {w.expiry && (
              <Section title="Kedaluwarsa" icon={CalendarX}>
                <div className="grid grid-cols-2 gap-2">
                  <MiniStat label="Sudah kedaluwarsa" value={String(w.expiry.expired)} tone={w.expiry.expired > 0 ? 'bad' : undefined} />
                  <MiniStat label="≤ 30 hari lagi" value={String(w.expiry.expiring_30)} tone={w.expiry.expiring_30 > 0 ? 'warn' : undefined} />
                </div>
                {w.expiry.list.length > 0 && (
                  <ul className="text-sm divide-y">
                    {w.expiry.list.map((i) => {
                      const expired = new Date(i.expired_at + 'T00:00:00') < new Date(new Date().toDateString());
                      return (
                        <li key={i.name + i.expired_at} className="flex justify-between py-1.5">
                          <span>{i.name} <span className="text-muted-foreground text-xs">({Number(i.stock)} {i.unit ?? ''})</span></span>
                          <span className={expired ? 'text-destructive' : 'text-warning'}>{shortDate(i.expired_at)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Section>
            )}

            {/* Klinik / Jasa */}
            {w.service && (
              <Section title="Layanan & Antrian" icon={ClipboardList}>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <MiniStat label="Kunjungan hari ini" value={String(w.service.visits_today)} />
                  <MiniStat label="Menunggu" value={String(w.service.queue_today.waiting)} tone={w.service.queue_today.waiting > 5 ? 'warn' : undefined} />
                  <MiniStat label="Sedang dilayani" value={String(w.service.queue_today.in_progress)} />
                  <MiniStat label="Selesai" value={String(w.service.queue_today.completed)} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <MiniStat label="Rata-rata tunggu" value={w.service.avg_wait_minutes != null ? `${w.service.avg_wait_minutes} mnt` : '-'} />
                  <MiniStat label="Jenis layanan" value={String(w.service.services)} />
                  <MiniStat label={`Member berkunjung (${d.days} hr)`} value={String(w.service.member_visits_period)} />
                </div>
                {w.service.busiest_hours.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Jam tersibuk: {w.service.busiest_hours.map((h) => `${String(h.hour).padStart(2, '0')}.00 (${h.orders})`).join(' · ')}
                  </p>
                )}
              </Section>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <Section title={`${d.store.item_label} terlaris`} icon={ShoppingBag}>
                {d.top_items.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada penjualan.</p> : (
                  <ol className="text-sm space-y-1.5">
                    {d.top_items.map((t, i) => (
                      <li key={t.name + i} className="flex justify-between gap-2">
                        <span className="truncate"><span className="text-muted-foreground mr-1.5 tabular-nums">{i + 1}.</span>{t.name}</span>
                        <span className="tabular-nums shrink-0 text-muted-foreground">{t.qty} · <span className="text-foreground">{compactRupiah(t.revenue)}</span></span>
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
              <Section title="Metode pembayaran" icon={DollarSign}>
                <ShareBars total={paymentTotal} rows={d.payments.map((p) => ({ label: PAYMENT_LABEL[p.method] ?? p.method, value: p.revenue, sub: `${p.orders} trx` }))} />
              </Section>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
