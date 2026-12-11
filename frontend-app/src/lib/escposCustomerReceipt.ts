/**
 * Penyusun struk pelanggan dalam perintah ESC/POS, untuk dicetak langsung ke
 * printer kasir lewat QZ Tray tanpa dialog browser.
 *
 * Isinya mengikuti struk cetak browser di POSPage (#receipt-print) supaya
 * pelanggan menerima angka yang sama, apa pun jalur cetaknya. Harga per item
 * ditampilkan sudah termasuk pajak, persis seperti struk browser, agar jumlah
 * baris item tidak terlihat berbeda dari TOTAL.
 */
import type { PaperWidth } from '@/lib/kitchenPrinterMap';
import { lineWidth, toPrintable, wrap } from '@/lib/escposKitchenTicket';

export interface CustomerReceiptItem {
    name: string;
    quantity: number;
    /** Harga satuan sebelum pajak, seperti tersimpan di order_items. */
    price: number;
    note?: string | null;
    takeaway?: boolean;
    /** Nama promo yang kena di baris ini, mis. "beli x". */
    promoName?: string | null;
    /** Harga normal sebelum promo; dipakai menulis "(normal Rp…)". */
    originalPrice?: number | null;
    /** Item bonus tukar poin — dicetak GRATIS, bukan Rp0. */
    isBonus?: boolean;
}

export interface CustomerReceiptPayment {
    label: string;
    amount: number;
}

export interface CustomerReceipt {
    storeName: string;
    storeAddress?: string | null;
    orderNumber: string | number;
    dateTime: string;
    cashierName?: string | null;
    orderType: string;
    customerName?: string | null;
    tableNumber?: string | null;
    /** "LUNAS" / "BELUM BAYAR" / "BATAL". */
    statusLabel: string;
    items: CustomerReceiptItem[];

    promoDiscount?: number;
    pointsRedeemed?: number;
    deliveryFee?: number;
    deliveryAddress?: string | null;
    deliveryDistanceKm?: number | string | null;
    parkingFee?: number;

    /** Subtotal harga menu sebelum pajak; hanya dicetak kalau ada pajak. */
    subtotal?: number | null;
    taxLabel?: string | null;
    taxAmount?: number;
    total: number;

    payments?: CustomerReceiptPayment[];
    changeAmount?: number;
    footerNote?: string | null;
}

// ─── Perintah ESC/POS ────────────────────────────────────────────────────────
const ESC = '\x1B';
const GS = '\x1D';
const INIT = `${ESC}@`;
const ALIGN_LEFT = `${ESC}a\x00`;
const ALIGN_CENTER = `${ESC}a\x01`;
const BOLD_ON = `${ESC}E\x01`;
const BOLD_OFF = `${ESC}E\x00`;
const SIZE_NORMAL = `${GS}!\x00`;
const SIZE_TALL = `${GS}!\x01`;
const FEED = (n: number) => `${ESC}d${String.fromCharCode(n)}`;
const CUT = `${GS}V\x42\x00`;

/** Angka rupiah tanpa simbol, mis. 20000 -> "20.000". */
export function rupiah(value: number): string {
    return Math.round(Number(value) || 0).toLocaleString('id-ID');
}

/** Teks kiri & kanan dalam satu baris (kanan rata kanan). */
function leftRight(left: string, right: string, width: number): string {
    const l = toPrintable(left);
    const r = toPrintable(right);
    const space = Math.max(1, width - l.length - r.length);
    return (l + ' '.repeat(space) + r).slice(0, Math.max(width, l.length + 1 + r.length));
}

/**
 * Harga satuan & total baris sudah termasuk pajak — rumusnya sama persis dengan
 * struk browser supaya angkanya tidak berbeda sedikit pun.
 */
function taxedPrices(item: CustomerReceiptItem, taxPercentage: number) {
    const line = item.quantity * item.price;
    if (taxPercentage <= 0) return { unit: item.price, line };
    return {
        unit: item.price + Math.round((item.price * taxPercentage) / 100),
        line: line + Math.round((line * taxPercentage) / 100),
    };
}

