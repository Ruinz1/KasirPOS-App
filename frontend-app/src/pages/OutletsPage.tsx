import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Layers, MapPin, Plus, Users, ArrowRightLeft, Check } from 'lucide-react';
import { MainLayout } from '@/components/layout/MainLayout';
import { useAuth, saveUser } from '@/hooks/useAuth';
import api from '@/lib/api';
import { formatCurrency } from '@/utils/calculations';
import { BUSINESS_TYPE_ICON, BusinessType } from '@/lib/business';
import { BusinessTypePicker } from '@/components/business/BusinessTypePicker';
import { useOutlets, switchOutlet } from '@/components/layout/OutletSwitcher';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';

/**
 * Daftar outlet / cabang milik owner: buka outlet baru (pilih jenis usaha),
 * pindah outlet aktif, atau lihat gabungan semua outlet.
 */
export default function OutletsPage() {
  const { user, isOwner } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data, isLoading } = useOutlets(isOwner());
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', location: '', business_type: '' as BusinessType | '', copy: true, copyMenu: true });

  useEffect(() => {
    if (params.get('new') === '1') {
      setOpen(true);
      params.delete('new');
      setParams(params, { replace: true });
    }
  }, [params, setParams]);

  const createOutlet = useMutation({
    mutationFn: async () => (await api.post('/outlets', {
      name: form.name,
      location: form.location || null,
      business_type: form.business_type,
      copy_settings_from: form.copy ? data?.active_store_id : null,
      copy_menu_from: form.copyMenu ? data?.active_store_id : null,
    })).data,
    onSuccess: (res) => {
      saveUser(res.user);
      toast.success(`Outlet "${res.outlet.name}" dibuka. Anda sekarang di outlet ini.`
        + (res.menu_copy ? ` ${res.menu_copy.copied} menu disalin.` : ''), { duration: 6000 });
      queryClient.clear();
      window.location.href = '/store';
    },
    onError: (error: any) => toast.error(error.response?.data?.message || 'Gagal membuka outlet'),
  });

  if (!isOwner()) {
    return <MainLayout><div className="p-8 text-center text-muted-foreground">Halaman ini khusus owner.</div></MainLayout>;
  }

  const allMode = !!user?.view_all_stores;
  const outlets = data?.outlets ?? [];
  const totalRevenue = outlets.reduce((sum, o) => sum + (o.today_revenue || 0), 0);
  const totalOrders = outlets.reduce((sum, o) => sum + (o.today_orders || 0), 0);

  const handleSwitch = async (target: number | 'all') => {
    try {
      await switchOutlet(target);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Gagal pindah outlet');
    }
  };

  return (
    <MainLayout>
      <div className="p-4 md:p-8 space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">Outlet</h1>
            <p className="text-muted-foreground mt-1">Kelola cabang usaha Anda. Tiap outlet bisa punya jenis usaha berbeda.</p>
          </div>
          <div className="flex gap-2">
            {outlets.length > 1 && (
              <Button variant={allMode ? 'default' : 'outline'} onClick={() => !allMode && handleSwitch('all')}>
                <Layers className="w-4 h-4 mr-2" />
                {allMode ? 'Sedang lihat Semua Outlet' : 'Lihat Semua Outlet'}
              </Button>
            )}
            <Button onClick={() => setOpen(true)}>
              <Plus className="w-4 h-4 mr-2" /> Buka Outlet Baru
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="stat-card">
            <p className="text-sm text-muted-foreground">Jumlah Outlet</p>
            <p className="text-2xl font-bold font-display">{outlets.length}</p>
          </div>
          <div className="stat-card">
            <p className="text-sm text-muted-foreground">Transaksi Hari Ini (semua)</p>
            <p className="text-2xl font-bold font-display">{totalOrders}</p>
          </div>
          <div className="stat-card">
            <p className="text-sm text-muted-foreground">Omzet Hari Ini (semua)</p>
            <p className="text-2xl font-bold font-display text-primary">{formatCurrency(totalRevenue)}</p>
          </div>
        </div>

        {allMode && (
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
            Mode <b>Semua Outlet</b>: dashboard, laporan, inventori & karyawan menampilkan gabungan semua outlet.
            Untuk transaksi kasir atau mengubah pengaturan, pilih salah satu outlet.
          </div>
        )}

        {isLoading ? (
          <div className="text-center py-12 text-muted-foreground">Memuat outlet...</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {outlets.map((outlet) => {
              const isActive = !allMode && outlet.id === data?.active_store_id;
              return (
                <div key={outlet.id} className={`rounded-xl border-2 bg-card p-4 space-y-3 ${isActive ? 'border-primary' : 'border-border'}`}>
                  <div className="flex items-start gap-3">
                    <div className="text-3xl" aria-hidden>{BUSINESS_TYPE_ICON[outlet.business_type] ?? '🏪'}</div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-semibold truncate">{outlet.name}</h3>
                      <Badge variant="secondary" className="text-[11px] mt-1">{outlet.business_type_label}</Badge>
                    </div>
                    {isActive && <Badge className="shrink-0"><Check className="w-3 h-3 mr-1" />Aktif</Badge>}
                  </div>
                  {outlet.location && (
                    <p className="text-xs text-muted-foreground flex items-start gap-1"><MapPin className="w-3 h-3 mt-0.5 shrink-0" />{outlet.location}</p>
                  )}
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-secondary/40 p-2">
                      <p className="text-[11px] text-muted-foreground">Karyawan</p>
                      <p className="font-semibold flex items-center justify-center gap-1"><Users className="w-3 h-3" />{outlet.users_count ?? 0}</p>
                    </div>
                    <div className="rounded-lg bg-secondary/40 p-2">
                      <p className="text-[11px] text-muted-foreground">Trx hari ini</p>
                      <p className="font-semibold">{outlet.today_orders ?? 0}</p>
                    </div>
                    <div className="rounded-lg bg-secondary/40 p-2">
                      <p className="text-[11px] text-muted-foreground">Omzet</p>
                      <p className="font-semibold text-xs leading-6 truncate">{formatCurrency(outlet.today_revenue ?? 0)}</p>
                    </div>
                  </div>
                  <Button
                    className="w-full"
                    variant={isActive ? 'secondary' : 'outline'}
                    disabled={isActive}
                    onClick={() => handleSwitch(outlet.id)}
                  >
                    <ArrowRightLeft className="w-4 h-4 mr-2" />
                    {isActive ? 'Outlet aktif' : 'Masuk ke outlet ini'}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Building2 className="w-5 h-5 text-primary" />Buka Outlet Baru</DialogTitle>
            <DialogDescription>Pilih jenis usaha outlet ini. Modul aplikasi akan menyesuaikan.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Jenis Usaha *</Label>
              <BusinessTypePicker value={form.business_type} onChange={(v) => setForm({ ...form, business_type: v })} />
            </div>
            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="outlet-name">Nama Outlet *</Label>
                <Input id="outlet-name" placeholder="Contoh: Cabang Sudirman" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="outlet-location">Alamat</Label>
                <Input id="outlet-location" placeholder="Alamat outlet" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
              </div>
            </div>
            {data?.active_store_id && (
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div>
                  <p className="text-sm font-medium">Salin pengaturan pajak & ongkir</p>
                  <p className="text-xs text-muted-foreground">Dari outlet aktif saat ini</p>
                </div>
                <Switch checked={form.copy} onCheckedChange={(v) => setForm({ ...form, copy: v })} />
              </div>
            )}
            {data?.active_store_id && (
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div>
                  <p className="text-sm font-medium">Salin semua menu</p>
                  <p className="text-xs text-muted-foreground">
                    Dari "{data.outlets.find((o) => o.id === data.active_store_id)?.name ?? 'outlet aktif'}" — resep, kategori, gambar & varian ikut, stok mulai dari 0.
                    Bisa juga nanti lewat Menu → Salin dari Outlet.
                  </p>
                </div>
                <Switch checked={form.copyMenu} onCheckedChange={(v) => setForm({ ...form, copyMenu: v })} />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
              <Button
                disabled={!form.name.trim() || !form.business_type || createOutlet.isPending}
                onClick={() => createOutlet.mutate()}
              >
                {createOutlet.isPending ? 'Membuka...' : 'Buka Outlet'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </MainLayout>
  );
}
