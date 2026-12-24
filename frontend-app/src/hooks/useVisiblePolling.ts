import { useEffect, useRef } from 'react';

/**
 * setInterval yang berhenti saat tab tidak terlihat.
 *
 * Dipakai untuk auto-refresh halaman biasa (menu, meja, kasir). Tanpa ini, tab
 * yang dibiarkan terbuka — misalnya layar kasir yang ditinggal semalaman atau
 * tab menu yang tertimbun di belakang — tetap menembak API tiap beberapa detik
 * walau tidak ada yang melihat. Itu penyumbang besar trafik sia-sia.
 *
 * Begitu tab dibuka lagi, callback langsung dijalankan sekali supaya data
 * menyusul tanpa menunggu satu interval penuh.
 *
 * Untuk papan antrian pakai useQueuePolling — selain menghormati visibilitas,
 * hook itu juga menahan fetch berat sampai isi antrian benar-benar berubah.
 */
export function useVisiblePolling(
    callback: () => void,
    intervalMs: number,
    enabled = true,
) {
    // Callback disimpan di ref supaya interval tidak dibuat ulang tiap render.
    const cbRef = useRef(callback);
    cbRef.current = callback;

    useEffect(() => {
        if (!enabled) return;

        let timer: ReturnType<typeof setInterval> | null = null;

        const start = () => {
            if (timer === null) timer = setInterval(() => cbRef.current(), intervalMs);
        };
        const stop = () => {
            if (timer !== null) { clearInterval(timer); timer = null; }
        };

        const onVisibility = () => {
            if (document.hidden) {
                stop();
            } else {
                cbRef.current(); // susul data yang terlewat selagi tab tersembunyi
                start();
            }
        };

        if (!document.hidden) start();
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            stop();
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [intervalMs, enabled]);
}
