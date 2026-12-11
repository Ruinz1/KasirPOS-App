/**
 * Cetak nota dapur per bagian lewat QZ Tray — dipakai bersama oleh halaman
 * Kasir (POSPage) dan Laporan (ReportsPage).
 *
 * Satu nota per bagian dapur (warna kategori), dikirim ke printer yang dipetakan
 * di Pengaturan Printer Dapur laptop ini. Isi nota sama dengan nota dapur cetak
 * browser.
 */
import { toast } from 'sonner';
import {
    type KitchenCategory,
    type KitchenGroup,
    generateKitchenCode,
    groupByKitchenCategory,
    groupByKitchenCategoryName,
    shouldShowGroups,
} from '@/lib/kitchenCategory';
import { loadKitchenPrinterConfig, printerForGroup } from '@/lib/kitchenPrinterMap';
import { buildKitchenTicket, type KitchenTicket, type KitchenTicketItem } from '@/lib/escposKitchenTicket';
import { printRaw, qzErrorMessage, tryConnectQz } from '@/lib/qzPrinter';

/** Bentuk minimal pesanan dari API yang dibutuhkan kepala nota. */
export interface KitchenOrderLike {
    id?: number | string;
    daily_number?: number | string | null;
    order_type?: string | null;
    customer_name?: string | null;
    table?: { table_number?: string | number | null } | null;
    created_at?: string | null;
}

/** Bentuk minimal item pesanan (dari API atau keranjang kasir). */
export interface KitchenItemLike {
    quantity?: number | string;
    note?: string | null;
    is_takeaway?: boolean | null;
    menu_item?: { name?: string; kitchen_category?: KitchenCategory | null } | null;
    menuItem?: { name?: string } | null;
}

/** Data kepala nota dapur. */
export interface KitchenOrderInfo {
    orderNumber: string | number;
    orderType: string;
    customerName: string;
    tableNumber?: string | null;
    time: string;
    cashierName?: string;
}

/** Ambil data kepala nota dari objek pesanan API. */
export function kitchenOrderInfo(
    order: KitchenOrderLike | null | undefined,
    extra: { tableNumber?: string | null; cashierName?: string | null } = {},
): KitchenOrderInfo {
    return {
        orderNumber: order?.daily_number || order?.id || '-',
        orderType: order?.order_type === 'dine_in' ? 'DINE IN' : 'TAKEAWAY',
        customerName: order?.customer_name || 'Pelanggan',
        tableNumber: extra.tableNumber ?? (order?.table?.table_number ? String(order.table.table_number) : null),
        time: new Date(order?.created_at ?? Date.now())
            .toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        cashierName: extra.cashierName?.split(' ')[0] ?? undefined,
    };
}

/** Item pesanan → baris nota (varian "Kuah: …" dipisah dari catatan, sama seperti nota browser). */
function toTicketItem(item: KitchenItemLike): KitchenTicketItem {
    const noteText: string = item.note || '';
    const variantMatch = noteText.match(/Kuah: ([^.]+)/);
    const userNote = noteText.replace(/Kuah: [^.]+\.?\s*/, '').trim();
    const name: string = item.menu_item?.name ?? item.menuItem?.name ?? '';
    return {
        quantity: Number(item.quantity || 0),
        code: generateKitchenCode(name),
        name,
        variant: variantMatch ? variantMatch[1].trim() : null,
        takeaway: Boolean(item.is_takeaway),
        note: userNote || null,
    };
}

function toKitchenTicket(
    group: KitchenGroup<KitchenItemLike>,
    info: KitchenOrderInfo,
    isAddition: boolean,
    showLabel: boolean,
): KitchenTicket {
    return {
        ...info,
        title: `DAPUR${isAddition ? ' (TAMBAHAN)' : ''}`,
        groupLabel: showLabel ? group.name : null,
        categoryNames: showLabel ? group.categoryNames : [],
        sections: groupByKitchenCategoryName(group.items, it => it.menu_item).map(sub => ({
            name: group.categoryNames.length > 1 ? sub.name : null,
            items: sub.items.map(toTicketItem),
        })),
    };
}

export interface PrintKitchenViaQzOptions {
    /** Kunci pengaturan printer (id toko). */
    storeKey: string;
    /** Item pesanan; tiap item harus punya `menu_item` (dengan `kitchen_category`). */
    items: KitchenItemLike[];
    info: KitchenOrderInfo;
    isAddition?: boolean;
    /**
     * Cetak bagian tertentu lewat dialog browser — dipakai untuk bagian tanpa
     * printer atau yang gagal. Tidak diisi = hanya beri peringatan (mis. cetak
     * otomatis yang tidak boleh membuka dialog sendiri).
     */
    browserFallback?: (groupKeys: string[]) => Promise<void>;
}

/**
 * Mengembalikan false kalau QZ tidak dipakai (dimatikan di pengaturan / tidak
 * terhubung) — pemanggil lalu mencetak lewat browser seperti biasa.
 */
export async function printKitchenViaQz({
    storeKey,
    items,
    info,
    isAddition = false,
    browserFallback,
}: PrintKitchenViaQzOptions): Promise<boolean> {
    const config = loadKitchenPrinterConfig(storeKey);
    if (!config.enabled || items.length === 0) return false;

    if (!(await tryConnectQz())) {
        toast.warning(browserFallback
            ? 'QZ Tray tidak terhubung — nota dapur dicetak lewat dialog browser'
            : 'QZ Tray tidak terhubung — nota dapur belum tercetak, cetak dari Nota Dapur', { duration: 8000 });
        return false;
    }

    // Mode gabung: semua menu jadi SATU nota ke satu printer dapur — dipakai
    // outlet yang dapurnya satu tempat, jadi tidak perlu memetakan warna.
    const allGroups = groupByKitchenCategory(items, it => it.menu_item);
    const groups: KitchenGroup<KitchenItemLike>[] = config.mode === 'single'
        ? [{
            key: 'all',
            name: 'Semua menu',
            color: '',
            sortOrder: 0,
            // Nama kategori tetap dibawa supaya item tetap dikelompokkan per
            // kategori di dalam satu nota — dapur masih bisa memilahnya.
            categoryNames: [...new Set(allGroups.flatMap(g => g.categoryNames))],
            items,
        }]
        : allGroups;
    const showLabel = config.mode === 'single' ? false : shouldShowGroups(groups);
    const toBrowser: string[] = [];
    const printed: string[] = [];

    for (const group of groups) {
        if (group.items.length === 0) continue;
        const printer = printerForGroup(config, group.key);
        if (!printer) {
            toBrowser.push(group.key);
            continue;
        }
        try {
            await printRaw(printer, buildKitchenTicket(toKitchenTicket(group, info, isAddition, showLabel), config.paperWidth));
            printed.push(`${group.name} → ${printer}`);
        } catch (err) {
            toBrowser.push(group.key);
            toast.error(`Printer "${printer}" (${group.name}) gagal: ${qzErrorMessage(err)}`, { duration: 8000 });
        }
    }

    if (printed.length > 0) toast.success(`Nota dapur terkirim: ${printed.join(', ')}`);

    if (toBrowser.length > 0) {
        if (browserFallback) {
            await browserFallback(toBrowser);
        } else {
            const names = groups.filter(g => toBrowser.includes(g.key)).map(g => g.name).join(', ');
            toast.warning(`Nota dapur bagian ${names} belum tercetak — cetak dari Nota Dapur`, { duration: 8000 });
        }
    }
    return true;
}
