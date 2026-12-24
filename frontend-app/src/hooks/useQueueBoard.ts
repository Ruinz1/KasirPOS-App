/**
 * Papan antrian: satu Order bisa tampil sebagai BEBERAPA kartu — kartu pesanan awal
 * plus satu kartu per batch tambahan (tiap klik "Tambah" di kasir). Tiap kartu punya
 * status selesai/tahan sendiri, sementara nota/pembayaran tetap satu order.
 */

export const DRINK_CATEGORIES = ["minuman", "drink", "beverage", "drinks"];

import type { QueueScope } from './useQueueScope';

export interface QueueItem {
    id: number;
    menu_item_id: number;
    quantity: number;
    price: number;
    note: string | null;
    is_takeaway?: boolean;
    is_addon?: boolean;
    batch_id?: number | null;
    menu_item: {
        id: number;
        name: string;
        price: number;
        category?: string;
        /** Kategori dapur (Bakso, Nasi Goreng, dst) untuk pengelompokan di antrian. */
        kitchen_category?: { id: number; name: string; color: string; sort_order: number } | null;
    } | null;
    created_at?: string;
}

export interface QueueBatch {
    id: number;
    order_id: number;
    batch_number: number;
    /** Tagihan tambahan dibayar terpisah — bukan split bill dari pesanan awal */
    payment_method: "cash" | "card" | "qris" | null;
    payment_status: "paid" | "pending";
    subtotal: number | string;
    tax_percentage?: number | string | null;
    tax_amount?: number | string | null;
    total?: number | string | null;
    paid_amount: number | string | null;
    change_amount: number | string | null;
    paid_at: string | null;
    queue_status: "pending" | "in_progress" | "completed" | "hold";
    drink_queue_status: "pending" | "completed" | "hold";
    queue_completed_at: string | null;
    hold_reason: string | null;
    drink_hold_reason: string | null;
    created_at: string;
    items?: QueueItem[];
}

export interface QueueOrderBase {
    id: number;
    customer_name: string;
    daily_number: number;
    queue_status: "pending" | "in_progress" | "completed" | "hold";
    drink_queue_status: "pending" | "completed" | "hold";
    notes: string | null;
    created_at: string;
    items: QueueItem[];
    user: { id: number; name: string };
    queue_completed_at: string | null;
    hold_reason?: string | null;
    drink_hold_reason?: string | null;
    batches?: QueueBatch[];
    table?: { id: number; table_number: string; capacity: number } | null;
    order_type?: string;
}

/** legacy = order lama tanpa sistem batch (semua item dalam satu kartu) */
export type QueueCardKind = "legacy" | "primary" | "batch";

export interface QueueCard<T extends QueueOrderBase = QueueOrderBase> {
    kind: QueueCardKind;
    cardKey: string;
    order: T;
    batch: QueueBatch | null;
    items: QueueItem[];
    queue_status: "pending" | "in_progress" | "completed" | "hold";
    drink_queue_status: "pending" | "completed" | "hold";
    queue_completed_at: string | null;
    hold_reason: string | null;
    drink_hold_reason: string | null;
    cardCreatedAt: string;
    label: string;
    batchNumber: number;
}

export const isDrinkItem = (item: QueueItem) =>
    DRINK_CATEGORIES.includes((item.menu_item?.category || "").toLowerCase());

export const isFoodItem = (item: QueueItem) => !isDrinkItem(item);

/** Order lama yang sudah selesai lalu dapat tambahan (sebelum sistem batch ada) */
export const isOrderReactivated = (order: QueueOrderBase) =>
    !!(order.queue_completed_at && order.queue_status !== "completed");

const legacyDisplayItems = (order: QueueOrderBase): QueueItem[] => {
    if (isOrderReactivated(order)) {
        return order.items.filter(i => {
            if (!i.is_addon) return false;
            const cat = (i.menu_item?.category || "").toLowerCase();
            return ["makanan", "minuman"].includes(cat);
        });
    }
    return [...order.items].sort((a, b) => a.id - b.id);
};

