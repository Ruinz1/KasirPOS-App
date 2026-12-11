/**
 * Pemetaan bagian dapur → printer, disimpan per laptop (localStorage).
 *
 * Disimpan di perangkat, bukan di server, karena nama printer adalah milik
 * Windows di laptop itu sendiri — laptop lain bisa punya nama printer berbeda.
 *
 * Kunci pemetaan = `group.key` dari `groupByKitchenCategory` (mis. `color-red`,
 * `ungrouped`), karena nota dapur dicetak per WARNA kategori: kategori yang
 * diberi warna sama ikut satu nota, jadi juga satu printer.
 */

export type PaperWidth = 58 | 80;

/**
 * Cara nota dapur dipecah:
 *  - `single` : satu nota berisi SEMUA menu, ke satu printer dapur. Dipakai
 *               outlet yang dapurnya satu tempat.
 *  - `group`  : satu nota per bagian (warna kategori), tiap bagian punya
 *               printer sendiri. Dipakai outlet dengan dapur terpisah.
 */
export type KitchenPrintMode = 'single' | 'group';

export interface KitchenPrinterConfig {
    /** Cetak nota dapur lewat QZ Tray. Kalau mati, cetak tetap lewat browser. */
    enabled: boolean;
    /** Nota dapur digabung jadi satu, atau dipisah per bagian/warna. */
    mode: KitchenPrintMode;
    /** Printer tujuan saat mode `single`. Kosong = pakai dialog browser. */
    kitchenPrinter: string;
    /** groupKey → nama printer Windows (mode `group`). */
    groups: Record<string, string>;
    /** Printer untuk bagian yang belum dipetakan. Kosong = pakai dialog browser. */
    fallback: string;
    paperWidth: PaperWidth;
    /** Cetak nota dapur otomatis setiap kali pesanan baru disimpan di kasir. */
    autoPrintNewOrder: boolean;

    // ── Nota pelanggan (struk) ──
    /** Cetak struk pelanggan lewat QZ Tray, bukan dialog browser. */
    customerEnabled: boolean;
    /** Printer struk pelanggan — biasanya printer di meja kasir. */
    customerPrinter: string;
    /** Lebar kertas printer kasir; bisa berbeda dari printer dapur. */
    customerPaperWidth: PaperWidth;
    /** Cetak struk pelanggan otomatis saat pesanan baru disimpan. */
    customerAutoPrint: boolean;
}

export const DEFAULT_KITCHEN_PRINTER_CONFIG: KitchenPrinterConfig = {
    enabled: false,
    mode: 'group',
    kitchenPrinter: '',
    groups: {},
    fallback: '',
    paperWidth: 58,
    autoPrintNewOrder: false,
    customerEnabled: false,
    customerPrinter: '',
    customerPaperWidth: 58,
    customerAutoPrint: false,
};

const storageKey = (storeKey: string) => `kitchenPrinter:v1:${storeKey || 'default'}`;

export function loadKitchenPrinterConfig(storeKey: string): KitchenPrinterConfig {
    try {
        const raw = localStorage.getItem(storageKey(storeKey));
        if (!raw) return { ...DEFAULT_KITCHEN_PRINTER_CONFIG };
        const parsed = JSON.parse(raw);
        return {
            ...DEFAULT_KITCHEN_PRINTER_CONFIG,
            ...parsed,
            groups: { ...(parsed?.groups ?? {}) },
            // Pengaturan lama belum punya `mode`; tetap per bagian seperti dulu.
            mode: parsed?.mode === 'single' ? 'single' : 'group',
            paperWidth: parsed?.paperWidth === 80 ? 80 : 58,
            customerPaperWidth: parsed?.customerPaperWidth === 80 ? 80 : 58,
        };
    } catch {
        return { ...DEFAULT_KITCHEN_PRINTER_CONFIG };
    }
}

export function saveKitchenPrinterConfig(storeKey: string, config: KitchenPrinterConfig) {
    localStorage.setItem(storageKey(storeKey), JSON.stringify(config));
}

/** Printer tujuan untuk satu bagian dapur, atau null kalau harus lewat browser. */
export function printerForGroup(config: KitchenPrinterConfig, groupKey: string): string | null {
    // Mode gabung: semua bagian ke printer dapur yang sama.
    if (config.mode === 'single') return config.kitchenPrinter || config.fallback || null;
    return config.groups[groupKey] || config.fallback || null;
}

/** Struk pelanggan siap dicetak lewat QZ (aktif dan printernya sudah dipilih). */
export function customerPrinterReady(config: KitchenPrinterConfig): boolean {
    return config.customerEnabled && !!config.customerPrinter;
}
