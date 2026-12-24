import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { Store as StoreIcon } from 'lucide-react';
import { storageUrl } from '@/lib/utils';

/**
 * Nota pesanan untuk tab Pembayaran.
 *
 * Mencetak SELURUH pesanan (pokok + semua tambahan yang sudah dibayar), beda
 * dari BatchReceipt yang hanya mencetak satu tambahan. Dipakai setelah pesanan
 * lunas, saat pelanggan minta bukti/struk.
 *
 * Memakai id #receipt-print dan aturan cetak 58mm yang sama dengan nota kasir,
 * supaya hasil cetaknya seragam di printer thermal yang sudah terpasang.
 */

export interface ReceiptItem {
    id: number;
    quantity: number;
    price: number | string;
    note: string | null;
    is_takeaway?: boolean;
    menu_item: { id: number; name: string } | null;
}

export interface ReceiptBatch {
    id: number;
    batch_number: number;
    payment_status: 'paid' | 'pending';
    subtotal: number | string;
    total?: number | string | null;
    items?: ReceiptItem[];
}

export interface PaymentReceiptData {
    dailyNumber: number;
    customerName: string | null;
    orderType: string;
    tableNumber?: string | null;
    createdAt: string;
    items: ReceiptItem[];
    batches: ReceiptBatch[];
    subtotal: number;
    discountAmount: number;
    promoDiscount: number;
    taxAmount: number;
    taxPercentage: number;
    parkingFee: number;
    deliveryFee: number;
    total: number;
    paidAmount: number;
    changeAmount: number;
    paymentMethod: string | null;
    cashierName: string | null;
}

const rp = (n: number) =>
    'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(n));

const METHOD_LABEL: Record<string, string> = {
    cash: 'Tunai', card: 'Kartu', qris: 'QRIS',
};