/** Pecah daftar order menjadi daftar kartu (pesanan awal + tiap batch tambahan) */
export function flattenOrdersToCards<T extends QueueOrderBase>(orders: T[]): QueueCard<T>[] {
    const cards: QueueCard<T>[] = [];

    for (const order of orders) {
        const batches = order.batches ?? [];

        if (batches.length === 0) {
            cards.push({
                kind: "legacy",
                cardKey: `order-${order.id}`,
                order,
                batch: null,
                items: legacyDisplayItems(order),
                queue_status: order.queue_status,
                drink_queue_status: order.drink_queue_status,
                queue_completed_at: order.queue_completed_at,
                hold_reason: order.hold_reason ?? null,
                drink_hold_reason: order.drink_hold_reason ?? null,
                cardCreatedAt: order.created_at,
                label: "Pesanan Awal",
                batchNumber: 0,
            });
            continue;
        }

        const primaryItems = order.items
            .filter(i => !i.batch_id)
            .sort((a, b) => a.id - b.id);

        if (primaryItems.length > 0) {
            cards.push({
                kind: "primary",
                cardKey: `order-${order.id}`,
                order,
                batch: null,
                items: primaryItems,
                queue_status: order.queue_status,
                drink_queue_status: order.drink_queue_status,
                queue_completed_at: order.queue_completed_at,
                hold_reason: order.hold_reason ?? null,
                drink_hold_reason: order.drink_hold_reason ?? null,
                cardCreatedAt: order.created_at,
                label: "Pesanan Awal",
                batchNumber: 0,
            });
        }

        for (const batch of [...batches].sort((a, b) => a.batch_number - b.batch_number)) {
            const items = (batch.items ?? order.items.filter(i => i.batch_id === batch.id))
                .slice()
                .sort((a, b) => a.id - b.id);
            if (items.length === 0) continue;

            cards.push({
                kind: "batch",
                cardKey: `batch-${batch.id}`,
                order,
                batch,
                items,
                queue_status: batch.queue_status,
                drink_queue_status: batch.drink_queue_status,
                queue_completed_at: batch.queue_completed_at,
                hold_reason: batch.hold_reason,
                drink_hold_reason: batch.drink_hold_reason,
                cardCreatedAt: batch.created_at || order.created_at,
                label: `Tambahan ${batch.batch_number}`,
                batchNumber: batch.batch_number,
            });
        }
    }

    return cards;
}

/** Item ini dikerjakan dapur? Yaitu item yang PUNYA kategori dapur. */
export const hasKitchenCategory = (item: QueueItem) => !!item.menu_item?.kitchen_category;

/**
 * Item ini masuk antrian dapur?
 *
 * Dua syarat:
 *  1. Punya kategori dapur (tanpa kategori = tidak perlu dimasak).
 *  2. Kategorinya DINYALAKAN owner untuk antrian dapur (show_in_kitchen).
 *
 * `kitchenOff` berisi id kategori yang dimatikan owner. Dibuat sebagai
 * parameter (bukan dibaca dari item) karena nilainya datang dari master
 * kategori toko, sementara data item di antrian hanya membawa id & nama.
 */
export const goesToKitchen = (item: QueueItem, kitchenOff?: Set<number>) => {
    const kc = item.menu_item?.kitchen_category;
    if (!kc) return false;
    return !kitchenOff?.has(kc.id);
};

/**
 * Saring kartu ke item yang BENAR-BENAR dikerjakan dapur.
 *
 * Papan antrian dapur sebelumnya menampilkan semua item non-minuman, termasuk
 * yang tidak perlu dimasak (mis. snack kemasan, kerupuk, rokok). Dapur jadi
 * harus memilah sendiri mana yang pekerjaannya.
 *
 * Sekarang yang dikirim ke belakang hanya item yang punya kategori dapur
 * (Bakso, Nasi Goreng, dst) DAN kategorinya dinyalakan owner untuk antrian
 * dapur. Kartu yang jadi kosong setelah disaring ikut dibuang.
 *
 * PENTING: menu yang kategori dapurnya belum diisi TIDAK akan muncul di papan
 * dapur sama sekali — tidak ada pengecualian. Item seperti itu dianggap tidak
 * perlu dimasak dan cukup diurus di tab Pembayaran. Halaman Menu tetap
 * menampilkan peringatan untuk menu MAKANAN yang kategori dapurnya kosong,
 * supaya makanan yang memang harus dimasak tidak terlewat karena lupa diisi.
 */
export function filterCardsToKitchenOnly<T extends QueueOrderBase>(
    cards: QueueCard<T>[],
    kitchenOff?: Set<number>,
): QueueCard<T>[] {
    return cards
        .map(card => {
            const items = card.items.filter(i => goesToKitchen(i, kitchenOff));
            return items.length > 0 ? { ...card, items } : null;
        })
        .filter((card): card is QueueCard<T> => card !== null);
}

