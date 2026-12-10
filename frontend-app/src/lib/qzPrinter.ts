/**
 * Jembatan ke QZ Tray — aplikasi kecil di laptop kasir yang membuat web bisa
 * mencetak langsung ke printer Windows tertentu (berdasarkan nama), tanpa dialog
 * print browser. Dipakai untuk mengirim nota dapur per bagian ke printernya
 * masing-masing (mis. Bakso → Printer A, Nasi Goreng → Printer B).
 *
 * Kalau QZ Tray tidak terpasang / tidak berjalan, semua fungsi di sini gagal
 * dengan cepat dan pemanggil kembali ke cetak lewat browser (`window.print()`).
 */
import qz from 'qz-tray';
import api from '@/lib/api';

let securityReady = false;
let connecting: Promise<void> | null = null;

/**
 * Sertifikat & tanda tangan diambil dari backend. Kalau backend belum diberi
 * sertifikat, sertifikat kosong dikirim dan QZ Tray tetap bisa dipakai — hanya
 * saja muncul popup "Allow" dari QZ Tray setiap kali terhubung.
 */
function setupSecurity() {
    if (securityReady) return;
    securityReady = true;

    qz.security.setCertificatePromise((resolve) => {
        api.get('/qz/certificate', { responseType: 'text', transformResponse: [(d) => d] })
            .then((res) => resolve(typeof res.data === 'string' ? res.data : ''))
            .catch(() => resolve(''));
    });

    qz.security.setSignatureAlgorithm('SHA512');
    qz.security.setSignaturePromise((toSign) => (resolve) => {
        api.post('/qz/sign', { request: toSign })
            .then((res) => resolve(res.data?.signature ?? ''))
            .catch(() => resolve(''));
    });
}

export function isQzConnected(): boolean {
    return qz.websocket.isActive();
}

/** Hubungkan ke QZ Tray (sekali; koneksi yang sudah aktif dipakai ulang). */
export async function connectQz(): Promise<void> {
    if (qz.websocket.isActive()) return;
    if (connecting) return connecting;

    setupSecurity();
    connecting = qz.websocket
        .connect({ retries: 1, delay: 1 })
        .finally(() => {
            connecting = null;
        });
    return connecting;
}

/** Coba hubungkan; true kalau QZ Tray siap dipakai. Tidak pernah melempar error. */
export async function tryConnectQz(): Promise<boolean> {
    try {
        await connectQz();
        return true;
    } catch {
        return false;
    }
}

export async function listPrinters(): Promise<string[]> {
    await connectQz();
    const found = await qz.printers.find();
    return (Array.isArray(found) ? found : [found]).filter(Boolean).sort((a, b) => a.localeCompare(b));
}

/** Kirim data mentah (perintah ESC/POS) ke printer bernama `printerName`. */
export async function printRaw(printerName: string, data: string): Promise<void> {
    await connectQz();
    const config = qz.configs.create(printerName, { encoding: 'ISO-8859-1' });
    await qz.print(config, [{ type: 'raw', format: 'command', flavor: 'plain', data }]);
}

/** Pesan error yang bisa dibaca kasir. */
export function qzErrorMessage(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === 'string') return err;
    return 'Gagal mencetak';
}
