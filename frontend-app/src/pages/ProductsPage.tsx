import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Barcode, CalendarX, ClipboardCheck,
  Edit2, History, Package, Plus, Search, Trash2,
} from 'lucide-react';
import { MainLayout } from '@/components/layout/MainLayout';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { formatCurrency } from '@/utils/calculations';
import { PRODUCT_UNITS, useBusiness } from '@/lib/business';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';

interface Product {
  id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  category: string;
  unit?: string | null;
  price: number;
  cost_price?: number | null;
  discount_percentage?: number;
  stock?: number | null;
  current_stock?: number | null;
  min_stock?: number | null;
  track_stock?: boolean;
  expired_at?: string | null;
  status?: string;
  uses_ingredients?: boolean;
  parent_id?: number | null;
}

interface Movement {
  id: number;
  type: string;
  quantity: number;
  stock_before: number;
  stock_after: number;
  note?: string | null;
  created_at: string;
  user?: { id: number; name: string } | null;
}

type StockType = 'in' | 'out' | 'adjust';

const STOCK_TYPE_META: Record<StockType, { label: string; hint: string; qtyLabel: string; icon: any }> = {
  in: { label: 'Stok Masuk', hint: 'Barang datang dari supplier', qtyLabel: 'Jumlah masuk', icon: ArrowDownToLine },
  out: { label: 'Stok Keluar', hint: 'Rusak, hilang, kedaluwarsa, dipakai sendiri', qtyLabel: 'Jumlah keluar', icon: ArrowUpFromLine },
  adjust: { label: 'Stok Opname', hint: 'Samakan dengan hasil hitung fisik', qtyLabel: 'Stok fisik sebenarnya', icon: ClipboardCheck },
};

const MOVEMENT_STYLE: Record<string, string> = {
  in: 'text-success', return: 'text-success', sale: 'text-destructive', out: 'text-destructive', adjust: 'text-primary', edit: 'text-warning',
};

const emptyForm = {
  name: '', sku: '', barcode: '', category: '', unit: 'pcs', price: '', cost_price: '',
  discount_percentage: '0', stock: '0', min_stock: '', track_stock: true, expired_at: '',
};