export function PaymentOrderReceipt({ data }: { data: PaymentReceiptData | null }) {
    const [storeInfo, setStoreInfo] = useState<{
        name: string; address: string; image?: string; tax_name?: string;
    }>({ name: 'KedaiPOS', address: '' });

    useEffect(() => {
        api.get('/store')
            .then(res => setStoreInfo({
                name: res.data.name || 'KedaiPOS',
                address: res.data.location || '',
                image: res.data.image,
                tax_name: res.data.tax_name || 'Pajak',
            }))
            .catch(() => { /* nota tetap bisa dicetak tanpa info toko */ });
    }, []);

    if (!data) return null;

    const taxLabel = data.taxPercentage > 0
        ? `${storeInfo.tax_name || 'Pajak'} ${parseFloat(data.taxPercentage.toFixed(2))}%`
        : (storeInfo.tax_name || 'Pajak');

    // Hanya tambahan yang SUDAH dibayar yang ikut dicetak — tambahan yang masih
    // tertunggak bukan bagian dari bukti pembayaran ini.
    const paidBatches = (data.batches ?? []).filter(b => b.payment_status === 'paid');
    const batchTotal = paidBatches.reduce(
        (sum, b) => sum + (Number(b.total) || Number(b.subtotal) || 0), 0,
    );
    const grandTotal = data.total + batchTotal;

    const line = (label: string, value: string, bold = false) => (
        <div className={`flex justify-between ${bold ? 'font-bold' : ''}`}>
            <span>{label}</span><span>{value}</span>
        </div>
    );

    const itemRows = (items: ReceiptItem[]) => items.map(it => (
        <div key={it.id} className="mb-1">
            <div className="flex justify-between">
                <span className="pr-1">
                    {it.quantity}x {it.menu_item?.name ?? 'Item'}
                    {it.is_takeaway ? ' (Bungkus)' : ''}
                </span>
                <span>{rp(Number(it.price) * it.quantity)}</span>
            </div>
            {it.note && <div className="text-[8px] italic pl-2">- {it.note}</div>}
        </div>
    ));

    return (
        <div id="receipt-print" className="hidden">
            <div className="p-0">
                <div className="text-center mb-2">
                    <div className="flex justify-center mb-1">
                        {storeInfo.image ? (
                            <img
                                src={storageUrl(storeInfo.image)}
                                alt="Logo Toko"
                                className="w-16 h-16 object-contain"
                                style={{ maxWidth: '100%', height: 'auto' }}
                            />
                        ) : (
                            <StoreIcon className="w-6 h-6" strokeWidth={1.5} />
                        )}
                    </div>
                    <h1 className="text-lg font-bold uppercase tracking-wider mb-0 leading-none">
                        {storeInfo.name}
                    </h1>
                    {storeInfo.address && (
                        <p className="text-[9px] leading-tight">{storeInfo.address}</p>
                    )}
                </div>

                <div className="text-center border-y border-dashed border-black py-1 mb-2">
                    <p className="font-bold text-sm uppercase">Nota Pesanan</p>
                    <p className="text-[10px]">Pesanan #{data.dailyNumber}</p>
                </div>

                <div className="text-[10px] mb-2 space-y-0.5">
                    {line('Nama', data.customerName || 'Pelanggan')}
                    {data.tableNumber && line('Meja', String(data.tableNumber))}
                    {line('Tipe', data.orderType === 'dine_in' ? 'DINE IN'
                        : data.orderType === 'delivery' ? 'DELIVERY' : 'TAKEAWAY')}
                    {line('Waktu', new Date(data.createdAt).toLocaleString('id-ID', {
                        day: '2-digit', month: '2-digit', year: 'numeric',
                        hour: '2-digit', minute: '2-digit',
                    }))}
                    {data.cashierName && line('Kasir', data.cashierName)}
                </div>

                <div className="border-t border-dashed border-black pt-1 mb-1 text-[10px]">
                    {itemRows(data.items)}

                    {/* Tambahan yang sudah dibayar, dipisah agar jelas */}
                    {paidBatches.map(b => (
                        <div key={b.id} className="mt-1 pt-1 border-t border-dotted border-black">
                            <p className="font-semibold">Tambahan {b.batch_number}</p>
                            {itemRows(b.items ?? [])}
                        </div>
                    ))}
                </div>

                <div className="border-t border-dashed border-black pt-1 text-[10px] space-y-0.5">
                    {data.subtotal > 0 && line('Subtotal', rp(data.subtotal))}
                    {data.discountAmount > 0 && line('Diskon', '-' + rp(data.discountAmount))}
                    {data.promoDiscount > 0 && line('Promo', '-' + rp(data.promoDiscount))}
                    {data.taxAmount > 0 && line(taxLabel, rp(data.taxAmount))}
                    {data.parkingFee > 0 && line('Parkir', rp(data.parkingFee))}
                    {data.deliveryFee > 0 && line('Ongkir', rp(data.deliveryFee))}
                    {batchTotal > 0 && line('Total Tambahan', rp(batchTotal))}

                    <div className="border-t border-black mt-1 pt-1 text-xs">
                        {line('TOTAL', rp(grandTotal), true)}
                    </div>

                    {data.paymentMethod && line('Bayar', METHOD_LABEL[data.paymentMethod] ?? data.paymentMethod)}
                    {data.paidAmount > 0 && line('Diterima', rp(data.paidAmount))}
                    {data.changeAmount > 0 && line('Kembali', rp(data.changeAmount))}
                </div>

                <div className="text-center mt-3 text-[9px] border-t border-dashed border-black pt-2">
                    <p className="font-semibold">Terima kasih</p>
                    <p>Selamat menikmati!</p>
                </div>
            </div>

            {/* Aturan cetak 58mm — sama dengan nota kasir & nota tambahan */}
            <style>{`
                @media print {
                    @page { size: 58mm auto; margin: 0mm; }
                    html, body { margin: 0; padding: 0; }
                    body * { visibility: hidden; height: 0; }
                    #receipt-print, #receipt-print * {
                        visibility: visible;
                        height: auto;
                        color: #000 !important;
                    }
                    #receipt-print {
                        display: block !important;
                        position: absolute;
                        left: 0; top: 0;
                        width: 58mm;
                        padding: 2mm 2mm 6mm 2mm;
                        font-family: 'Arial', sans-serif;
                        font-size: 9pt;
                        line-height: 1.25;
                    }
                    #receipt-print h1 { font-size: 12pt; margin: 0; }
                    #receipt-print img { max-width: 20mm; height: auto; margin: 0 auto; }
                }
            `}</style>
        </div>
    );
}