export function buildCustomerReceipt(receipt: CustomerReceipt, paper: PaperWidth = 58): string {
    const W = lineWidth(paper);
    const out: string[] = [];
    const line = (s = '') => out.push(`${s}\n`);
    const rule = (ch = '-') => line(ch.repeat(W));

    // Pajak dihitung dari subtotal supaya persentasenya sama dengan yang dipakai
    // struk browser, tanpa perlu mengirim angka persennya terpisah.
    const taxAmount = Number(receipt.taxAmount || 0);
    const subtotal = Number(receipt.subtotal || 0);
    const taxPercentage = taxAmount > 0 && subtotal > 0
        ? Math.round((taxAmount / subtotal) * 10000) / 100
        : 0;

    out.push(INIT);

    // ── Kepala struk ──
    out.push(ALIGN_CENTER, BOLD_ON, SIZE_TALL);
    wrap(receipt.storeName.toUpperCase(), Math.floor(W / 2)).forEach(l => line(l));
    out.push(SIZE_NORMAL, BOLD_OFF);
    if (receipt.storeAddress) {
        wrap(receipt.storeAddress, W).forEach(l => line(l));
    }
    out.push(ALIGN_LEFT);
    rule();

    line(leftRight(`#${toPrintable(String(receipt.orderNumber))}`, receipt.dateTime, W));
    line(leftRight(
        receipt.cashierName ? `Kasir: ${receipt.cashierName}` : '',
        receipt.orderType,
        W,
    ));
    if (receipt.customerName) {
        wrap(`Plg: ${receipt.customerName}`, W).forEach(l => line(l));
    }
    if (receipt.tableNumber) {
        out.push(BOLD_ON);
        line(`Meja: ${toPrintable(String(receipt.tableNumber))}`);
        out.push(BOLD_OFF);
    }
    out.push(ALIGN_CENTER, BOLD_ON);
    line(toPrintable(receipt.statusLabel).toUpperCase());
    out.push(BOLD_OFF, ALIGN_LEFT);
    rule();

    // ── Daftar item ──
    receipt.items.forEach(item => {
        out.push(BOLD_ON);
        wrap(item.name, W).forEach(l => line(l));
        out.push(BOLD_OFF);

        if (item.takeaway) line('  [BUNGKUS]');
        if (item.note) wrap(`  - ${item.note}`, W).forEach(l => line(l));
        if (item.promoName) {
            const normal = Number(item.originalPrice || 0);
            const extra = normal > item.price ? ` (normal ${rupiah(normal)})` : '';
            wrap(`  * ${item.promoName}${extra}`, W).forEach(l => line(l));
        }

        // Porsi gratis ditulis GRATIS, bukan Rp0 — sama seperti struk browser.
        const free = item.isBonus || (item.promoName && item.price === 0);
        if (free) {
            const label = item.isBonus ? 'TUKAR POIN' : 'GRATIS PROMO';
            line(leftRight(`  ${item.quantity} x ${label}`, 'GRATIS', W));
        } else {
            const { unit, line: lineTotal } = taxedPrices(item, taxPercentage);
            line(leftRight(`  ${item.quantity} x ${rupiah(unit)}`, rupiah(lineTotal), W));
        }
    });
    rule();

    // ── Ringkasan ──
    const money = (label: string, value: number) => line(leftRight(label, rupiah(value), W));

    if (Number(receipt.parkingFee || 0) > 0) money('Parkir', receipt.parkingFee!);
    if (Number(receipt.promoDiscount || 0) > 0) {
        line(leftRight('Hemat Promo', `-${rupiah(receipt.promoDiscount!)}`, W));
    }
    if (Number(receipt.deliveryFee || 0) > 0) {
        if (receipt.deliveryAddress) {
            wrap(`Alamat: ${receipt.deliveryAddress}`, W).forEach(l => line(l));
        }
        if (receipt.deliveryDistanceKm) {
            line(leftRight('Jarak', `${toPrintable(String(receipt.deliveryDistanceKm))} km`, W));
        }
        money('Ongkir', receipt.deliveryFee!);
    }
    if (Number(receipt.pointsRedeemed || 0) > 0) {
        line(leftRight('Tukar Poin (Bonus)', `-${receipt.pointsRedeemed} poin`, W));
    }
    if (taxAmount > 0) {
        money('Subtotal (harga menu)', subtotal);
        money(receipt.taxLabel || 'Pajak', taxAmount);
        wrap('* Harga per item sudah termasuk pajak', W).forEach(l => line(l));
    }

    out.push(BOLD_ON, SIZE_TALL);
    line(leftRight('TOTAL', rupiah(receipt.total), Math.floor(W / 2)));
    out.push(SIZE_NORMAL, BOLD_OFF);

    (receipt.payments ?? []).forEach(p => money(p.label, p.amount));
    if (Number(receipt.changeAmount || 0) > 0) {
        out.push(BOLD_ON);
        money('Kembalian', receipt.changeAmount!);
        out.push(BOLD_OFF);
    }

    rule();
    out.push(ALIGN_CENTER);
    wrap(receipt.footerNote || 'Terima kasih atas kunjungan Anda', W).forEach(l => line(l));
    line('Cek pesanan Anda, bila keliru');
    line('segera beritahu kasir');
    out.push(ALIGN_LEFT, FEED(4), CUT);
    return out.join('');
}

/** Struk uji untuk tombol "Tes Cetak" printer kasir. */
export function buildCustomerTestReceipt(printerName: string, paper: PaperWidth = 58): string {
    return buildCustomerReceipt({
        storeName: 'Tes Printer Kasir',
        storeAddress: toPrintable(printerName),
        orderNumber: 'TES',
        dateTime: new Date().toLocaleString('id-ID', {
            day: '2-digit', month: '2-digit', year: '2-digit',
            hour: '2-digit', minute: '2-digit',
        }),
        orderType: 'Nota uji',
        statusLabel: 'CONTOH',
        items: [
            { name: 'Contoh menu', quantity: 2, price: 15000 },
            { name: 'Contoh menu gratis', quantity: 1, price: 0, promoName: 'Promo uji', originalPrice: 10000 },
        ],
        total: 30000,
        payments: [{ label: 'Tunai', amount: 50000 }],
        changeAmount: 20000,
        footerNote: 'Struk pelanggan tercetak di printer ini',
    }, paper);
}
