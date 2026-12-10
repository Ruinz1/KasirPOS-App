import { useEffect, useMemo, useState } from 'react';
import { MainLayout } from '@/components/layout/MainLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CardGridSkeleton } from '@/components/skeletons';
import { BadgePercent, CalendarRange, Gift, Pencil, Plus, Search, ShieldCheck, Store as StoreIcon, Tag, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import Swal from 'sweetalert2';
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { formatCurrency } from '@/utils/calculations';
import {
    type Promo,
    type PromoApplyMode,
    type PromoType,
    type QuotaUnit,
    PROMO_STATUS_LABEL,
    quotaUnitLabel,
    PROMO_TYPE_LABEL,
    promoApi,
    promoRuleText,
} from '@/lib/promo';

interface MenuOption {
    id: number;
    name: string;
    price: number;
    final_price: number;
    store_id: number;
    category: string;
}

/** Pilihan menu dicatat per NAMA: menu tersimpan per outlet, nama yang sama = menu yang sama. */
interface MenuPick {
    selected: boolean;
    promo_price: string;
}

interface FormState {
    name: string;
    description: string;
    type: PromoType;
    apply_mode: PromoApplyMode;
    verification_note: string;
    start_date: string;
    days: string;
    use_quota: boolean;
    daily_quota: string;
    quota_unit: QuotaUnit;
    buy_qty: string;
    free_qty: string;
    limit_per_order: boolean;
    max_per_order: string;
    is_active: boolean;
    store_ids: number[];
    menus: Record<string, MenuPick>;
}

const today = () => format(new Date(), 'yyyy-MM-dd');

const emptyForm = (storeIds: number[]): FormState => ({
    name: '',
    description: '',
    type: 'special_price',
    apply_mode: 'auto',
    verification_note: '',
    start_date: today(),
    days: '7',
    use_quota: false,
    daily_quota: '100',
    quota_unit: 'portion',
    buy_qty: '2',
    free_qty: '1',
    limit_per_order: true,
    max_per_order: '1',
    is_active: true,
    store_ids: storeIds,
    menus: {},
});

const fmtDate = (d: string) => format(parseISO(d), 'd MMM yyyy', { locale: idLocale });

const STATUS_CLASS: Record<Promo['status'], string> = {
    active: 'bg-green-100 text-green-700 border-green-300 dark:bg-green-900/30 dark:text-green-300 dark:border-green-800',
    scheduled: 'bg-blue-100 text-blue-700 border-blue-300 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800',
    ended: 'bg-muted text-muted-foreground border-border',
    inactive: 'bg-muted text-muted-foreground border-border',
};

export default function PromosPage() {
    const [promos, setPromos] = useState<Promo[]>([]);
    const [loading, setLoading] = useState(true);
    const [stores, setStores] = useState<Array<{ id: number; name: string }>>([]);
    const [menuOptions, setMenuOptions] = useState<MenuOption[]>([]);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editTarget, setEditTarget] = useState<Promo | null>(null);
    const [form, setForm] = useState<FormState>(emptyForm([]));
    const [menuSearch, setMenuSearch] = useState('');
    const [saving, setSaving] = useState(false);

    const fetchPromos = async () => {
        try {
            const res = await promoApi.list();
            setPromos(res.data);
        } catch {
            toast.error('Gagal memuat promo');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchPromos();
        promoApi.options()
            .then(res => {
                setStores(res.data.stores);
                setMenuOptions(res.data.menu_items);
            })
            .catch(() => toast.error('Gagal memuat daftar outlet & menu'));
    }, []);

    const storeName = (id: number) => stores.find(s => s.id === id)?.name ?? `Outlet #${id}`;

    // ── Menu per nama, hanya dari outlet yang dipilih ──
    const menuGroups = useMemo(() => {
        const map = new Map<string, MenuOption[]>();
        menuOptions
            .filter(m => form.store_ids.includes(m.store_id))
            .forEach(m => {
                const list = map.get(m.name) ?? [];
                list.push(m);
                map.set(m.name, list);
            });
        return Array.from(map.entries())
            .map(([name, items]) => ({ name, items }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [menuOptions, form.store_ids]);

    const visibleGroups = menuGroups.filter(g => g.name.toLowerCase().includes(menuSearch.trim().toLowerCase()));
    const selectedCount = menuGroups.filter(g => form.menus[g.name]?.selected).length;

    const endDate = useMemo(() => {
        const days = Math.max(1, parseInt(form.days || '1', 10) || 1);
        try {
            return format(addDays(parseISO(form.start_date), days - 1), 'yyyy-MM-dd');
        } catch {
            return form.start_date;
        }
    }, [form.start_date, form.days]);

    const openCreate = () => {
        setEditTarget(null);
        setForm(emptyForm(stores.length === 1 ? [stores[0].id] : []));
        setMenuSearch('');
        setDialogOpen(true);
    };

    const openEdit = (promo: Promo) => {
        const menus: Record<string, MenuPick> = {};
        promo.menu_items.forEach(m => {
            menus[m.name] = {
                selected: true,
                promo_price: m.promo_price !== null ? String(Math.round(m.promo_price)) : '',
            };
        });
        setEditTarget(promo);
        setForm({
            name: promo.name,
            description: promo.description ?? '',
            type: promo.type,
            apply_mode: promo.apply_mode,
            verification_note: promo.verification_note ?? '',
            start_date: promo.start_date,
            days: String(differenceInCalendarDays(parseISO(promo.end_date), parseISO(promo.start_date)) + 1),
            use_quota: promo.daily_quota !== null,
            daily_quota: String(promo.daily_quota ?? 100),
            quota_unit: promo.quota_unit ?? 'portion',
            buy_qty: String(promo.buy_qty ?? 2),
            free_qty: String(promo.free_qty ?? 1),
            limit_per_order: promo.max_per_order !== null,
            max_per_order: String(promo.max_per_order ?? 1),
            is_active: promo.is_active,
            store_ids: promo.stores.map(s => s.id),
            menus,
        });
        setMenuSearch('');
        setDialogOpen(true);
    };

    const setMenu = (name: string, patch: Partial<MenuPick>) =>
        setForm(prev => ({
            ...prev,
            menus: { ...prev.menus, [name]: { selected: false, promo_price: '', ...prev.menus[name], ...patch } },
        }));

    const toggleStore = (id: number, on: boolean) =>
        setForm(prev => ({
            ...prev,
            store_ids: on ? [...prev.store_ids, id] : prev.store_ids.filter(s => s !== id),
        }));

    const handleSave = async () => {
        if (!form.name.trim()) return toast.error('Nama promo wajib diisi');
        if (form.store_ids.length === 0) return toast.error('Pilih minimal satu outlet');

        const picked = menuGroups.filter(g => form.menus[g.name]?.selected);
        if (picked.length === 0) return toast.error('Pilih minimal satu menu');

        const menuItems: Array<{ id: number; promo_price?: number }> = [];
        for (const group of picked) {
            const pick = form.menus[group.name];
            if (form.type === 'special_price') {
                const price = Number(pick.promo_price);
                if (!pick.promo_price || Number.isNaN(price) || price < 0) {
                    return toast.error(`Isi harga promo untuk ${group.name}`);
                }
                const tooHigh = group.items.find(m => price >= m.final_price);
                if (tooHigh) {
                    return toast.error(`Harga promo ${group.name} harus di bawah harga normal (${formatCurrency(tooHigh.final_price)})`);
                }
                group.items.forEach(m => menuItems.push({ id: m.id, promo_price: price }));
            } else {
                group.items.forEach(m => menuItems.push({ id: m.id }));
            }
        }

        const payload = {
            name: form.name.trim(),
            description: form.description.trim() || null,
            type: form.type,
            apply_mode: form.apply_mode,
            verification_note: form.apply_mode === 'manual' ? (form.verification_note.trim() || null) : null,
            start_date: form.start_date,
            end_date: endDate,
            daily_quota: form.use_quota ? Number(form.daily_quota) || null : null,
            quota_unit: form.quota_unit,
            buy_qty: form.type === 'buy_get' ? Number(form.buy_qty) : null,
            free_qty: form.type === 'buy_get' ? Number(form.free_qty) : null,
            max_per_order: form.type === 'buy_get' && form.limit_per_order ? Number(form.max_per_order) || 1 : null,
            is_active: form.is_active,
            store_ids: form.store_ids,
            menu_items: menuItems,
        };

        setSaving(true);
        try {
            if (editTarget) {
                await promoApi.update(editTarget.id, payload);
                toast.success('Promo diperbarui');
            } else {
                await promoApi.create(payload);
                toast.success('Promo dibuat');
            }
            setDialogOpen(false);
            fetchPromos();
        } catch (err) {
            const data = (err as { response?: { data?: { errors?: Record<string, string[]>; message?: string } } }).response?.data;
            const first = data?.errors ? Object.values(data.errors)[0]?.[0] : null;
            toast.error(first || data?.message || 'Gagal menyimpan promo');
        } finally {
            setSaving(false);
        }
    };

    const handleToggle = async (promo: Promo, active: boolean) => {
        setPromos(prev => prev.map(p => (p.id === promo.id ? { ...p, is_active: active } : p)));
        try {
            await promoApi.setActive(promo.id, active);
            fetchPromos();
        } catch {
            toast.error('Gagal mengubah status promo');
            fetchPromos();
        }
    };

    const handleDelete = async (promo: Promo) => {
        const confirm = await Swal.fire({
            title: `Hapus promo "${promo.name}"?`,
            text: 'Nota yang sudah memakai promo ini tetap tersimpan apa adanya.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Hapus',
            cancelButtonText: 'Batal',
            confirmButtonColor: '#dc2626',
        });
        if (!confirm.isConfirmed) return;
        try {
            await promoApi.remove(promo.id);
            toast.success('Promo dihapus');
            fetchPromos();
        } catch {
            toast.error('Gagal menghapus promo');
        }
    };

    return (
        <MainLayout>
            <div className="p-4 md:p-6 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h1 className="text-2xl font-bold flex items-center gap-2">
                            <BadgePercent className="w-6 h-6 text-primary" /> Promo
                        </h1>
                        <p className="text-sm text-muted-foreground mt-1">
                            Harga khusus (mis. promo pembukaan 100 porsi pertama per hari) atau beli X gratis Y,
                            per outlet dan dalam jangka waktu tertentu.
                        </p>
                    </div>
                    <Button onClick={openCreate} className="gap-2">
                        <Plus className="w-4 h-4" /> Buat Promo
                    </Button>
                </div>

                {loading ? (
                    <CardGridSkeleton />
                ) : promos.length === 0 ? (
                    <div className="border border-dashed rounded-xl p-10 text-center text-muted-foreground">
                        <Gift className="w-10 h-10 mx-auto mb-3 opacity-50" />
                        <p className="font-medium">Belum ada promo</p>
                        <p className="text-sm mt-1">Buat promo pertama Anda, mis. "Promo Pembukaan" atau "Beli 2 Gratis 1".</p>
                    </div>
                ) : (
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {promos.map(promo => (
                            <div key={promo.id} className={`rounded-xl border bg-card p-4 space-y-3 ${promo.status === 'ended' || !promo.is_active ? 'opacity-70' : ''}`}>
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <h3 className="font-semibold truncate">{promo.name}</h3>
                                        <div className="flex flex-wrap gap-1.5 mt-1">
                                            <Badge variant="outline" className={STATUS_CLASS[promo.status]}>
                                                {PROMO_STATUS_LABEL[promo.status]}
                                            </Badge>
                                            <Badge variant="outline">{PROMO_TYPE_LABEL[promo.type]}</Badge>
                                            {promo.apply_mode === 'manual' ? (
                                                <Badge variant="outline" className="gap-1"><ShieldCheck className="w-3 h-3" /> Dicek kasir</Badge>
                                            ) : (
                                                <Badge variant="outline" className="gap-1"><Zap className="w-3 h-3" /> Otomatis</Badge>
                                            )}
                                        </div>
                                    </div>
                                    <Switch checked={promo.is_active} onCheckedChange={(v) => handleToggle(promo, v)} />
                                </div>

                                <div className="text-sm space-y-1.5">
                                    <p className="flex items-center gap-1.5 text-muted-foreground">
                                        <CalendarRange className="w-3.5 h-3.5" />
                                        {fmtDate(promo.start_date)} – {fmtDate(promo.end_date)}
                                        <span className="text-xs">({differenceInCalendarDays(parseISO(promo.end_date), parseISO(promo.start_date)) + 1} hari)</span>
                                    </p>
                                    <p className="flex items-center gap-1.5 text-muted-foreground">
                                        <StoreIcon className="w-3.5 h-3.5" />
                                        {promo.stores.map(s => s.name).join(', ')}
                                    </p>
                                    <p className="flex items-center gap-1.5 text-muted-foreground">
                                        <Tag className="w-3.5 h-3.5" /> {promoRuleText(promo)}
                                    </p>
                                    {promo.apply_mode === 'manual' && promo.verification_note && (
                                        <p className="text-xs rounded-md bg-amber-50 text-amber-800 border border-amber-200 px-2 py-1 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900">
                                            Syarat: {promo.verification_note}
                                        </p>
                                    )}
                                </div>

                                {/* Menu yang ikut (per nama) */}
                                <div className="flex flex-wrap gap-1">
                                    {Array.from(new Map(promo.menu_items.map(m => [m.name, m])).values()).slice(0, 8).map(m => (
                                        <span key={m.name} className="text-xs rounded-md bg-secondary px-2 py-0.5">
                                            {m.name}
                                            {m.promo_price !== null && (
                                                <>
                                                    {' '}<span className="line-through text-muted-foreground">{formatCurrency(m.price)}</span>{' '}
                                                    <span className="font-semibold text-destructive">{formatCurrency(m.promo_price)}</span>
                                                </>
                                            )}
                                        </span>
                                    ))}
                                    {new Set(promo.menu_items.map(m => m.name)).size > 8 && (
                                        <span className="text-xs text-muted-foreground">+{new Set(promo.menu_items.map(m => m.name)).size - 8} menu</span>
                                    )}
                                </div>

                                {/* Pemakaian hari ini per outlet */}
                                {promo.status === 'active' && (
                                    <div className="space-y-1.5">
                                        {promo.stores.map(s => {
                                            const todayRow = promo.today.find(t => t.store_id === s.id);
                                            // Kuota per nota dihitung dari jumlah nota, per porsi dari jumlah porsi.
                                            const used = (promo.quota_unit === 'order' ? todayRow?.orders : todayRow?.units) ?? 0;
                                            const pct = promo.daily_quota ? Math.min(100, (used / promo.daily_quota) * 100) : 0;
                                            return (
                                                <div key={s.id} className="text-xs">
                                                    <div className="flex justify-between">
                                                        <span className="text-muted-foreground">{promo.stores.length > 1 ? s.name : 'Hari ini'}</span>
                                                        <span className="font-medium tabular-nums">
                                                            {used}{promo.daily_quota ? ` / ${promo.daily_quota}` : ''} {promo.daily_quota ? quotaUnitLabel(promo.quota_unit) : 'porsi'}
                                                        </span>
                                                    </div>
                                                    {promo.daily_quota && (
                                                        <div className="h-1.5 rounded-full bg-secondary mt-1 overflow-hidden">
                                                            <div className={`h-full ${pct >= 100 ? 'bg-destructive' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                <div className="flex items-center justify-between pt-2 border-t text-xs text-muted-foreground">
                                    <span>
                                        {promo.totals.orders} transaksi · hemat {formatCurrency(promo.totals.discount)}
                                    </span>
                                    <div className="flex gap-1">
                                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => openEdit(promo)} title="Ubah">
                                            <Pencil className="w-4 h-4" />
                                        </Button>
                                        <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => handleDelete(promo)} title="Hapus">
                                            <Trash2 className="w-4 h-4" />
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Form promo ── */}
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{editTarget ? 'Ubah Promo' : 'Buat Promo'}</DialogTitle>
                        <DialogDescription>Promo langsung berlaku di kasir outlet terpilih selama periodenya.</DialogDescription>
                    </DialogHeader>

                    <div className="space-y-5">
                        <div className="space-y-2">
                            <Label>Nama promo</Label>
                            <Input
                                value={form.name}
                                onChange={e => setForm({ ...form, name: e.target.value })}
                                placeholder="mis. Promo Pembukaan Outlet Baru"
                                maxLength={100}
                            />
                        </div>

                        {/* Jenis promo */}
                        <div className="space-y-2">
                            <Label>Jenis promo</Label>
                            <div className="grid grid-cols-2 gap-2">
                                {([
                                    ['special_price', 'Harga Khusus', 'Harga menu dipotong, mis. 20rb → 15rb'],
                                    ['buy_get', 'Beli X Gratis Y', 'Mis. beli 2 gratis 1 (termurah gratis)'],
                                ] as const).map(([value, title, desc]) => (
                                    <button
                                        key={value}
                                        type="button"
                                        onClick={() => setForm({ ...form, type: value })}
                                        className={`text-left rounded-lg border p-3 transition-colors ${form.type === value ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-secondary/50'}`}
                                    >
                                        <p className="font-medium text-sm">{title}</p>
                                        <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
                                    </button>
                                ))}
                            </div>
                        </div>

                        {form.type === 'buy_get' && (
                            <div className="grid grid-cols-2 gap-3 rounded-lg border p-3">
                                <div className="space-y-1.5">
                                    <Label className="text-xs">Beli (porsi)</Label>
                                    <Input type="number" min={1} value={form.buy_qty} onChange={e => setForm({ ...form, buy_qty: e.target.value })} />
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-xs">Gratis (porsi)</Label>
                                    <Input type="number" min={1} value={form.free_qty} onChange={e => setForm({ ...form, free_qty: e.target.value })} />
                                </div>
                                <div className="col-span-2 flex items-center justify-between gap-3">
                                    <Label className="text-sm font-normal">
                                        Batasi per transaksi
                                        <span className="block text-xs text-muted-foreground">Mati = berlaku kelipatan (pesan 6 gratis 2, dst).</span>
                                    </Label>
                                    <div className="flex items-center gap-2">
                                        {form.limit_per_order && (
                                            <Input
                                                type="number" min={1} className="w-20 h-8"
                                                value={form.max_per_order}
                                                onChange={e => setForm({ ...form, max_per_order: e.target.value })}
                                            />
                                        )}
                                        <Switch checked={form.limit_per_order} onCheckedChange={v => setForm({ ...form, limit_per_order: v })} />
                                    </div>
                                </div>
                                <p className="col-span-2 text-xs text-muted-foreground">
                                    Pelanggan memesan {Number(form.buy_qty || 0) + Number(form.free_qty || 0)} porsi menu promo,
                                    {' '}{form.free_qty || 0} porsi termurah jadi gratis.
                                </p>
                            </div>
                        )}

                        {/* Outlet */}
                        <div className="space-y-2">
                            <Label>Berlaku di outlet</Label>
                            <div className="flex flex-wrap gap-2">
                                {stores.map(s => (
                                    <label key={s.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer ${form.store_ids.includes(s.id) ? 'border-primary bg-primary/5' : ''}`}>
                                        <Checkbox checked={form.store_ids.includes(s.id)} onCheckedChange={v => toggleStore(s.id, !!v)} />
                                        {s.name}
                                    </label>
                                ))}
                            </div>
                        </div>

                        {/* Periode */}
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label>Mulai tanggal</Label>
                                <Input type="date" value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value })} />
                            </div>
                            <div className="space-y-1.5">
                                <Label>Berlaku selama (hari)</Label>
                                <Input type="number" min={1} max={3650} value={form.days} onChange={e => setForm({ ...form, days: e.target.value })} />
                            </div>
                            <p className="col-span-2 text-xs text-muted-foreground -mt-1">
                                Promo berlaku {fmtDate(form.start_date)} s/d {fmtDate(endDate)}.
                            </p>
                        </div>

                        {/* Kuota harian */}
                        <div className="rounded-lg border p-3 space-y-2">
                            <div className="flex items-center justify-between gap-3">
                                <Label className="text-sm font-normal">
                                    Batasi kuota per hari
                                    <span className="block text-xs text-muted-foreground">
                                        Mis. 100 porsi atau 100 pesanan pertama setiap hari, dihitung per outlet. Setelah habis, harga kembali normal.
                                    </span>
                                </Label>
                                <Switch checked={form.use_quota} onCheckedChange={v => setForm({ ...form, use_quota: v })} />
                            </div>
                            {form.use_quota && (
                                <>
                                    <div className="grid grid-cols-2 gap-2">
                                        {([
                                            ['portion', 'Per porsi', form.type === 'buy_get' ? 'Dihitung dari porsi gratis' : 'Dihitung dari porsi berharga promo'],
                                            ['order', 'Per nota', 'Dihitung dari jumlah pesanan; semua porsi promo di nota itu ikut'],
                                        ] as const).map(([value, title, desc]) => (
                                            <button
                                                key={value}
                                                type="button"
                                                onClick={() => setForm({ ...form, quota_unit: value })}
                                                className={`text-left rounded-lg border p-2.5 transition-colors ${form.quota_unit === value ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-secondary/50'}`}
                                            >
                                                <p className="font-medium text-sm">{title}</p>
                                                <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
                                            </button>
                                        ))}
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Input type="number" min={1} className="w-28" value={form.daily_quota} onChange={e => setForm({ ...form, daily_quota: e.target.value })} />
                                        <span className="text-sm text-muted-foreground">
                                            {form.quota_unit === 'order'
                                                ? 'nota pertama per hari per outlet'
                                                : `porsi ${form.type === 'buy_get' ? 'gratis ' : ''}per hari per outlet (gabungan semua menu promo)`}
                                        </span>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* Cara pakai di kasir */}
                        <div className="space-y-2">
                            <Label>Cara pakai di kasir</Label>
                            <div className="grid grid-cols-2 gap-2">
                                {([
                                    ['auto', 'Otomatis', 'Langsung berlaku untuk semua pembeli'],
                                    ['manual', 'Dicek kasir', 'Kasir memilih promo setelah cek syarat (mis. postingan IG)'],
                                ] as const).map(([value, title, desc]) => (
                                    <button
                                        key={value}
                                        type="button"
                                        onClick={() => setForm({ ...form, apply_mode: value })}
                                        className={`text-left rounded-lg border p-3 transition-colors ${form.apply_mode === value ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-secondary/50'}`}
                                    >
                                        <p className="font-medium text-sm">{title}</p>
                                        <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
                                    </button>
                                ))}
                            </div>
                            {form.apply_mode === 'manual' && (
                                <Input
                                    value={form.verification_note}
                                    onChange={e => setForm({ ...form, verification_note: e.target.value })}
                                    placeholder="Syarat yang dicek kasir, mis. Tunjukkan postingan IG yang tag @akuntoko"
                                    maxLength={255}
                                />
                            )}
                        </div>

                        {/* Menu */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <Label>Menu yang ikut promo</Label>
                                <span className="text-xs text-muted-foreground">{selectedCount} dipilih</span>
                            </div>
                            {form.store_ids.length === 0 ? (
                                <p className="text-sm text-muted-foreground border border-dashed rounded-lg p-4 text-center">Pilih outlet dulu.</p>
                            ) : (
                                <>
                                    <div className="relative">
                                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                        <Input className="pl-9" placeholder="Cari menu…" value={menuSearch} onChange={e => setMenuSearch(e.target.value)} />
                                    </div>
                                    <div className="border rounded-lg divide-y max-h-72 overflow-y-auto">
                                        {visibleGroups.length === 0 && (
                                            <p className="text-sm text-muted-foreground p-4 text-center">Menu tidak ditemukan.</p>
                                        )}
                                        {visibleGroups.map(group => {
                                            const pick = form.menus[group.name];
                                            const prices = Array.from(new Set(group.items.map(m => m.final_price)));
                                            const missing = form.store_ids.filter(id => !group.items.some(m => m.store_id === id));
                                            return (
                                                <div key={group.name} className="flex items-center gap-3 px-3 py-2">
                                                    <Checkbox
                                                        checked={!!pick?.selected}
                                                        onCheckedChange={v => setMenu(group.name, { selected: !!v })}
                                                    />
                                                    <div className="flex-1 min-w-0">
                                                        <p className="text-sm font-medium truncate">{group.name}</p>
                                                        <p className="text-xs text-muted-foreground">
                                                            {prices.length === 1
                                                                ? formatCurrency(prices[0])
                                                                : `${formatCurrency(Math.min(...prices))} – ${formatCurrency(Math.max(...prices))}`}
                                                            {missing.length > 0 && form.store_ids.length > 1 && (
                                                                <span className="text-amber-600"> · tidak ada di {missing.map(storeName).join(', ')}</span>
                                                            )}
                                                        </p>
                                                    </div>
                                                    {form.type === 'special_price' && pick?.selected && (
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="text-xs text-muted-foreground">Harga promo</span>
                                                            <Input
                                                                type="number" min={0} className="w-28 h-8"
                                                                value={pick.promo_price}
                                                                onChange={e => setMenu(group.name, { promo_price: e.target.value })}
                                                                placeholder="15000"
                                                            />
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </>
                            )}
                        </div>

                        <div className="space-y-2">
                            <Label>Keterangan (opsional)</Label>
                            <Textarea
                                rows={2}
                                value={form.description}
                                onChange={e => setForm({ ...form, description: e.target.value })}
                                placeholder="Catatan internal untuk tim"
                            />
                        </div>

                        <div className="flex items-center justify-between">
                            <Label className="font-normal">Promo aktif</Label>
                            <Switch checked={form.is_active} onCheckedChange={v => setForm({ ...form, is_active: v })} />
                        </div>

                        <div className="flex gap-2 pt-2">
                            <Button variant="outline" className="flex-1" onClick={() => setDialogOpen(false)}>Batal</Button>
                            <Button className="flex-1" onClick={handleSave} disabled={saving}>
                                {saving ? 'Menyimpan…' : editTarget ? 'Simpan Perubahan' : 'Buat Promo'}
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </MainLayout>
    );
}
