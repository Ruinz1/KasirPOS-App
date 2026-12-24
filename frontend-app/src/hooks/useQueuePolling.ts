import { useEffect, useRef } from 'react';
import api from '@/lib/api';

/**
 * Polling papan antrian yang hemat request.
 *
 * Masalah yang diperbaiki: tiap papan antrian dulu memanggil /queue DAN
 * /queue/statistics tiap 5 detik tanpa henti — 1.440 request/jam per tab yang
 * terbuka, padahal di luar jam ramai isi antrian tidak berubah sama sekali.
 * Dengan 3 papan (kasir/makanan/minuman) yang biasa dibiarkan terbuka seharian,
 * inilah penyumbang utama lonjakan trafik.
 *
 * Caranya:
 *  1. Yang di-polling hanya /queue/version — satu query COUNT + MAX(updated_at),
 *     tanpa eager load apa pun. Jauh lebih murah daripada /queue.
 *  2. /queue dan /queue/statistics hanya dipanggil saat fingerprint-nya berubah,
 *     yaitu ketika benar-benar ADA pesanan baru / status berubah / batch tambahan.
 *  3. Tab yang tidak terlihat (document.hidden) berhenti polling sepenuhnya, lalu
 *     langsung menyusul begitu tab dibuka lagi. Ini yang menghentikan tab dapur
 *     yang ditinggal semalaman tetap menembak API.
 *
 * Hasil: saat antrian diam, biaya per tab turun dari 2 request berat jadi
 * 1 request ringan per interval; saat tab di background jadi nol.
 */

export interface QueueVersion {
    version: string;
    last_order_id: number;
    last_batch_id: number;
    orders_count: number;
}

interface Options {
    /**
     * Dipanggil hanya saat fingerprint antrian berubah (dan sekali di awal).
     * Di sinilah /queue + /queue/statistics sebaiknya diambil.
     */
    onChange: (info: { version: QueueVersion; isFirstLoad: boolean; hasNewOrder: boolean }) => void;
    /** Jeda cek fingerprint saat tab aktif. Default 5 detik, sama seperti perilaku lama. */
    intervalMs?: number;
    /** Hentikan polling (mis. menunggu auth selesai). */
    enabled?: boolean;
    /** store_id untuk admin yang sedang melihat outlet tertentu. */
    storeId?: string | number | null;
}

export function useQueuePolling({ onChange, intervalMs = 5000, enabled = true, storeId }: Options) {
    // Simpan callback di ref supaya interval tidak perlu dibuat ulang tiap render
    // (pemanggil biasanya mengoper arrow function baru setiap render).
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const lastVersion = useRef<string | null>(null);
    const lastOrderId = useRef<number | null>(null);
    const inFlight = useRef(false);

    useEffect(() => {
        if (!enabled) return;

        // Ganti outlet = papan yang berbeda, fingerprint lama tidak berlaku lagi.
        lastVersion.current = null;
        lastOrderId.current = null;

        let stopped = false;

        const check = async () => {
            // Cegah penumpukan request kalau jaringan lambat / server lagi berat:
            // satu cek berjalan dalam satu waktu.
            if (stopped || inFlight.current) return;
            inFlight.current = true;
            try {
                const params = storeId ? { store_id: storeId } : undefined;
                const { data } = await api.get<QueueVersion>('/queue/version', { params });
                if (stopped) return;

                if (data.version === lastVersion.current) return; // antrian tidak berubah → tidak ada fetch berat

                const isFirstLoad = lastVersion.current === null;
                // Pesanan baru = id order/batch terbesar bertambah. Perubahan status
                // saja (mis. "makanan selesai") tidak dihitung sebagai pesanan baru.
                const newestId = Math.max(data.last_order_id, data.last_batch_id);
                const hasNewOrder = !isFirstLoad
                    && lastOrderId.current !== null
                    && newestId > lastOrderId.current;

                lastVersion.current = data.version;
                lastOrderId.current = newestId;

                onChangeRef.current({ version: data, isFirstLoad, hasNewOrder });
            } catch {
                // Diamkan: cek berikutnya akan mencoba lagi. Jangan reset lastVersion,
                // supaya error sesaat tidak memicu fetch berat yang tidak perlu.
            } finally {
                inFlight.current = false;
            }
        };

        check(); // muat pertama kali

        let timer: ReturnType<typeof setInterval> | null = null;

        const start = () => {
            if (timer === null) timer = setInterval(check, intervalMs);
        };
        const stop = () => {
            if (timer !== null) { clearInterval(timer); timer = null; }
        };

        const onVisibility = () => {
            if (document.hidden) {
                stop();
            } else {
                check(); // susul perubahan yang terlewat selagi tab tersembunyi
                start();
            }
        };

        if (!document.hidden) start();
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            stopped = true;
            stop();
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [enabled, intervalMs, storeId]);
}