/** Kartu disembunyikan jika semua section yang dimilikinya sudah selesai */
export function shouldHideCard(card: QueueCard<any>): boolean {
    const hasFood = card.items.some(isFoodItem);
    const hasDrink = card.items.some(isDrinkItem);
    const foodDone = card.queue_status === "completed";
    const drinkDone = card.drink_queue_status === "completed";

    if (hasFood && hasDrink) return foodDone && drinkDone;
    if (hasFood) return foodDone;
    if (hasDrink) return drinkDone;
    return foodDone;
}

/**
 * FIFO MURNI per kartu: urut berdasarkan kapan KARTU ITU dibuat, bukan kapan
 * order induknya dibuat.
 *
 * Dulu kartu dikelompokkan per order, sehingga pesanan tambahan untuk order
 * lama "melompat" ke posisi order itu. Contoh: antrian no. 27 sudah lama
 * masuk, lalu pelanggan menambah pesanan — kartu tambahannya muncul tepat di
 * sebelah kartu no. 27, mendahului pesanan no. 28-30 yang datang lebih dulu.
 * Dapur jadi kacau karena urutan kerjanya tidak lagi sesuai waktu datang.
 *
 * Sekarang kartu tambahan memakai waktu BATCH-nya sendiri (cardCreatedAt),
 * jadi ia masuk ke belakang antrian seperti pesanan baru. Kartunya tetap
 * menampilkan nomor order asal (mis. "No. 27 - Tambahan 1") supaya kasir
 * tahu ini milik pelanggan yang mana saat mengantar.
 */
export function sortCardsGrouped<T extends QueueOrderBase>(cards: QueueCard<T>[]): QueueCard<T>[] {
    return [...cards].sort((a, b) => {
        const timeDiff =
            new Date(a.cardCreatedAt).getTime() - new Date(b.cardCreatedAt).getTime();
        if (timeDiff) return timeDiff;
        // Waktu sama persis (mis. batch dibuat di detik yang sama): jaga urutan
        // tetap stabil & dapat diprediksi.
        if (a.order.id !== b.order.id) return a.order.id - b.order.id;
        return a.batchNumber - b.batchNumber;
    });
}

/** Endpoint status yang sesuai untuk kartu ini (order-level vs batch-level) */
/**
 * Terapkan cakupan antrian (useQueueScope) ke daftar kartu papan antrian.
 *
 * Dua langkah independen, cocok dengan dua mode yang didukung backend:
 *  1. restrict_to_own_orders=true -> buang kartu yang pesanannya BUKAN dibuat
 *     oleh user ini sendiri (order.user.id !== currentUserId).
 *  2. kitchen_category_ids tidak kosong -> di kartu yang tersisa, item disaring
 *     ke item yang kategori dapurnya termasuk dalam daftar. Kartu yang jadi
 *     kosong setelah disaring (semua itemnya bukan kategori miliknya) ikut dibuang.
 *
 * scope 'all' mengembalikan cards apa adanya tanpa modifikasi.
 */
export function filterCardsByQueueScope<T extends QueueOrderBase>(
    cards: QueueCard<T>[],
    scope: QueueScope,
    currentUserId: number | null | undefined,
): QueueCard<T>[] {
    if (scope.scope === 'all') {
        return cards;
    }

    let result = cards;

    if (scope.restrict_to_own_orders && currentUserId != null) {
        result = result.filter(card => card.order.user?.id === currentUserId);
    }

    if (scope.kitchen_category_ids.length > 0) {
        const allowed = new Set(scope.kitchen_category_ids);
        result = result
            .map(card => {
                const items = card.items.filter(
                    item => item.menu_item?.kitchen_category
                        && allowed.has(item.menu_item.kitchen_category.id),
                );
                return items.length > 0 ? { ...card, items } : null;
            })
            .filter((card): card is QueueCard<T> => card !== null);
    }

    return result;
}

export const cardStatusEndpoint = (card: QueueCard<any>, type: "food" | "drink") => {
    const suffix = type === "food" ? "status" : "drink-status";
    return card.kind === "batch"
        ? `/queue/batch/${card.batch!.id}/${suffix}`
        : `/queue/${card.order.id}/${suffix}`;
};
