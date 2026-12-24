import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Boxes, ClipboardList, Loader2, Lock, RotateCcw, ShoppingCart, Sparkles, Users } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { MainLayout } from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/useAuth';
import { BUSINESS_TYPE_ICON, FEATURE_LABELS, type FeatureKey, useBusiness, useBusinessTypes } from '@/lib/business';
import { ALL_MENU_ITEMS } from '@/components/layout/navConfig';

type Key = FeatureKey; // termasuk 'queue' (antrian pesanan umum)

const QUEUE_LABEL = { label: 'Antrian Pesanan', description: 'Papan status pesanan (diproses / siap diambil) untuk pelanggan' };

/** Modul dikelompokkan per fungsi agar owner mudah memilih. */
const GROUPS: { key: string; title: string; icon: typeof ShoppingCart; desc: string; modules: Key[] }[] = [
  { key: 'kasir', title: 'Kasir & Penjualan', icon: ShoppingCart, desc: 'Cara pelanggan memesan & membayar', modules: ['dine_in', 'tables', 'delivery', 'parking', 'payment_tab'] },
  { key: 'antrian', title: 'Antrian', icon: ClipboardList, desc: 'Antrian pesanan, dapur, atau nomor panggilan', modules: ['queue', 'kitchen_queue', 'service_queue'] },
  { key: 'stok', title: 'Stok & Produk', icon: Boxes, desc: 'Pencatatan barang, resep & persediaan', modules: ['recipes', 'product_stock', 'expiry', 'inventory', 'daily_shopping'] },
  { key: 'pelanggan', title: 'Pelanggan', icon: Users, desc: 'Loyalitas pelanggan', modules: ['members'] },
];

const label = (k: Key) => (k === 'queue' ? QUEUE_LABEL : FEATURE_LABELS[k as Exclude<Key, 'queue'>]);

/**
 * Modul Usaha: modul yang aktif menyesuaikan jenis usaha (F&B, Retail,
 * Apotek/Klinik, Jasa) dan bisa dinyalakan/dimatikan owner per outlet.
 * Menu sidebar, kasir & halaman ikut menyesuaikan.
 */
export default function ModulesPage() {
  const { isOwner, user } = useAuth();
  const qc = useQueryClient();
  const { store, type, typeLabel, features, loaded } = useBusiness();
  const { data: types } = useBusinessTypes();
  const recommended = types?.find((t) => t.key === type)?.features;

  const [draft, setDraft] = useState<Partial<Record<Key, boolean>>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (loaded) setDraft({ ...features });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, store?.id, JSON.stringify(features)]);

  const dirty = useMemo(() => Object.entries(draft).some(([k, v]) => !!features[k as Key] !== !!v), [draft, features]);
  const differsFromRecommended = recommended
    ? (Object.keys(recommended) as Key[]).some((k) => !!recommended[k] !== !!draft[k])
    : false;

  // Menu yang dibuka tiap modul (diambil dari daftar menu sidebar)
  const menusFor = (k: Key) => ALL_MENU_ITEMS.filter((m) => m.features?.includes(k)).map((m) => m.label);

  const save = async (reset = false) => {
    setSaving(true);
    try {
      const { queue, ...rest } = draft;
      await api.put('/store/modules', reset ? { reset: true } : { features: rest, queue_enabled: !!queue });
      await qc.invalidateQueries({ queryKey: ['store'] });
      toast.success(reset ? `Modul dikembalikan ke rekomendasi ${typeLabel}` : 'Modul usaha disimpan — menu menyesuaikan');
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menyimpan modul');
    } finally {
      setSaving(false);
    }
  };

  if (!isOwner()) {
    return <MainLayout><div className="p-8 text-center text-muted-foreground">Halaman ini khusus owner.</div></MainLayout>;
  }
  if (user?.view_all_stores) {
    return <MainLayout><div className="p-8 text-center text-muted-foreground">Pilih salah satu outlet dulu (bukan "Semua Outlet") untuk mengatur modulnya.</div></MainLayout>;
  }

  return (
    <MainLayout>
      <div className="p-4 md:p-8 max-w-5xl mx-auto space-y-6 pb-28">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">Modul Usaha</h1>
            <p className="text-muted-foreground mt-1">
              Nyalakan fitur yang dipakai di outlet ini. Menu samping, kasir & halaman otomatis menyesuaikan.
            </p>
          </div>
          <div className="rounded-xl border bg-card px-4 py-3 text-sm">
            <p className="text-xs text-muted-foreground">Jenis usaha</p>
            <p className="font-semibold">{BUSINESS_TYPE_ICON[type]} {typeLabel}</p>
            <p className="text-xs text-muted-foreground">{store?.name}</p>
          </div>
        </div>

        {/* Kasir selalu aktif */}
        <div className="flex items-center gap-3 rounded-xl border bg-secondary/30 p-4">
          <Lock className="w-5 h-5 text-muted-foreground shrink-0" />
          <div className="flex-1">
            <p className="font-medium">Kasir, Riwayat Pesanan, Shift Kasir, Laporan & Karyawan</p>
            <p className="text-sm text-muted-foreground">Modul inti — selalu aktif untuk semua jenis usaha.</p>
          </div>
        </div>

        {!loaded ? (
          <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
        ) : GROUPS.map((g) => (
          <section key={g.key} className="space-y-2">
            <div className="flex items-center gap-2">
              <g.icon className="w-5 h-5 text-primary" />
              <h2 className="font-display font-semibold text-lg">{g.title}</h2>
              <span className="text-sm text-muted-foreground">— {g.desc}</span>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              {g.modules.map((k) => {
                const on = !!draft[k];
                const rec = !!recommended?.[k];
                const menus = menusFor(k);
                return (
                  <div key={k} className={`rounded-xl border p-4 transition-colors ${on ? 'border-primary/50 bg-primary/5' : 'bg-card'}`}>
                    <div className="flex items-start gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-medium">{label(k).label}</p>
                          {rec && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success">
                              <Sparkles className="w-3 h-3" />Disarankan
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground mt-0.5">{label(k).description}</p>
                        {menus.length > 0 && (
                          <p className="text-xs text-muted-foreground mt-1.5">Menu: {menus.join(', ')}</p>
                        )}
                      </div>
                      <Switch checked={on} onCheckedChange={(v) => setDraft({ ...draft, [k]: v })} aria-label={label(k).label} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {/* Bar simpan */}
      <div className="fixed bottom-0 inset-x-0 md:left-auto md:w-[calc(100%-16rem)] border-t bg-background/95 backdrop-blur px-4 py-3 flex flex-wrap items-center justify-end gap-2 z-20">
        {dirty && <span className="text-sm text-muted-foreground mr-auto">Ada perubahan yang belum disimpan</span>}
        {differsFromRecommended && (
          <Button variant="outline" disabled={saving} onClick={() => save(true)}>
            <RotateCcw className="w-4 h-4 mr-2" />Kembalikan rekomendasi
          </Button>
        )}
        <Button disabled={!dirty || saving} onClick={() => save(false)}>
          {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Simpan
        </Button>
      </div>
    </MainLayout>
  );
}
