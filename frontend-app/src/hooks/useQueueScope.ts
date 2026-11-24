import { useEffect, useState, useCallback } from 'react';
import api from '@/lib/api';

/**
 * Cakupan antrian yang berlaku untuk user yang sedang login, hasil gabungan dari
 * SEMUA jabatan yang dia pegang.
 *
 *  - scope 'all'      : lihat semua pesanan, perilaku lama (owner/admin, atau
 *                        karyawan yang jabatannya belum diatur sama sekali).
 *  - scope 'filtered' : dibatasi. kitchen_category_ids (bisa kosong) membatasi
 *                        ITEM yang terlihat ke kategori dapur tertentu lintas
 *                        semua pesanan; restrict_to_own_orders membatasi PESANAN
 *                        yang terlihat ke pesanan yang dia sendiri input sebagai
 *                        kasir. Keduanya independen & bisa aktif berbarengan.
 */
export type QueueScope =
    | { scope: 'all' }
    | {
          scope: 'filtered';
          kitchen_category_ids: number[];
          restrict_to_own_orders: boolean;
      };

const ALL_SCOPE: QueueScope = { scope: 'all' };

/**
 * Ambil cakupan antrian user saat ini. Dipanggil sekali per sesi papan antrian
 * (FoodQueuePage/DrinkQueuePage/QueuePage) — bukan per polling, karena setelan
 * jabatan jarang berubah di tengah shift.
 *
 * Gagal memuat (mis. offline) jatuh ke 'all' supaya karyawan tidak tiba-tiba
 * kehilangan akses ke antrian karena masalah jaringan — fail-open, bukan fail-closed,
 * karena dampak salah di sini adalah "lihat lebih banyak", bukan kebocoran data.
 */
export function useQueueScope() {
    const [scope, setScope] = useState<QueueScope>(ALL_SCOPE);
    const [loading, setLoading] = useState(true);

    const fetchScope = useCallback(async () => {
        try {
            const { data } = await api.get('/position-queue-settings/my-scope');
            setScope(data);
        } catch {
            setScope(ALL_SCOPE);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchScope();
    }, [fetchScope]);

    return { scope, loading, refetchScope: fetchScope };
}
