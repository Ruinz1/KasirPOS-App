import { Fragment, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Download, Info, Loader2, Receipt } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { MainLayout } from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/useAuth';
import { useStoreInfo } from '@/lib/business';
import { formatCurrency } from '@/utils/calculations';

type Group = 'daily' | 'weekly' | 'monthly';
type Basis = 'exclusive' | 'inclusive';

interface Period {
  period: string;
  label: string;
  from: string;
  to: string;
  nota_count: number;
  taxed_count: number;
  dpp: number;
  tax_charged: number;
  tax_estimated: number;
  tax_total: number;
  total: number;
  parking: number;
}

interface Nota {
  id: number;
  daily_number: number;
  created_at: string;
  store_name: string | null;
  customer_name: string | null;
  payment_method: string | null;
  dpp: number;
  tax_percentage: number;
  tax_charged: number;
  tax_estimated: number;
  tax_total: number;
  source: 'nota' | 'dihitung';
  total: number;
  parking: number;
}

interface TaxReport {
  start_date: string;
  end_date: string;
  rate: number;
  basis: Basis;
  summary: Omit<Period, 'period' | 'label' | 'from' | 'to'>;
  periods: Period[];
  pending_count: number;
  notas?: Nota[];
}

const ymd = (d: Date) => {
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 10);
};

const PRESETS: { key: string; label: string; range: () => [string, string]; group: Group }[] = [
  { key: 'today', label: 'Hari ini', group: 'daily', range: () => [ymd(new Date()), ymd(new Date())] },
  { key: 'week', label: 'Minggu ini', group: 'daily', range: () => { const d = new Date(); const day = (d.getDay() + 6) % 7; const s = new Date(d); s.setDate(d.getDate() - day); return [ymd(s), ymd(d)]; } },
  { key: 'month', label: 'Bulan ini', group: 'daily', range: () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ymd(d)]; } },
  { key: 'lastmonth', label: 'Bulan lalu', group: 'weekly', range: () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), ymd(new Date(d.getFullYear(), d.getMonth(), 0))]; } },
  { key: 'year', label: 'Tahun ini', group: 'monthly', range: () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), 0, 1)), ymd(d)]; } },
];

const GROUP_LABEL: Record<Group, string> = { daily: 'Harian', weekly: 'Mingguan', monthly: 'Bulanan' };

/**
 * Rekap pajak per nota: pajak dihitung sekali dari total tiap nota (bukan per
 * menu), direkap harian / mingguan / bulanan untuk pelaporan.
 */
