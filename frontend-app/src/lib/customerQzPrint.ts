/**
 * Cetak struk pelanggan lewat QZ Tray — langsung ke printer di meja kasir,
 * tanpa dialog print browser.
 *
 * Dipakai berdampingan dengan nota dapur (lib/kitchenQzPrint): saat pesanan
 * disimpan, nota dapur keluar di printer dapur dan struk ini keluar di printer
 * kasir, sehingga pesanan yang keliru langsung ketahuan di kedua sisi.
 */
import { toast } from 'sonner';
import { loadKitchenPrinterConfig, customerPrinterReady } from '@/lib/kitchenPrinterMap';
import { buildCustomerReceipt, type CustomerReceipt, type CustomerReceiptItem } from '@/lib/escposCustomerReceipt';
import { printRaw, qzErrorMessage, tryConnectQz } from '@/lib/qzPrinter';
import { formatItemNote } from '@/lib/utils';
import { receiptTaxLabel } from '@/utils/calculations';

/** Catatan penanda item bonus tukar poin (sama dengan POSPage). */
const BONUS_NOTE_REGEX = /\bBonus Tukar\s*(\d+)?\s*Poin\b/i;

const ORDER_TYPE_LABEL: Record<string, string> = {
    dine_in: 'Dine In',
    delivery: 'Delivery',
    takeaway: 'Takeaway',
};

/** Status yang dicetak di kepala struk. */
function statusLabel(order: any): string {
    if (order?.status === 'cancelled') return 'BATAL';
    return order?.payment_status === 'paid' ? 'LUNAS' : 'BELUM BAYAR';
}

/** Baris pembayaran: split bill, bayar per orang, atau pembayaran tunggal. */
function paymentLines(order: any): Array<{ label: string; amount: number }> {
    if (Array.isArray(order?.payments) && order.payments.length > 0) {
        return order.payments.map((p: any) => ({
            label: `${p.payer_label || 'Bayar'} (${String(p.method || '').toUpperCase()})`,
            amount: Number(p.amount || 0),
        }));
    }
    if (order?.second_payment_method) {
        return [
            { label: String(order.payment_method || '').toUpperCase(), amount: Number(order.paid_amount || 0) },
            { label: String(order.second_payment_method).toUpperCase(), amount: Number(order.second_paid_amount || 0) },
        ];
    }
    if (order?.paid_amount) {
        return [{
            label: `Dibayar (${String(order.payment_method || '').toUpperCase()})`,
            amount: Number(order.paid_amount || 0),
        }];
    }
    return [];
}

function toReceiptItem(item: any): CustomerReceiptItem {
    const noteText: string = item?.note || '';
    const name: string = item?.menu_item?.name ?? item?.menuItem?.name ?? '';
    return {
        name,
        quantity: Number(item?.quantity || 0),
        price: Number(item?.price || 0),
        note: formatItemNote(noteText, name) || null,
        takeaway: Boolean(item?.is_takeaway),
        promoName: item?.promo_name ?? null,
        originalPrice: item?.original_price != null ? Number(item.original_price) : null,
        isBonus: BONUS_NOTE_REGEX.test(noteText),
    };
}

export interface CustomerReceiptContext {
    storeName: string;
    storeAddress?: string | null;
    cashierName?: string | null;
    /** Nomor meja; dicari pemanggil karena pesanan hanya menyimpan table_id. */
    tableNumber?: string | null;
    footerNote?: string | null;
}

/** Pesanan dari API → struk siap cetak. */
export function toCustomerReceipt(order: any, ctx: CustomerReceiptContext): CustomerReceipt {
    const created = order?.created_at ? new Date(order.created_at) : new Date();
    return {
        storeName: ctx.storeName,
        storeAddress: ctx.storeAddress ?? null,
        orderNumber: order?.daily_number || order?.id || '-',
        dateTime: `${created.toLocaleDateString('id-ID')} ${created.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`,
        cashierName: ctx.cashierName?.split(' ')[0] ?? null,
        orderType: ORDER_TYPE_LABEL[order?.order_type] ?? 'Takeaway',
        customerName: order?.customer_name ?? null,
        tableNumber: ctx.tableNumber ?? null,
        statusLabel: statusLabel(order),
        items: (order?.items ?? []).map(toReceiptItem),
        promoDiscount: Number(order?.promo_discount || 0),
        pointsRedeemed: Number(order?.points_redeemed || 0),
        deliveryFee: Number(order?.delivery_fee || 0),
        deliveryAddress: order?.customer_address ?? null,
        deliveryDistanceKm: order?.delivery_distance_km ?? null,
        parkingFee: Number(order?.parking_fee || 0),
        subtotal: order?.subtotal != null ? Number(order.subtotal) : Number(order?.total || 0),
        taxLabel: receiptTaxLabel(order),
        taxAmount: Number(order?.tax_amount || 0),
        total: Number(order?.total || 0),
        payments: paymentLines(order),
        changeAmount: Number(order?.change_amount || 0),
        footerNote: ctx.footerNote ?? null,
    };
}

export interface PrintCustomerViaQzOptions {
    /** Kunci pengaturan printer (id toko). */
    storeKey: string;
    order: any;
    ctx: CustomerReceiptContext;
    /** true = cetak otomatis; pesan gagalnya tidak menyuruh buka dialog. */
    silent?: boolean;
}

/**
 * Mengembalikan false kalau struk TIDAK dicetak lewat QZ (dimatikan, printer
 * belum dipilih, QZ tidak terhubung, atau gagal) — pemanggil lalu mencetak
 * lewat dialog browser seperti biasa.
 */
export async function printCustomerViaQz({
    storeKey,
    order,
    ctx,
    silent = false,
}: PrintCustomerViaQzOptions): Promise<boolean> {
    const config = loadKitchenPrinterConfig(storeKey);
    if (!customerPrinterReady(config) || !order) return false;

    if (!(await tryConnectQz())) {
        toast.warning(silent
            ? 'QZ Tray tidak terhubung — struk pelanggan belum tercetak'
            : 'QZ Tray tidak terhubung — struk dicetak lewat dialog browser', { duration: 8000 });
        return false;
    }

    try {
        const data = buildCustomerReceipt(toCustomerReceipt(order, ctx), config.customerPaperWidth);
        await printRaw(config.customerPrinter, data);
        toast.success(`Struk pelanggan terkirim ke ${config.customerPrinter}`);
        return true;
    } catch (err) {
        toast.error(`Printer kasir "${config.customerPrinter}" gagal: ${qzErrorMessage(err)}`, { duration: 8000 });
        return false;
    }
}
