import { useState, useMemo, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '@/lib/api';
import { MainLayout } from '@/components/layout/MainLayout';
import { formatCurrency } from '@/utils/calculations';
import { useVisiblePolling } from '@/hooks/useVisiblePolling';
import { PayBatchDialog } from '@/components/PayBatchDialog';
import { PaymentOrderReceipt, type PaymentReceiptData } from '@/components/PaymentOrderReceipt';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CardGridSkeleton } from '@/components/skeletons';
import { toast } from 'sonner';
import {
    HandCoins, Plus, Search, CheckCircle2, AlertCircle, Clock,
    Utensils, ShoppingBag, Bike, Banknote, CreditCard, QrCode, Printer, Receipt,
} from 'lucide-react';
import {
    Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import type { QueueBatch } from '@/hooks/useQueueBoard';

/**
 * Tab Pembayaran — layar khusus pelunasan & tambah pesanan.
 *
 * Halaman Kasir fokus MEMBUAT pesanan baru. Layar ini fokus pada pesanan yang
 * SUDAH ada: mana yang belum dibayar, mana yang sudah, dan mana yang punya
 * tambahan belum dibayar — lalu melunasinya dalam dua ketukan.
 *
 * Tiga status dibedakan dengan warna & label tegas:
 *   - Belum Bayar  (merah)  : pesanan pokok belum lunas
 *   - Ada Tambahan (kuning) : pokok sudah lunas, tapi ada tambahan belum dibayar
 *   - Lunas        (hijau)  : semuanya sudah dibayar
 */

type PayState = 'unpaid' | 'addon_due' | 'paid';

interface PaymentOrder {
    id: number;
    daily_number: number;
    customer_name: string | null;
    order_type: 'dine_in' | 'takeaway' | 'delivery';
    table: { id: number; table_number: string } | null;
    created_at: string;
    total: number;
    payment_status: 'paid' | 'pending';
    payment_method: string | null;
    queue_status: string;
    items: PaymentItem[];
    batches: QueueBatch[];
    pay_state: PayState;
    outstanding: number;
    unpaid_batch_count: number;
    // Rincian untuk nota
    subtotal: number;
    discount_amount: number;
    promo_discount: number;
    tax_amount: number;
    tax_percentage: number;
    tax_inclusive: boolean;
    paid_amount: number;
    change_amount: number;
    parking_fee: number;
    delivery_fee: number;
    cashier_name: string | null;
}

interface PaymentItem {
    id: number;
    quantity: number;
    price: number | string;
    note: string | null;
    is_takeaway?: boolean;
    menu_item: { id: number; name: string; category?: string } | null;
}

interface Summary {
    unpaid: number;
    addon_due: number;
    paid: number;
    outstanding_total: number;
}

const ORDER_TYPE_META: Record<string, { label: string; icon: typeof Utensils }> = {
    dine_in: { label: 'Makan di Tempat', icon: Utensils },
    takeaway: { label: 'Bungkus', icon: ShoppingBag },
    delivery: { label: 'Delivery', icon: Bike },
};

/** Warna & label per status bayar — dipakai kartu, badge, dan filter. */
const STATE_META: Record<PayState, { label: string; badge: string; ring: string }> = {
    unpaid: {
        label: 'Belum Bayar',
        badge: 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30',
        ring: 'border-red-500/40',
    },
    addon_due: {
        label: 'Ada Tambahan',
        badge: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
        ring: 'border-amber-500/40',
    },
    paid: {
        label: 'Lunas',
        badge: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
        ring: 'border-border',
    },
};

const timeOf = (iso: string) =>
    new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

export default function PaymentPage() {
    const navigate = useNavigate();
    const [orders, setOrders] = useState<PaymentOrder[]>([]);
    const [summary, setSummary] = useState<Summary | null>(null);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<PayState | 'all'>('all');

    // Dialog pelunasan pesanan pokok
    const [payOrder, setPayOrder] = useState<PaymentOrder | null>(null);
    const [method, setMethod] = useState<'cash' | 'card' | 'qris'>('cash');
    const [cashGiven, setCashGiven] = useState('');
    const [saving, setSaving] = useState(false);

    // Dialog bayar tambahan (komponen yang sudah ada)
    const [payBatch, setPayBatch] = useState<{ batch: QueueBatch; order: PaymentOrder } | null>(null);
    /** Pesanan yang notanya sedang disiapkan untuk dicetak */
    const [printData, setPrintData] = useState<PaymentReceiptData | null>(null);
    /** Pesanan yang notanya sedang dibuka di jendela */
    const [notaOrder, setNotaOrder] = useState<PaymentOrder | null>(null);

    const fetchOrders = useCallback(async (silent = false) => {
        try {
            if (!silent) setLoading(true);
            const { data } = await api.get('/payment-tab/orders');
            setOrders(data.orders ?? []);
            setSummary(data.summary ?? null);
        } catch {
            if (!silent) toast.error('Gagal memuat daftar pembayaran');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchOrders(); }, [fetchOrders]);

    // Auto-refresh yang berhenti saat tab tidak terlihat
    useVisiblePolling(() => fetchOrders(true), 15000);

    const visible = useMemo(() => {
        const q = search.trim().toLowerCase();
        return orders.filter(o => {
            if (filter !== 'all' && o.pay_state !== filter) return false;
            if (!q) return true;
            return (
                String(o.daily_number).includes(q)
                || (o.customer_name ?? '').toLowerCase().includes(q)
                || (o.table?.table_number ?? '').toLowerCase().includes(q)
            );
        });
    }, [orders, search, filter]);

    /**
     * Siapkan nota lalu cetak.
     *
     * Nota dirender ke DOM dulu (lewat state), baru window.print() dipanggil
     * pada frame berikutnya — kalau langsung dicetak, elemen notanya belum ada
     * dan hasil cetaknya kosong. Logo toko ditunggu selesai dimuat agar tidak
     * tercetak separuh.
     */
    const setPrintOrder = (order: PaymentOrder) => {
        setPrintData({
            dailyNumber: order.daily_number,
            customerName: order.customer_name,
            orderType: order.order_type,
            tableNumber: order.table?.table_number ?? null,
            createdAt: order.created_at,
            items: order.items,
            batches: order.batches ?? [],
            subtotal: order.subtotal,
            discountAmount: order.discount_amount,
            promoDiscount: order.promo_discount,
            taxAmount: order.tax_amount,
            taxPercentage: order.tax_percentage,
            parkingFee: order.parking_fee,
            deliveryFee: order.delivery_fee,
            total: order.total,
            paidAmount: order.paid_amount,
            changeAmount: order.change_amount,
            paymentMethod: order.payment_method,
            cashierName: order.cashier_name,
        });
    };

    // Cetak setelah nota benar-benar tergambar di DOM.
    useEffect(() => {
        if (!printData) return;
        let done = false;
        const fire = () => {
            if (done) return;
            done = true;
            window.print();
        };
        const imgs = Array.from(
            document.querySelectorAll<HTMLImageElement>('#receipt-print img'),
        ).filter(img => !img.complete);

        if (imgs.length === 0) {
            const id = requestAnimationFrame(fire);
            return () => cancelAnimationFrame(id);
        }
        let left = imgs.length;
        const onDone = () => { left -= 1; if (left <= 0) fire(); };
        imgs.forEach(img => {
            img.addEventListener('load', onDone, { once: true });
            img.addEventListener('error', onDone, { once: true });
        });
        // Jangan menggantung bila gambar tidak pernah selesai dimuat
        const t = setTimeout(fire, 2000);
        return () => clearTimeout(t);
    }, [printData]);

    const openPayDialog = (order: PaymentOrder) => {
        setPayOrder(order);
        setMethod('cash');
        setCashGiven('');
    };

    const billed = payOrder?.total ?? 0;
    const given = cashGiven ? parseFloat(cashGiven) : 0;
    const change = method === 'cash' ? Math.max(0, given - billed) : 0;
    const insufficient = method === 'cash' && cashGiven !== '' && given < billed;

    const handlePayOrder = async () => {
        if (!payOrder || insufficient) return;
        setSaving(true);
        try {
            await api.put(`/orders/${payOrder.id}`, {
                payment_status: 'paid',
                payment_method: method,
                // Tunai boleh dilebihkan (ada kembalian); non-tunai selalu pas.
                paid_amount: method === 'cash' && cashGiven ? given : billed,
            });
            toast.success(`Pesanan #${payOrder.daily_number} lunas`);
            setPayOrder(null);
            fetchOrders(true);
        } catch (e) {
            const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
            toast.error(msg ?? 'Gagal menyimpan pembayaran');
        } finally {
            setSaving(false);
        }
    };

    return (
        <MainLayout>
            <div className="p-4 sm:p-6 lg:p-8">
                <div className="flex items-center gap-3 mb-6">
                    <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                        <HandCoins className="w-6 h-6 text-primary" />
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-2xl sm:text-3xl font-display font-bold">Pembayaran</h1>
                        <p className="text-muted-foreground text-sm">
                            Lunasi pesanan &amp; tambah pesanan pelanggan
                        </p>
                    </div>
                </div>

                {/* Ringkasan — sekaligus tombol filter */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
                    <FilterTile
                        active={filter === 'unpaid'}
                        onClick={() => setFilter(filter === 'unpaid' ? 'all' : 'unpaid')}
                        label="Belum Bayar" value={summary?.unpaid ?? 0}
                        tone="text-red-600 dark:text-red-400" icon={AlertCircle}
                    />
                    <FilterTile
                        active={filter === 'addon_due'}
                        onClick={() => setFilter(filter === 'addon_due' ? 'all' : 'addon_due')}
                        label="Ada Tambahan" value={summary?.addon_due ?? 0}
                        tone="text-amber-600 dark:text-amber-400" icon={Plus}
                    />
                    <FilterTile
                        active={filter === 'paid'}
                        onClick={() => setFilter(filter === 'paid' ? 'all' : 'paid')}
                        label="Lunas" value={summary?.paid ?? 0}
                        tone="text-emerald-600 dark:text-emerald-400" icon={CheckCircle2}
                    />
                    <div className="rounded-xl border border-border bg-card p-4">
                        <p className="text-xs text-muted-foreground">Total Belum Tertagih</p>
                        <p className="text-xl font-bold mt-1 break-words">
                            {formatCurrency(summary?.outstanding_total ?? 0)}
                        </p>
                    </div>
                </div>

                <div className="relative mb-5">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Cari no. antrian, nama pelanggan, atau meja…"
                        className="pl-9 h-11"
                    />
                </div>

                {loading ? (
                    <CardGridSkeleton />
                ) : visible.length === 0 ? (
                    <div className="text-center py-16 text-muted-foreground">
                        <HandCoins className="w-12 h-12 mx-auto mb-3 opacity-30" />
                        <p>{orders.length === 0 ? 'Belum ada pesanan hari ini' : 'Tidak ada pesanan yang cocok'}</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {visible.map(order => (
                            <OrderCard
                                key={order.id}
                                order={order}
                                onPay={() => openPayDialog(order)}
                                onPayBatch={(batch) => setPayBatch({ batch, order })}
                                onAdd={() => navigate('/pos', { state: { addToOrder: order } })}
                                onPrint={() => setPrintOrder(order)}
                                onOpenNota={() => setNotaOrder(order)}
                            />
                        ))}
                    </div>
                )}
            </div>

            {/* Pelunasan pesanan pokok */}
            <Dialog open={!!payOrder} onOpenChange={(o) => !o && setPayOrder(null)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="font-display">
                            Bayar Pesanan #{payOrder?.daily_number}
                        </DialogTitle>
                    </DialogHeader>

                    <div className="space-y-4">
                        <div className="rounded-xl bg-secondary/50 p-4 text-center">
                            <p className="text-sm text-muted-foreground">Total Tagihan</p>
                            <p className="text-3xl font-bold mt-1">{formatCurrency(billed)}</p>
                        </div>

                        <div>
                            <p className="text-sm font-medium mb-2">Metode Pembayaran</p>
                            <div className="grid grid-cols-3 gap-2">
                                {([
                                    ['cash', 'Tunai', Banknote],
                                    ['card', 'Kartu', CreditCard],
                                    ['qris', 'QRIS', QrCode],
                                ] as const).map(([key, label, Icon]) => (
                                    <button
                                        key={key}
                                        type="button"
                                        onClick={() => setMethod(key)}
                                        className={`p-3 rounded-xl border-2 transition-all flex flex-col items-center gap-1 ${
                                            method === key
                                                ? 'border-primary bg-primary/10'
                                                : 'border-border hover:border-primary/40'
                                        }`}
                                    >
                                        <Icon className="w-5 h-5" />
                                        <span className="text-xs font-medium">{label}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        {method === 'cash' && (
                            <div>
                                <label htmlFor="cash-given" className="text-sm font-medium">Uang Diterima</label>
                                <Input
                                    id="cash-given"
                                    type="number"
                                    inputMode="numeric"
                                    value={cashGiven}
                                    onChange={(e) => setCashGiven(e.target.value)}
                                    placeholder={String(billed)}
                                    className="mt-1 h-12 text-lg"
                                />
                                {insufficient && (
                                    <p className="text-sm text-red-500 mt-1">
                                        Uang diterima kurang dari tagihan
                                    </p>
                                )}
                                {change > 0 && (
                                    <div className="mt-2 rounded-lg bg-emerald-500/10 p-3 flex justify-between">
                                        <span className="text-sm">Kembalian</span>
                                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                            {formatCurrency(change)}
                                        </span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    <DialogFooter>
                        <Button variant="outline" onClick={() => setPayOrder(null)} disabled={saving}>
                            Batal
                        </Button>
                        <Button onClick={handlePayOrder} disabled={saving || insufficient}>
                            {saving ? 'Menyimpan…' : 'Tandai Lunas'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Jendela nota — tampilan baca untuk memastikan isi pesanan.
                Dibuka dari kartu, bisa langsung dicetak bila sudah lunas. */}
            <Dialog open={!!notaOrder} onOpenChange={(o) => !o && setNotaOrder(null)}>
                <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="font-display flex items-center gap-2 flex-wrap">
                            <span>Nota #{notaOrder?.daily_number}</span>
                            {notaOrder && (
                                <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${STATE_META[notaOrder.pay_state].badge}`}>
                                    {STATE_META[notaOrder.pay_state].label}
                                </span>
                            )}
                        </DialogTitle>
                    </DialogHeader>

                    {notaOrder && (
                        <div className="space-y-3 text-sm">
                            <div className="text-xs text-muted-foreground space-y-0.5">
                                <div className="flex justify-between gap-2">
                                    <span>Pelanggan</span>
                                    <span className="font-medium text-foreground text-right break-words">
                                        {notaOrder.customer_name || 'Tanpa nama'}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-2">
                                    <span>Tipe</span>
                                    <span className="font-medium text-foreground">
                                        {(ORDER_TYPE_META[notaOrder.order_type] ?? ORDER_TYPE_META.dine_in).label}
                                    </span>
                                </div>
                                {notaOrder.table && (
                                    <div className="flex justify-between gap-2">
                                        <span>Meja</span>
                                        <span className="font-medium text-foreground">
                                            {notaOrder.table.table_number}
                                        </span>
                                    </div>
                                )}
                                <div className="flex justify-between gap-2">
                                    <span>Waktu</span>
                                    <span className="font-medium text-foreground">
                                        {timeOf(notaOrder.created_at)}
                                    </span>
                                </div>
                                {notaOrder.cashier_name && (
                                    <div className="flex justify-between gap-2">
                                        <span>Kasir</span>
                                        <span className="font-medium text-foreground">
                                            {notaOrder.cashier_name}
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="border-t border-dashed pt-2 space-y-1.5">
                                {notaOrder.items.map(it => (
                                    <div key={it.id} className="flex items-start justify-between gap-2">
                                        <span className="min-w-0">
                                            <span className="font-semibold">{it.quantity}x</span>{' '}
                                            <span className="break-words">{it.menu_item?.name ?? 'Item'}</span>
                                            {it.is_takeaway && (
                                                <span className="ml-1 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                                    BUNGKUS
                                                </span>
                                            )}
                                            {it.note && (
                                                <span className="block text-xs text-muted-foreground italic">
                                                    {it.note}
                                                </span>
                                            )}
                                        </span>
                                        <span className="text-muted-foreground shrink-0 tabular-nums">
                                            {formatCurrency(Number(it.price) * it.quantity)}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            {/* Tambahan ditampilkan terpisah dengan status bayarnya masing-masing */}
                            {(notaOrder.batches ?? []).map(b => (
                                <div key={b.id} className="border-t border-dotted pt-2">
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <span className="text-xs font-semibold">
                                            Tambahan {b.batch_number}
                                        </span>
                                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                            b.payment_status === 'paid'
                                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                        }`}>
                                            {b.payment_status === 'paid' ? 'LUNAS' : 'BELUM DIBAYAR'}
                                        </span>
                                    </div>
                                    {(b.items ?? []).map(it => (
                                        <div key={it.id} className="flex items-start justify-between gap-2">
                                            <span className="min-w-0">
                                                <span className="font-semibold">{it.quantity}x</span>{' '}
                                                <span className="break-words">{it.menu_item?.name ?? 'Item'}</span>
                                            </span>
                                            <span className="text-muted-foreground shrink-0 tabular-nums">
                                                {formatCurrency(Number(it.price) * it.quantity)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            ))}

                            <div className="border-t pt-2 space-y-1">
                                {notaOrder.tax_amount > 0 && (
                                    <div className="flex justify-between text-xs text-muted-foreground">
                                        <span>Pajak</span>
                                        <span>{formatCurrency(notaOrder.tax_amount)}</span>
                                    </div>
                                )}
                                <div className="flex justify-between font-bold text-base">
                                    <span>Total</span>
                                    <span>{formatCurrency(notaOrder.total)}</span>
                                </div>
                                {notaOrder.outstanding > 0 && (
                                    <div className="flex justify-between font-semibold text-red-500">
                                        <span>Sisa tagihan</span>
                                        <span>{formatCurrency(notaOrder.outstanding)}</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    <DialogFooter className="gap-2 sm:gap-2">
                        <Button variant="outline" onClick={() => setNotaOrder(null)}>Tutup</Button>
                        {/* Cetak hanya untuk yang sudah lunas — nota belum lunas
                            berisiko dikira bukti pembayaran. */}
                        {notaOrder?.payment_status === 'paid' ? (
                            <Button onClick={() => { setPrintOrder(notaOrder); setNotaOrder(null); }}>
                                <Printer className="w-4 h-4 mr-1" />Cetak Nota
                            </Button>
                        ) : notaOrder ? (
                            <Button onClick={() => { openPayDialog(notaOrder); setNotaOrder(null); }}>
                                <HandCoins className="w-4 h-4 mr-1" />Bayar
                            </Button>
                        ) : null}
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Nota cetak (tersembunyi di layar, muncul hanya saat dicetak) */}
            <PaymentOrderReceipt data={printData} />

            {/* Bayar tambahan — pakai dialog yang sudah ada */}
            <PayBatchDialog
                batch={payBatch?.batch ?? null}
                label={`Tambahan ${payBatch?.batch.batch_number ?? ''}`}
                dailyNumber={payBatch?.order.daily_number}
                customerName={payBatch?.order.customer_name ?? undefined}
                onOpenChange={(o) => !o && setPayBatch(null)}
                onPaid={() => { setPayBatch(null); fetchOrders(true); }}
            />
        </MainLayout>
    );
}

function FilterTile({ active, onClick, label, value, tone, icon: Icon }: {
    active: boolean; onClick: () => void; label: string; value: number;
    tone: string; icon: typeof AlertCircle;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`rounded-xl border p-4 text-left transition-all ${
                active
                    ? 'border-primary bg-primary/5 ring-2 ring-primary/30'
                    : 'border-border bg-card hover:border-primary/40'
            }`}
        >
            <div className="flex items-center gap-2">
                <Icon className={`w-4 h-4 ${tone}`} />
                <p className="text-xs text-muted-foreground">{label}</p>
            </div>
            <p className={`text-2xl font-bold mt-1 ${tone}`}>{value}</p>
        </button>
    );
}

function OrderCard({ order, onPay, onPayBatch, onAdd, onPrint, onOpenNota }: {
    order: PaymentOrder;
    onPay: () => void;
    onPayBatch: (batch: QueueBatch) => void;
    onAdd: () => void;
    onPrint: () => void;
    onOpenNota: () => void;
}) {
    const meta = STATE_META[order.pay_state];
    const typeMeta = ORDER_TYPE_META[order.order_type] ?? ORDER_TYPE_META.dine_in;
    const TypeIcon = typeMeta.icon;
    const unpaidBatches = (order.batches ?? []).filter(b => b.payment_status === 'pending');

    // Jumlah porsi (bukan jumlah baris) + cuplikan nama, supaya saat tertutup
    // kasir masih punya gambaran isi pesanannya.
    const itemCount = order.items.reduce((n, it) => n + it.quantity, 0);
    const firstItemNames = order.items
        .slice(0, 2)
        .map(it => it.menu_item?.name ?? 'Item')
        .join(', ') + (order.items.length > 2 ? ', …' : '');

    return (
        <div className={`rounded-2xl border-2 bg-card p-4 flex flex-col gap-3 ${meta.ring}`}>
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xl font-bold">#{order.daily_number}</span>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${meta.badge}`}>
                            {meta.label}
                        </span>
                    </div>
                    <p className="text-sm text-muted-foreground truncate mt-0.5">
                        {order.customer_name || 'Tanpa nama'}
                    </p>
                </div>
                <div className="text-right shrink-0">
                    <p className="text-lg font-bold">{formatCurrency(order.total)}</p>
                    {order.outstanding > 0 && (
                        <p className="text-xs text-red-500 font-medium">
                            Sisa {formatCurrency(order.outstanding)}
                        </p>
                    )}
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                    <TypeIcon className="w-3.5 h-3.5" />{typeMeta.label}
                </span>
                {order.table && <span>Meja {order.table.table_number}</span>}
                <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />{timeOf(order.created_at)}
                </span>
            </div>

            {/* Kartu sengaja ringkas: isi pesanan dibuka di jendela nota agar
                banyak pesanan tetap muat dalam satu layar. */}
            {order.items.length > 0 && (
                <button
                    type="button"
                    onClick={onOpenNota}
                    className="flex items-center justify-between gap-2 w-full text-left text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                >
                    {/* truncate: nama menu panjang tidak boleh mendorong ikon keluar kartu */}
                    <span className="truncate min-w-0">
                        {itemCount} item
                        {firstItemNames && <span className="font-normal"> · {firstItemNames}</span>}
                    </span>
                    <Receipt className="w-4 h-4 shrink-0" />
                </button>
            )}

            {/* Tambahan yang belum dibayar — tiap baris bisa dibayar sendiri */}
            {unpaidBatches.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-2">
                    <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                        {unpaidBatches.length} tambahan belum dibayar
                    </p>
                    {unpaidBatches.map(batch => (
                        <div key={batch.id} className="flex items-center justify-between gap-2">
                            <span className="text-sm truncate">
                                Tambahan {batch.batch_number}
                                <span className="text-muted-foreground">
                                    {' · '}{formatCurrency(Number(batch.total) || Number(batch.subtotal))}
                                </span>
                            </span>
                            <Button size="sm" variant="outline" className="h-7 shrink-0"
                                onClick={() => onPayBatch(batch)}>
                                Bayar
                            </Button>
                        </div>
                    ))}
                </div>
            )}

            <div className="flex gap-2 mt-auto pt-1">
                <Button variant="outline" className="flex-1" onClick={onAdd}>
                    <Plus className="w-4 h-4 mr-1" />Tambah
                </Button>
                {/* Cetak nota hanya setelah lunas — mencetak bon yang belum
                    dibayar berisiko dikira bukti pembayaran. */}
                {order.payment_status === 'paid' && (
                    <Button variant="outline" size="icon" onClick={onPrint} title="Cetak nota">
                        <Printer className="w-4 h-4" />
                    </Button>
                )}
                {order.payment_status === 'pending' && (
                    <Button className="flex-1" onClick={onPay}>
                        <HandCoins className="w-4 h-4 mr-1" />Bayar
                    </Button>
                )}
            </div>
        </div>
    );
}
