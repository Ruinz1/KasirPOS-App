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

export interface KitchenPrinterConfig {
    /** Cetak nota dapur lewat QZ Tray. Kalau mati, cetak tetap lewat browser. */
    enabled: boolean;
    /** groupKey → nama printer Windows. */
    groups: Record<string, string>;
    /** Printer untuk bagian yang belum dipetakan. Kosong = pakai dialog browser. */
    fallback: string;
    paperWidth: PaperWidth;
    /** Cetak nota dapur otomatis setiap kali pesanan baru disimpan di kasir. */
    autoPrintNewOrder: boolean;
}

export const DEFAULT_KITCHEN_PRINTER_CONFIG: KitchenPrinterConfig = {
    enabled: false,
    groups: {},
    fallback: '',
    paperWidth: 58,
    autoPrintNewOrder: false,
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
            paperWidth: parsed?.paperWidth === 80 ? 80 : 58,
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
    return config.groups[groupKey] || config.fallback || null;
}