function daysUntil(date?: string | null) {
  if (!date) return null;
  const diff = new Date(date + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime();
  return Math.round(diff / 86400000);
}

export default function ProductsPage() {
  const { hasPermission } = useAuth();
  const { has, itemLabel, type } = useBusiness();
  const queryClient = useQueryClient();
  const isService = type === 'jasa';
  const showExpiry = has('expiry');
  const canManage = hasPermission('manage_menu');
  const canStock = hasPermission('manage_inventory') || hasPermission('manage_menu');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'low' | 'expiring'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [editing, setEditing] = useState<Product | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [stockTarget, setStockTarget] = useState<Product | null>(null);
  const [stockForm, setStockForm] = useState({ type: 'in' as StockType, quantity: '', note: '', cost_price: '', expired_at: '' });
  const [historyTarget, setHistoryTarget] = useState<Product | null>(null);

  const { data: items = [], isLoading } = useQuery<Product[]>({
    queryKey: ['products'],
    queryFn: async () => (await api.get('/menu')).data,
  });

  // Hanya produk berstok langsung (bukan menu resep F&B)
  const products = useMemo(() => items.filter((i) => !i.uses_ingredients), [items]);
  const categories = useMemo(() => [...new Set(products.map((p) => p.category).filter(Boolean))].sort(), [products]);

  const isLow = (p: Product) => p.track_stock !== false && p.min_stock != null && Number(p.current_stock ?? p.stock ?? 0) <= Number(p.min_stock);
  const isExpiring = (p: Product) => {
    const d = daysUntil(p.expired_at);
    return d !== null && d <= 30;
  };

  const filtered = products.filter((p) => {
    const q = search.trim().toLowerCase();
    const matchSearch = !q || p.name.toLowerCase().includes(q) || (p.sku ?? '').toLowerCase() === q || (p.barcode ?? '') === search.trim() || (p.sku ?? '').toLowerCase().includes(q);
    const matchCategory = categoryFilter === 'all' || p.category === categoryFilter;
    const matchFilter = filter === 'all' || (filter === 'low' ? isLow(p) : isExpiring(p));
    return matchSearch && matchCategory && matchFilter;
  });

  const lowCount = products.filter(isLow).length;
  const expiringCount = showExpiry ? products.filter(isExpiring).length : 0;
  const stockValue = products.reduce((sum, p) => p.track_stock === false ? sum : sum + Number(p.current_stock ?? p.stock ?? 0) * Number(p.cost_price ?? 0), 0);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['products'] });
    queryClient.invalidateQueries({ queryKey: ['stock-movements'] });
  };

  const saveProduct = useMutation({
    mutationFn: async () => {
      const payload: any = {
        name: form.name.trim(),
        sku: form.sku.trim() || null,
        barcode: form.barcode.trim() || null,
        category: form.category.trim() || 'Umum',
        unit: form.unit || null,
        price: parseFloat(form.price) || 0,
        cost_price: form.cost_price === '' ? null : parseFloat(form.cost_price),
        discount_percentage: parseFloat(form.discount_percentage) || 0,
        uses_ingredients: false,
        track_stock: form.track_stock,
        min_stock: form.min_stock === '' ? null : parseFloat(form.min_stock),
        expired_at: form.expired_at || null,
        status: 'ready',
      };
      if (!editing) payload.stock = form.track_stock ? parseFloat(form.stock) || 0 : 0;
      return editing ? api.put(`/menu/${editing.id}`, payload) : api.post('/menu', payload);
    },
    onSuccess: () => {
      toast.success(editing ? `${itemLabel} diperbarui` : `${itemLabel} ditambahkan`);
      setFormOpen(false);
      invalidate();
    },
    onError: (error: any) => toast.error(error.response?.data?.message || 'Gagal menyimpan'),
  });

  const deleteProduct = useMutation({
    mutationFn: async (id: number) => api.delete(`/menu/${id}`),
    onSuccess: () => { toast.success('Dihapus'); invalidate(); },
    onError: (error: any) => toast.error(error.response?.data?.message || 'Gagal menghapus'),
  });

  const adjustStock = useMutation({
    mutationFn: async () => api.post(`/products/${stockTarget!.id}/stock`, {
      type: stockForm.type,
      quantity: parseFloat(stockForm.quantity) || 0,
      note: stockForm.note || null,
      cost_price: stockForm.type === 'in' && stockForm.cost_price !== '' ? parseFloat(stockForm.cost_price) : undefined,
      expired_at: stockForm.type === 'in' && stockForm.expired_at ? stockForm.expired_at : undefined,
    }),
    onSuccess: (res) => {
      toast.success(`Stok ${stockTarget?.name} sekarang ${Number(res.data.stock)} ${stockTarget?.unit ?? ''}`);
      setStockTarget(null);
      invalidate();
    },
    onError: (error: any) => toast.error(error.response?.data?.message || 'Gagal mengubah stok'),
  });

  const { data: history, isLoading: historyLoading } = useQuery<{ movements: Movement[]; types: Record<string, string> }>({
    queryKey: ['stock-movements', historyTarget?.id],
    queryFn: async () => (await api.get(`/products/${historyTarget!.id}/stock-movements`)).data,
    enabled: !!historyTarget,
  });

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm, track_stock: !isService, unit: isService ? 'sesi' : 'pcs', category: categoryFilter !== 'all' ? categoryFilter : '' });
    setFormOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      name: p.name, sku: p.sku ?? '', barcode: p.barcode ?? '', category: p.category ?? '', unit: p.unit ?? 'pcs',
      price: String(p.price ?? ''), cost_price: p.cost_price != null ? String(p.cost_price) : '',
      discount_percentage: String(p.discount_percentage ?? 0), stock: String(p.stock ?? 0),
      min_stock: p.min_stock != null ? String(p.min_stock) : '', track_stock: p.track_stock !== false,
      expired_at: p.expired_at ?? '',
    });
    setFormOpen(true);
  };

  const openStock = (p: Product, t: StockType) => {
    setStockTarget(p);
    setStockForm({ type: t, quantity: t === 'adjust' ? String(p.current_stock ?? p.stock ?? 0) : '', note: '', cost_price: p.cost_price != null ? String(p.cost_price) : '', expired_at: '' });
  };

  const margin = (p: Product) => p.cost_price ? Number(p.price) - Number(p.cost_price) : null;

  return (
    <MainLayout>
      <div className="p-4 md:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">{itemLabel === 'Menu' ? 'Produk & Stok' : itemLabel}</h1>
            <p className="text-muted-foreground mt-1">
              {isService ? 'Daftar layanan & tarif, serta barang pendukung yang stoknya dicatat.' : 'Pencatatan barang: harga modal, stok masuk/keluar, opname & kartu stok.'}
            </p>
          </div>
          {canManage && (
            <Button onClick={openCreate}><Plus className="w-4 h-4 mr-2" />Tambah {itemLabel}</Button>
          )}
        </div>

        {/* Ringkasan */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="stat-card">
            <p className="text-sm text-muted-foreground">Jumlah {itemLabel}</p>
            <p className="text-2xl font-bold font-display">{products.length}</p>
          </div>
          <div className="stat-card">
            <p className="text-sm text-muted-foreground">Nilai Stok (modal)</p>
            <p className="text-2xl font-bold font-display text-primary">{formatCurrency(stockValue)}</p>
          </div>
          <button type="button" onClick={() => setFilter(filter === 'low' ? 'all' : 'low')} className={`stat-card text-left ${filter === 'low' ? 'ring-2 ring-warning' : ''}`}>
            <p className="text-sm text-muted-foreground flex items-center gap-1"><AlertTriangle className="w-4 h-4 text-warning" />Stok Menipis</p>
            <p className="text-2xl font-bold font-display">{lowCount}</p>
          </button>
          {showExpiry ? (
            <button type="button" onClick={() => setFilter(filter === 'expiring' ? 'all' : 'expiring')} className={`stat-card text-left ${filter === 'expiring' ? 'ring-2 ring-destructive' : ''}`}>
              <p className="text-sm text-muted-foreground flex items-center gap-1"><CalendarX className="w-4 h-4 text-destructive" />Kedaluwarsa ≤ 30 hari</p>
              <p className="text-2xl font-bold font-display">{expiringCount}</p>
            </button>
          ) : (
            <div className="stat-card">
              <p className="text-sm text-muted-foreground">Kategori</p>
              <p className="text-2xl font-bold font-display">{categories.length}</p>
            </div>
          )}
        </div>

        {/* Filter */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9" placeholder="Cari nama, SKU, atau scan barcode..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="sm:w-48"><SelectValue placeholder="Kategori" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua kategori</SelectItem>
              {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* Tabel */}
        <div className="bg-card rounded-lg border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50">
              <tr>
                <th className="text-left p-3 font-medium">{itemLabel}</th>
                <th className="text-left p-3 font-medium">Kategori</th>
                <th className="text-right p-3 font-medium">Harga Jual</th>
                <th className="text-right p-3 font-medium">Modal / Untung</th>
                <th className="text-right p-3 font-medium">Stok</th>
                {showExpiry && <th className="text-left p-3 font-medium">Kedaluwarsa</th>}
                <th className="text-right p-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">Memuat...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">
                  <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
                  {products.length === 0 ? `Belum ada ${itemLabel.toLowerCase()}.` : 'Tidak ada yang cocok.'}
                </td></tr>
              ) : filtered.map((p) => {
                const stock = Number(p.current_stock ?? p.stock ?? 0);
                const days = daysUntil(p.expired_at);
                const m = margin(p);
                const fromParent = !!p.parent_id;
                return (
                  <tr key={p.id} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="p-3">
                      <p className="font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground flex items-center gap-2">
                        {p.sku && <span>SKU {p.sku}</span>}
                        {p.barcode && <span className="flex items-center gap-0.5"><Barcode className="w-3 h-3" />{p.barcode}</span>}
                      </p>
                    </td>
                    <td className="p-3 text-muted-foreground">{p.category}</td>
                    <td className="p-3 text-right font-medium">{formatCurrency(Number(p.price))}</td>
                    <td className="p-3 text-right">
                      {p.cost_price != null ? (
                        <>
                          <p>{formatCurrency(Number(p.cost_price))}</p>
                          {m !== null && <p className={`text-xs ${m >= 0 ? 'text-success' : 'text-destructive'}`}>{m >= 0 ? '+' : ''}{formatCurrency(m)}</p>}
                        </>
                      ) : <span className="text-muted-foreground">-</span>}
                    </td>
                    <td className="p-3 text-right">
                      {p.track_stock === false ? (
                        <Badge variant="secondary">Tanpa stok</Badge>
                      ) : (
                        <div className="flex flex-col items-end">
                          <span className={`font-semibold ${stock <= 0 ? 'text-destructive' : isLow(p) ? 'text-warning' : ''}`}>
                            {stock} {p.unit ?? ''}
                          </span>
                          {isLow(p) && <span className="text-[11px] text-warning">min. {Number(p.min_stock)}</span>}
                        </div>
                      )}
                    </td>
                    {showExpiry && (
                      <td className="p-3">
                        {p.expired_at ? (
                          <span className={days !== null && days < 0 ? 'text-destructive font-medium' : days !== null && days <= 30 ? 'text-warning font-medium' : ''}>
                            {new Date(p.expired_at + 'T00:00:00').toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                            {days !== null && days < 0 && <span className="block text-[11px]">Sudah lewat</span>}
                            {days !== null && days >= 0 && days <= 30 && <span className="block text-[11px]">{days} hari lagi</span>}
                          </span>
                        ) : <span className="text-muted-foreground">-</span>}
                      </td>
                    )}
                    <td className="p-3">
                      <div className="flex justify-end gap-1 flex-wrap">
                        {canStock && p.track_stock !== false && !fromParent && (
                          <>
                            <Button size="sm" variant="outline" className="h-8" onClick={() => openStock(p, 'in')} title="Stok masuk">
                              <ArrowDownToLine className="w-3.5 h-3.5 sm:mr-1" /><span className="hidden sm:inline">Masuk</span>
                            </Button>
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => openStock(p, 'out')} title="Stok keluar" aria-label="Stok keluar">
                              <ArrowUpFromLine className="w-4 h-4" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => openStock(p, 'adjust')} title="Stok opname" aria-label="Stok opname">
                              <ClipboardCheck className="w-4 h-4" />
                            </Button>
                          </>
                        )}
                        {p.track_stock !== false && (
                          <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setHistoryTarget(p)} title="Kartu stok" aria-label="Kartu stok">
                            <History className="w-4 h-4" />
                          </Button>
                        )}
                        {canManage && (
                          <>
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => openEdit(p)} aria-label="Edit"><Edit2 className="w-4 h-4" /></Button>
                            <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Hapus" onClick={() => confirm(`Hapus "${p.name}"?`) && deleteProduct.mutate(p.id)}>
                              <Trash2 className="w-4 h-4 text-destructive" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Form produk */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${itemLabel}` : `Tambah ${itemLabel}`}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="p-name">Nama *</Label>
              <Input id="p-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={isService ? 'Contoh: Konsultasi Dokter Umum' : 'Contoh: Paracetamol 500mg'} />
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="p-cat">Kategori</Label>
                <Input id="p-cat" list="product-categories" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Contoh: Obat Bebas" />
                <datalist id="product-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              </div>
              <div className="space-y-2">
                <Label>Satuan</Label>
                <Select value={form.unit} onValueChange={(v) => setForm({ ...form, unit: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{PRODUCT_UNITS.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-sku">SKU / Kode</Label>
                <Input id="p-sku" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="Opsional" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-barcode">Barcode</Label>
                <Input id="p-barcode" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="Scan atau ketik" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-price">Harga Jual *</Label>
                <Input id="p-price" type="number" min="0" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-cost">Harga Modal (HPP)</Label>
                <Input id="p-cost" type="number" min="0" value={form.cost_price} onChange={(e) => setForm({ ...form, cost_price: e.target.value })} placeholder="Untuk hitung untung" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="p-disc">Diskon (%)</Label>
                <Input id="p-disc" type="number" min="0" max="100" value={form.discount_percentage} onChange={(e) => setForm({ ...form, discount_percentage: e.target.value })} />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">Lacak stok</p>
                <p className="text-xs text-muted-foreground">Matikan untuk layanan/jasa yang tidak punya stok fisik.</p>
              </div>
              <Switch checked={form.track_stock} onCheckedChange={(v) => setForm({ ...form, track_stock: v })} />
            </div>

            {form.track_stock && (
              <div className="grid sm:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="p-stock">{editing ? 'Stok saat ini' : 'Stok awal'}</Label>
                  <Input id="p-stock" type="number" min="0" value={form.stock} disabled={!!editing} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
                  {editing && <p className="text-[11px] text-muted-foreground">Ubah lewat Stok Masuk/Keluar/Opname.</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="p-min">Stok minimum</Label>
                  <Input id="p-min" type="number" min="0" value={form.min_stock} onChange={(e) => setForm({ ...form, min_stock: e.target.value })} placeholder="Peringatan" />
                </div>
                {showExpiry && (
                  <div className="space-y-2">
                    <Label htmlFor="p-exp">Kedaluwarsa</Label>
                    <Input id="p-exp" type="date" value={form.expired_at} onChange={(e) => setForm({ ...form, expired_at: e.target.value })} />
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setFormOpen(false)}>Batal</Button>
              <Button disabled={!form.name.trim() || form.price === '' || saveProduct.isPending} onClick={() => saveProduct.mutate()}>
                {saveProduct.isPending ? 'Menyimpan...' : 'Simpan'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Ubah stok */}
      <Dialog open={!!stockTarget} onOpenChange={(o) => !o && setStockTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{STOCK_TYPE_META[stockForm.type].label}</DialogTitle>
            <DialogDescription>
              {stockTarget?.name} — stok sekarang <b>{Number(stockTarget?.current_stock ?? stockTarget?.stock ?? 0)} {stockTarget?.unit ?? ''}</b>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(STOCK_TYPE_META) as StockType[]).map((t) => {
                const Icon = STOCK_TYPE_META[t].icon;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setStockForm({ ...stockForm, type: t, quantity: t === 'adjust' ? String(stockTarget?.current_stock ?? stockTarget?.stock ?? 0) : '' })}
                    className={`rounded-lg border-2 p-2 text-xs font-medium flex flex-col items-center gap-1 ${stockForm.type === t ? 'border-primary bg-primary/5' : 'border-border'}`}
                  >
                    <Icon className="w-4 h-4" />{STOCK_TYPE_META[t].label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">{STOCK_TYPE_META[stockForm.type].hint}</p>
            <div className="space-y-2">
              <Label htmlFor="s-qty">{STOCK_TYPE_META[stockForm.type].qtyLabel}</Label>
              <Input id="s-qty" type="number" min="0" autoFocus value={stockForm.quantity} onChange={(e) => setStockForm({ ...stockForm, quantity: e.target.value })} />
            </div>
            {stockForm.type === 'in' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="s-cost">Harga modal baru</Label>
                  <Input id="s-cost" type="number" min="0" value={stockForm.cost_price} onChange={(e) => setStockForm({ ...stockForm, cost_price: e.target.value })} />
                </div>
                {showExpiry && (
                  <div className="space-y-2">
                    <Label htmlFor="s-exp">Kedaluwarsa</Label>
                    <Input id="s-exp" type="date" value={stockForm.expired_at} onChange={(e) => setStockForm({ ...stockForm, expired_at: e.target.value })} />
                  </div>
                )}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="s-note">Catatan</Label>
              <Input id="s-note" value={stockForm.note} onChange={(e) => setStockForm({ ...stockForm, note: e.target.value })} placeholder={stockForm.type === 'in' ? 'Mis. dari supplier / no. faktur' : 'Alasan'} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setStockTarget(null)}>Batal</Button>
              <Button disabled={stockForm.quantity === '' || adjustStock.isPending} onClick={() => adjustStock.mutate()}>Simpan</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Kartu stok */}
      <Dialog open={!!historyTarget} onOpenChange={(o) => !o && setHistoryTarget(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Kartu Stok — {historyTarget?.name}</DialogTitle>
            <DialogDescription>Riwayat 300 perubahan stok terakhir</DialogDescription>
          </DialogHeader>
          {historyLoading ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Memuat...</p>
          ) : (history?.movements.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Belum ada riwayat stok.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b">
                  <tr>
                    <th className="text-left p-2 font-medium">Waktu</th>
                    <th className="text-left p-2 font-medium">Jenis</th>
                    <th className="text-right p-2 font-medium">Jumlah</th>
                    <th className="text-right p-2 font-medium">Sisa</th>
                    <th className="text-left p-2 font-medium">Catatan</th>
                  </tr>
                </thead>
                <tbody>
                  {history!.movements.map((m) => {
                    const delta = m.stock_after - m.stock_before;
                    return (
                      <tr key={m.id} className="border-b last:border-0">
                        <td className="p-2 whitespace-nowrap text-xs">{new Date(m.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</td>
                        <td className={`p-2 font-medium ${MOVEMENT_STYLE[m.type] ?? ''}`}>{history!.types[m.type] ?? m.type}</td>
                        <td className="p-2 text-right">{delta > 0 ? '+' : ''}{delta}</td>
                        <td className="p-2 text-right font-semibold">{m.stock_after}</td>
                        <td className="p-2 text-xs text-muted-foreground">{[m.note, m.user?.name].filter(Boolean).join(' · ') || '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </MainLayout>
  );
}
