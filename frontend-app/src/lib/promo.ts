/**
 * Promo menu — tipe data & panggilan API.
 *
 * Perhitungan promo selalu di server (PromoEngine) supaya angka keranjang kasir
 * sama dengan nota. Frontend hanya menampilkan hasil `/promos/preview`.
 */
import api from '@/lib/api';

export type PromoType = 'special_price' | 'buy_get';
export type PromoApplyMode = 'auto' | 'manual';
export type PromoStatus = 'active' | 'scheduled' | 'ended' | 'inactive';
/** Satuan kuota harian: per porsi promo, atau per nota yang memakai promo. */
export type QuotaUnit = 'portion' | 'order';

export const QUOTA_UNIT_LABEL: Record<QuotaUnit, string> = {
    portion: 'porsi',
    order: 'nota',
};

export const quotaUnitLabel = (unit?: QuotaUnit | null) => QUOTA_UNIT_LABEL[unit ?? 'portion'] ?? 'porsi';

export const PROMO_TYPE_LABEL: Record<PromoType, string> = {
    special_price: 'Harga Khusus',
    buy_get: 'Beli X Gratis Y',
};

export const PROMO_STATUS_LABEL: Record<PromoStatus, string> = {
    active: 'Berjalan',
    scheduled: 'Terjadwal',
    ended: 'Selesai',
    inactive: 'Nonaktif',
};

/** Promo lengkap untuk halaman kelola promo. */
export interface Promo {
    id: number;
    name: string;
    description: string | null;
    type: PromoType;
    apply_mode: PromoApplyMode;
    verification_note: string | null;
    start_date: string;
    end_date: string;
    daily_quota: number | null;
    quota_unit: QuotaUnit;
    buy_qty: number | null;
    free_qty: number | null;
    max_per_order: number | null;
    is_active: boolean;
    status: PromoStatus;
    stores: Array<{ id: number; name: string }>;
    menu_items: Array<{ id: number; name: string; price: number; store_id: number; promo_price: number | null }>;
    today: Array<{ store_id: number; units: number; orders: number; discount: number }>;
    totals: { orders: number; units: number; discount: number };
}

/** Promo yang berlaku hari ini di outlet kasir. */
export interface ActivePromo {
    id: number;
    name: string;
    description: string | null;
    type: PromoType;
    apply_mode: PromoApplyMode;
    verification_note: string | null;
    end_date: string;
    buy_qty: number | null;
    free_qty: number | null;
    max_per_order: number | null;
    daily_quota: number | null;
    quota_unit: QuotaUnit;
    remaining_today: number | null;
    menu_items: Array<{ id: number; promo_price: number | null }>;
}

export interface PromoSplit {
    quantity: number;
    price: number;
    original_price: number;
    promo_id: number | null;
    promo_name: string | null;
}

/** Menu yang bisa ditunjuk kasir sebagai porsi gratis pada promo beli X gratis Y. */
export interface PromoFreeOption {
    menu_item_id: number;
    name: string;
    price: number;
    /** Porsi menu ini di keranjang yang memenuhi syarat promo. */
    max: number;
    /** Porsi menu ini yang sedang digratiskan oleh hitungan server. */
    chosen: number;
}

/** Jatah porsi gratis satu promo + pilihan menunya (muncul bila menu promo > 1). */
export interface PromoFreeChoice {
    promo_id: number;
    name: string;
    /** Jumlah porsi yang digratiskan promo ini di keranjang sekarang. */
    free_slots: number;
    buy_qty: number;
    free_qty: number;
    sets: number;
    options: PromoFreeOption[];
}

export interface PromoPreview {
    /** Per baris keranjang (indeks sama dengan item yang dikirim). */
    lines: Record<number, PromoSplit[]> | PromoSplit[][];
    applied: Array<{ promo_id: number; name: string; type: PromoType; apply_mode: PromoApplyMode; units: number; discount: number }>;
    discount: number;
    messages: Array<{ promo_id: number; type: 'hint' | 'warning'; text: string }>;
    quota: Array<{ promo_id: number; quota: number; used_before: number; remaining: number }>;
    choices?: PromoFreeChoice[];
}

/** Porsi gratis pilihan kasir: promo_id => menu_item_id, satu id per porsi gratis. */
export type FreeChoices = Record<number, number[]>;

export interface PreviewItem {
    menu_item_id: number;
    quantity: number;
    additional_price?: number;
    is_bonus?: boolean;
}

/** Promo manual yang dipilih kasir, beserta catatan bukti (mis. akun IG). */
export interface SelectedPromo {
    id: number;
    reference?: string;
}

export const promoApi = {
    list: () => api.get<Promo[]>('/promos'),
    options: () => api.get<{
        stores: Array<{ id: number; name: string }>;
        menu_items: Array<{ id: number; name: string; price: number; final_price: number; store_id: number; category: string }>;
    }>('/promos/options'),
    create: (data: unknown) => api.post<Promo>('/promos', data),
    update: (id: number, data: unknown) => api.put<Promo>(`/promos/${id}`, data),
    setActive: (id: number, is_active: boolean) => api.put(`/promos/${id}`, { is_active }),
    remove: (id: number) => api.delete(`/promos/${id}`),
    active: (storeId?: string | number | null) =>
        api.get<ActivePromo[]>('/promos/active', { params: storeId ? { store_id: storeId } : {} }),
    preview: (data: {
        store_id?: string | number | null;
        order_id?: number | null;
        auto_only?: boolean;
        items: PreviewItem[];
        promo_ids?: number[];
        free_choices?: FreeChoices;
    }) => api.post<PromoPreview>('/promos/preview', data),
};

/** Ambil pecahan harga satu baris dari hasil preview. */
export function linePreview(preview: PromoPreview | null, index: number): PromoSplit[] | null {
    if (!preview) return null;
    const lines = preview.lines as Record<number, PromoSplit[]>;
    return lines[index] ?? null;
}

/** Ringkasan aturan promo untuk ditampilkan, mis. "Beli 2 gratis 1 · maks 1x/transaksi". */
export function promoRuleText(p: Pick<Promo, 'type' | 'buy_qty' | 'free_qty' | 'max_per_order' | 'daily_quota' | 'quota_unit'>): string {
    const parts: string[] = [];
    if (p.type === 'buy_get') {
        parts.push(`Beli ${p.buy_qty ?? 1} gratis ${p.free_qty ?? 1}`);
        parts.push(p.max_per_order ? `maks ${p.max_per_order}x/transaksi` : 'berlaku kelipatan');
    } else {
        parts.push('Harga khusus per menu');
    }
    if (p.daily_quota) parts.push(`kuota ${p.daily_quota} ${quotaUnitLabel(p.quota_unit)} pertama/hari/outlet`);
    return parts.join(' · ');
}
