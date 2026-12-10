import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ActivePromo, type FreeChoices, type PreviewItem, type PromoPreview, type PromoSplit, linePreview, promoApi } from '@/lib/promo';

interface Options {
    /** Outlet kasir (admin memilih outlet; lainnya null = outlet aktif). */
    storeId: string | number | null;
    ready: boolean;
    items: PreviewItem[];
    /** Edit / tambah pesanan: id pesanannya (promo dihitung di hari pesanan dibuat). */
    orderId: number | null;
    /** Tambah pesanan: hanya promo otomatis. */
    autoOnly: boolean;
    /** Promo manual pilihan kasir. undefined = pakai promo pesanan yang sedang diedit. */
    promoIds: number[] | undefined;
    /** Porsi gratis yang ditunjuk kasir (beli X gratis Y), per promo. */
    freeChoices?: FreeChoices;
}

/**
 * Promo di keranjang kasir: daftar promo aktif outlet + harga keranjang hasil
 * hitungan server (`/promos/preview`), di-debounce supaya tidak memanggil API
 * di setiap ketukan tombol +/-.
 */
export function usePromoCart({ storeId, ready, items, orderId, autoOnly, promoIds, freeChoices }: Options) {
    const [activePromos, setActivePromos] = useState<ActivePromo[]>([]);
    const [preview, setPreview] = useState<PromoPreview | null>(null);
    const [previewItems, setPreviewItems] = useState<PreviewItem[]>([]);
    const requestId = useRef(0);

    const refreshActive = useCallback(async () => {
        if (!ready) return;
        try {
            const res = await promoApi.active(storeId);
            setActivePromos(Array.isArray(res.data) ? res.data : []);
        } catch {
            // Offline / gagal: kasir tetap jalan tanpa promo.
            setActivePromos([]);
        }
    }, [storeId, ready]);

    useEffect(() => {
        refreshActive();
        // Sisa kuota berubah sepanjang hari (kasir lain ikut menjual).
        const t = setInterval(refreshActive, 60_000);
        return () => clearInterval(t);
    }, [refreshActive]);

    const enabled = ready && items.length > 0 && (activePromos.length > 0 || orderId !== null);
    const key = JSON.stringify({ storeId, items, orderId, autoOnly, promoIds, freeChoices, enabled });

    useEffect(() => {
        if (!enabled) {
            setPreview(null);
            setPreviewItems([]);
            return;
        }
        const id = ++requestId.current;
        const t = setTimeout(async () => {
            try {
                const res = await promoApi.preview({
                    store_id: storeId,
                    order_id: orderId,
                    auto_only: autoOnly,
                    items,
                    ...(promoIds !== undefined ? { promo_ids: promoIds } : {}),
                    ...(freeChoices && Object.keys(freeChoices).length > 0 ? { free_choices: freeChoices } : {}),
                });
                if (id !== requestId.current) return; // hasil lama, sudah ada permintaan baru
                setPreview(res.data);
                setPreviewItems(items);
            } catch {
                if (id !== requestId.current) return;
                setPreview(null);
                setPreviewItems([]);
            }
        }, 250);
        return () => clearTimeout(t);
        // `key` merangkum semua masukan.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    /**
     * Pecahan harga satu baris keranjang — hanya kalau hasil preview memang
     * untuk baris & jumlah yang sama (selama menunggu hitungan baru, baris
     * yang berubah memakai harga normal dulu).
     */
    const splitsFor = useCallback((index: number, menuItemId: number, quantity: number): PromoSplit[] | null => {
        const sent = previewItems[index];
        if (!sent || sent.menu_item_id !== menuItemId || sent.quantity !== quantity) return null;
        const splits = linePreview(preview, index);
        if (!splits || splits.reduce((n, s) => n + s.quantity, 0) !== quantity) return null;
        return splits;
    }, [preview, previewItems]);

    /** Promo otomatis harga khusus per menu (untuk badge di kartu menu). */
    const autoPriceByMenu = useMemo(() => {
        const map = new Map<number, { price: number; promo: ActivePromo }>();
        activePromos
            .filter(p => p.apply_mode === 'auto' && p.type === 'special_price' && p.remaining_today !== 0)
            .forEach(p => p.menu_items.forEach(m => {
                if (m.promo_price === null) return;
                const cur = map.get(m.id);
                if (!cur || m.promo_price < cur.price) map.set(m.id, { price: m.promo_price, promo: p });
            }));
        return map;
    }, [activePromos]);

    /**
     * Perkiraan potongan kalau promo manual `promoId` dipakai pada keranjang
     * sekarang — supaya kasir tahu nilainya SEBELUM memakai promo. Dihitung
     * server dengan aturan yang sama, jadi angkanya bukan tebakan.
     */
    const estimatePromo = useCallback(async (promoId: number): Promise<number | null> => {
        if (!enabled || items.length === 0) return null;
        const ids = [...new Set([...(promoIds ?? []), promoId])];
        try {
            const res = await promoApi.preview({
                store_id: storeId,
                order_id: orderId,
                auto_only: autoOnly,
                items,
                promo_ids: ids,
                ...(freeChoices && Object.keys(freeChoices).length > 0 ? { free_choices: freeChoices } : {}),
            });
            // Hanya bagian promo ini, bukan total semua promo.
            return res.data.applied.find(a => a.promo_id === promoId)?.discount ?? 0;
        } catch {
            return null;
        }
        // `key` merangkum masukan keranjang yang sama dipakai preview utama.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    return {
        activePromos,
        manualPromos: activePromos.filter(p => p.apply_mode === 'manual'),
        estimatePromo,
        preview: enabled ? preview : null,
        /** Promo beli-gratis yang porsi gratisnya boleh dipilih kasir. */
        freeChoiceOptions: enabled ? (preview?.choices ?? []) : [],
        splitsFor,
        autoPriceByMenu,
        refreshActive,
    };
}