export default function TaxReportPage() {
  const { hasPermission } = useAuth();
  const store = useStoreInfo();
  const [[start, end], setRange] = useState<[string, string]>(PRESETS[2].range());
  const [preset, setPreset] = useState('month');
  const [group, setGroup] = useState<Group>('daily');
  const [rate, setRate] = useState('10');
  const [basis, setBasis] = useState<Basis>('exclusive');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);

  // Ikuti pengaturan pajak toko bila sudah diaktifkan; patokan 10%.
  useEffect(() => {
    if (!store) return;
    if (store.tax_enabled && Number(store.tax_percentage) > 0) setRate(String(Number(store.tax_percentage)));
    setBasis(store.tax_inclusive ? 'inclusive' : 'exclusive');
  }, [store?.id]);

  const params = { start_date: start, end_date: end, group, rate: Number(rate) || 0, basis };
  const { data, isLoading, isFetching } = useQuery<TaxReport>({
    queryKey: ['tax-report', params],
    queryFn: async () => (await api.get('/reports/tax', { params })).data,
    enabled: hasPermission('view_reports') && !!start && !!end,
  });

  // Rincian nota dimuat sekali saat baris periode pertama kali dibuka
  const { data: detail, isFetching: loadingDetail } = useQuery<TaxReport>({
    queryKey: ['tax-report-detail', { start_date: start, end_date: end, rate: params.rate, basis }],
    queryFn: async () => (await api.get('/reports/tax', { params: { ...params, group: 'daily', detail: 1 } })).data,
    enabled: open.size > 0,
  });

  const notasIn = (p: Period) =>
    (detail?.notas ?? []).filter((n) => {
      const d = ymd(new Date(n.created_at));
      return d >= p.from && d <= p.to;
    });

  const s = data?.summary;
  const showStore = useMemo(() => new Set((detail?.notas ?? []).map((n) => n.store_name)).size > 1, [detail]);

  const exportExcel = async () => {
    setExporting(true);
    try {
      const [{ data: full }, XLSX] = await Promise.all([
        api.get<TaxReport>('/reports/tax', { params: { ...params, detail: 1 } }),
        import('xlsx'),
      ]);
      const wb = XLSX.utils.book_new();
      const head = [
        [`Rekap Pajak ${GROUP_LABEL[group]} — ${store?.name ?? ''}`],
        [`Periode ${full.start_date} s/d ${full.end_date} · tarif ${full.rate}% · ${basis === 'exclusive' ? 'pajak di atas harga' : 'harga sudah termasuk pajak'}`],
        ['Pajak dihitung per nota (bukan per menu). Nota yang sudah ditagih pajak memakai pajak di nota; nota tanpa pajak dihitung dengan tarif di atas.'],
        [],
      ];
      const sum = XLSX.utils.aoa_to_sheet([
        ...head,
        ['Periode', 'Jumlah Nota', 'Nota Berpajak', 'DPP (Dasar Pajak)', 'Pajak di Nota', 'Pajak Dihitung', 'Total Pajak', 'Parkir (non-pajak)', 'Total Penjualan'],
        ...full.periods.map((p) => [p.label, p.nota_count, p.taxed_count, p.dpp, p.tax_charged, p.tax_estimated, p.tax_total, p.parking, p.total]),
        ['TOTAL', full.summary.nota_count, full.summary.taxed_count, full.summary.dpp, full.summary.tax_charged, full.summary.tax_estimated, full.summary.tax_total, full.summary.parking, full.summary.total],
      ]);
      sum['!cols'] = [{ wch: 34 }, { wch: 12 }, { wch: 13 }, { wch: 18 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 16 }, { wch: 16 }];
      XLSX.utils.book_append_sheet(wb, sum, 'Rekap');

      const det = XLSX.utils.aoa_to_sheet([
        ['Tanggal', 'Jam', 'No. Nota', ...(showStore ? ['Outlet'] : []), 'Pelanggan', 'Metode', 'DPP', 'Tarif %', 'Pajak', 'Sumber Pajak', 'Parkir', 'Total Nota'],
        ...(full.notas ?? []).map((n) => {
          const d = new Date(n.created_at);
          return [
            d.toLocaleDateString('id-ID'), d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }), `#${n.daily_number}`,
            ...(showStore ? [n.store_name ?? ''] : []), n.customer_name ?? '', n.payment_method ?? '',
            n.dpp, n.tax_percentage, n.tax_total, n.source === 'nota' ? 'Ditagih di nota' : 'Dihitung', n.parking, n.total,
          ];
        }),
      ]);
      det['!cols'] = [{ wch: 12 }, { wch: 7 }, { wch: 9 }, ...(showStore ? [{ wch: 20 }] : []), { wch: 18 }, { wch: 8 }, { wch: 13 }, { wch: 7 }, { wch: 12 }, { wch: 15 }, { wch: 9 }, { wch: 13 }];
      XLSX.utils.book_append_sheet(wb, det, 'Detail Nota');

      XLSX.writeFile(wb, `Rekap_Pajak_${GROUP_LABEL[group]}_${full.start_date}_${full.end_date}.xlsx`);
    } catch {
      toast.error('Gagal membuat file Excel');
    } finally {
      setExporting(false);
    }
  };

  if (!hasPermission('view_reports')) {
    return <MainLayout><div className="p-8 text-center text-muted-foreground">Anda tidak punya akses laporan.</div></MainLayout>;
  }

  return (
    <MainLayout>
      <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold flex items-center gap-2"><Receipt className="w-7 h-7 text-primary" />Rekap Pajak</h1>
            <p className="text-muted-foreground mt-1">Pajak dihitung per nota (bukan per menu) — untuk pelaporan harian, mingguan & bulanan.</p>
          </div>
          <Button onClick={exportExcel} disabled={exporting || !data}>
            {exporting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}Unduh Excel
          </Button>
        </div>

        {/* Filter */}
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button key={p.key}
                onClick={() => { setPreset(p.key); setRange(p.range()); setGroup(p.group); setOpen(new Set()); }}
                className={`px-3 py-1.5 rounded-full text-sm border ${preset === p.key ? 'bg-primary text-primary-foreground border-primary' : 'border-border hover:bg-secondary'}`}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Dari</label>
              <Input type="date" className="h-9 w-40" value={start} max={end} onChange={(e) => { setPreset(''); setRange([e.target.value, end]); setOpen(new Set()); }} />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Sampai</label>
              <Input type="date" className="h-9 w-40" value={end} min={start} onChange={(e) => { setPreset(''); setRange([start, e.target.value]); setOpen(new Set()); }} />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Rekap per</label>
              <div className="flex rounded-lg border overflow-hidden">
                {(['daily', 'weekly', 'monthly'] as Group[]).map((g) => (
                  <button key={g} onClick={() => { setGroup(g); setOpen(new Set()); }}
                    className={`px-3 h-9 text-sm ${group === g ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}>{GROUP_LABEL[g]}</button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Tarif patokan</label>
              <div className="flex items-center gap-1">
                <Input type="number" min={0} max={100} step="0.5" className="h-9 w-20" value={rate} onChange={(e) => setRate(e.target.value)} aria-label="Tarif pajak persen" />
                <span className="text-sm">%</span>
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Nota tanpa pajak dihitung</label>
              <div className="flex rounded-lg border overflow-hidden">
                <button onClick={() => setBasis('exclusive')} className={`px-3 h-9 text-sm ${basis === 'exclusive' ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}>{rate || 0}% dari nota</button>
                <button onClick={() => setBasis('inclusive')} className={`px-3 h-9 text-sm ${basis === 'inclusive' ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}>Sudah termasuk ({rate || 0}/{100 + (Number(rate) || 0)})</button>
              </div>
            </div>
            {isFetching && <Loader2 className="w-4 h-4 animate-spin mb-2.5" />}
          </div>
        </div>

        {/* Ringkasan */}
        {s && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Stat label="Jumlah nota" value={s.nota_count.toLocaleString('id-ID')} hint={`${s.taxed_count.toLocaleString('id-ID')} sudah ditagih pajak`} />
            <Stat label="DPP (dasar pajak)" value={formatCurrency(s.dpp)} hint="Penjualan + ongkir, tanpa parkir" />
            <Stat label="Pajak di nota" value={formatCurrency(s.tax_charged)} hint="Sudah ditagih ke pelanggan" />
            <Stat label={`Pajak dihitung (${data?.rate}%)`} value={formatCurrency(s.tax_estimated)} hint="Nota yang belum ditagih pajak" />
            <Stat label="Total pajak" value={formatCurrency(s.tax_total)} hint="Untuk dilaporkan" strong />
          </div>
        )}

        <div className="flex items-start gap-2 rounded-lg bg-secondary/50 p-3 text-xs text-muted-foreground">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <p>
            Pajak dihitung sekali dari total tiap nota lalu dibulatkan per nota, bukan dijumlah dari pajak tiap menu.
            Nota yang sudah ditagih pajak memakai angka pajak di nota tersebut. Nota yang belum ditagih pajak dihitung
            {basis === 'exclusive' ? ` ${data?.rate ?? rate}% × nilai nota` : ` nilai nota × ${data?.rate ?? rate}/${100 + (data?.rate ?? Number(rate))} (harga dianggap sudah termasuk pajak)`}.
            Hanya nota lunas yang dihitung; parkir tidak kena pajak.
            {data && data.pending_count > 0 && <b className="text-warning"> {data.pending_count} nota belum lunas di periode ini belum ikut dihitung.</b>}
          </p>
        </div>

        {/* Tabel per periode */}
        <div className="rounded-xl border bg-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-secondary/60 text-left">
              <tr>
                <th className="px-3 py-2">Periode</th>
                <th className="px-3 py-2 text-right">Nota</th>
                <th className="px-3 py-2 text-right">DPP</th>
                <th className="px-3 py-2 text-right">Pajak di Nota</th>
                <th className="px-3 py-2 text-right">Pajak Dihitung</th>
                <th className="px-3 py-2 text-right">Total Pajak</th>
                <th className="px-3 py-2 text-right">Total Penjualan</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={7} className="py-10 text-center"><Loader2 className="w-5 h-5 animate-spin inline" /></td></tr>
              ) : !data?.periods.length ? (
                <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">Tidak ada nota lunas di periode ini.</td></tr>
              ) : data.periods.map((p) => {
                const isOpen = open.has(p.period);
                return (
                  <Fragment key={p.period}>
                    <tr className="border-t hover:bg-secondary/30 cursor-pointer" onClick={() => setOpen((o) => { const n = new Set(o); n.has(p.period) ? n.delete(p.period) : n.add(p.period); return n; })}>
                      <td className="px-3 py-2 font-medium">
                        <span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}{p.label}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.nota_count}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(p.dpp)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(p.tax_charged)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{formatCurrency(p.tax_estimated)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatCurrency(p.tax_total)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(p.total)}</td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-secondary/20">
                        <td colSpan={7} className="px-3 py-2">
                          {loadingDetail && !detail ? (
                            <div className="py-3 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></div>
                          ) : (
                            <div className="max-h-72 overflow-y-auto">
                              <table className="w-full text-xs">
                                <thead className="text-muted-foreground text-left">
                                  <tr>
                                    <th className="py-1 pr-2">Waktu</th>
                                    <th className="py-1 pr-2">Nota</th>
                                    {showStore && <th className="py-1 pr-2">Outlet</th>}
                                    <th className="py-1 pr-2">Pelanggan</th>
                                    <th className="py-1 pr-2 text-right">DPP</th>
                                    <th className="py-1 pr-2 text-right">Pajak</th>
                                    <th className="py-1 pr-2">Sumber</th>
                                    <th className="py-1 text-right">Total Nota</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {notasIn(p).map((n) => (
                                    <tr key={n.id} className="border-t border-border/50">
                                      <td className="py-1 pr-2 whitespace-nowrap">{new Date(n.created_at).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                                      <td className="py-1 pr-2">#{n.daily_number}</td>
                                      {showStore && <td className="py-1 pr-2">{n.store_name}</td>}
                                      <td className="py-1 pr-2 truncate max-w-[140px]">{n.customer_name || '-'}</td>
                                      <td className="py-1 pr-2 text-right tabular-nums">{formatCurrency(n.dpp)}</td>
                                      <td className="py-1 pr-2 text-right tabular-nums font-medium">{formatCurrency(n.tax_total)}</td>
                                      <td className="py-1 pr-2">
                                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${n.source === 'nota' ? 'bg-success/15 text-success' : 'bg-secondary text-muted-foreground'}`}>
                                          {n.source === 'nota' ? `Di nota ${n.tax_percentage}%` : `Dihitung ${n.tax_percentage}%`}
                                        </span>
                                      </td>
                                      <td className="py-1 text-right tabular-nums">{formatCurrency(n.total)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            {s && data!.periods.length > 1 && (
              <tfoot className="border-t-2 font-semibold bg-secondary/40">
                <tr>
                  <td className="px-3 py-2">Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{s.nota_count}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.dpp)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.tax_charged)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.tax_estimated)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.tax_total)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(s.total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </MainLayout>
  );
}

function Stat({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className={`rounded-xl border p-4 ${strong ? 'border-primary bg-primary/5' : 'bg-card'}`}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-xl font-bold font-display tabular-nums ${strong ? 'text-primary' : ''}`}>{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground mt-0.5">{hint}</p>}
    </div>
  );
}
