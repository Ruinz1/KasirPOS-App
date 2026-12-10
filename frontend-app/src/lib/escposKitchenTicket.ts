/**
 * Penyusun nota dapur dalam perintah ESC/POS (bahasa printer thermal), untuk
 * dicetak langsung lewat QZ Tray tanpa dialog browser.
 *
 * Isinya mengikuti nota dapur cetak browser di POSPage (#receipt-print, mode
 * kitchen) supaya dapur melihat hal yang sama, apa pun jalur cetaknya.
 */
import type { PaperWidth } from '@/lib/kitchenPrinterMap';

export interface KitchenTicketItem {
    quantity: number;
    /** Kode singkat dapur, mis. "BB -> Mercon". */
    code: string;
    /** Nama menu lengkap. */
    name: string;
    variant?: string | null;
    takeaway?: boolean;
    note?: string | null;
}

export interface KitchenTicketSection {
    /** Sub-judul kategori; null = tanpa sub-judul. */
    name: string | null;
    items: KitchenTicketItem[];
}

export interface KitchenTicket {
    /** "DAPUR" atau "DAPUR (TAMBAHAN)". */
    title: string;
    /** Nama bagian (warna), dicetak besar di kepala nota. null = tanpa label. */
    groupLabel?: string | null;
    categoryNames?: string[];
    orderNumber: string | number;
    orderType: string;
    customerName: string;
    tableNumber?: string | null;
    time: string;
    cashierName?: string;
    sections: KitchenTicketSection[];
}

// ─── Perintah ESC/POS ────────────────────────────────────────────────────────
const ESC = '\x1B';
const GS = '\x1D';
const INIT = `${ESC}@`;
const ALIGN_LEFT = `${ESC}a\x00`;
const ALIGN_CENTER = `${ESC}a\x01`;
const BOLD_ON = `${ESC}E\x01`;
const BOLD_OFF = `${ESC}E\x00`;
const SIZE_NORMAL = `${GS}!\x00`;
const SIZE_TALL = `${GS}!\x01`;   // tinggi 2x
const SIZE_BIG = `${GS}!\x11`;    // lebar & tinggi 2x
const REVERSE_ON = `${GS}B\x01`;  // teks putih di atas blok hitam
const REVERSE_OFF = `${GS}B\x00`;
const FEED = (n: number) => `${ESC}d${String.fromCharCode(n)}`;
const CUT = `${GS}V\x42\x00`;     // potong sebagian (diabaikan printer tanpa pemotong)

/** Jumlah karakter per baris (font A) untuk lebar kertas. */
export function lineWidth(paper: PaperWidth): number {
    return paper === 80 ? 48 : 32;
}

/**
 * Printer thermal hanya paham karakter dasar. Huruf beraksen dibuang aksennya,
 * simbol umum diganti padanan ASCII, sisanya (emoji dll) dihapus.
 */
export function toPrintable(text: string): string {
    return String(text ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[·•]/g, '-')
        .replace(/[–—]/g, '-')
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/→/g, '->')
        .replace(/[^\x20-\x7E\n]/g, '')
        .trim();
}

/** Pecah teks per kata supaya muat `width` karakter per baris. */
export function wrap(text: string, width: number): string[] {
    const words = toPrintable(text).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
        // Kata yang lebih panjang dari satu baris dipotong paksa.
        let w = word;
        while (w.length > width) {
            if (line) { lines.push(line); line = ''; }
            lines.push(w.slice(0, width));
            w = w.slice(width);
        }
        if (!w) continue;
        if (!line) line = w;
        else if (line.length + 1 + w.length <= width) line += ` ${w}`;
        else { lines.push(line); line = w; }
    }
    if (line) lines.push(line);
    return lines;
}

/** Teks kiri & kanan dalam satu baris (kanan rata kanan). */
function leftRight(left: string, right: string, width: number): string {
    const l = toPrintable(left);
    const r = toPrintable(right);
    const space = Math.max(1, width - l.length - r.length);
    return (l + ' '.repeat(space) + r).slice(0, Math.max(width, l.length + 1 + r.length));
}

export function buildKitchenTicket(ticket: KitchenTicket, paper: PaperWidth = 58): string {
    const W = lineWidth(paper);
    const BIG_W = Math.floor(W / 2); // karakter per baris saat ukuran 2x lebar
    const out: string[] = [];
    const line = (s = '') => out.push(`${s}\n`);
    const rule = (ch = '-') => line(ch.repeat(W));

    out.push(INIT);

    // ── Kepala nota ──
    out.push(ALIGN_CENTER, BOLD_ON, SIZE_TALL);
    line(toPrintable(ticket.title));
    out.push(SIZE_NORMAL);

    if (ticket.groupLabel) {
        // Nama bagian dicetak besar & terbalik supaya nota tidak tertukar antar bagian.
        out.push(SIZE_BIG, REVERSE_ON);
        wrap(ticket.groupLabel.toUpperCase(), BIG_W - 2).forEach(l => line(` ${l} `));
        out.push(REVERSE_OFF, SIZE_NORMAL);
        if (ticket.categoryNames?.length) {
            wrap(ticket.categoryNames.join(' - ').toUpperCase(), W).forEach(l => line(l));
        }
    }

    out.push(SIZE_BIG);
    line(`#${toPrintable(String(ticket.orderNumber))}`);
    out.push(SIZE_NORMAL);
    line(toPrintable(ticket.orderType).toUpperCase());
    out.push(SIZE_TALL);
    wrap(ticket.customerName || 'Pelanggan', W).forEach(l => line(l));
    if (ticket.tableNumber) {
        out.push(SIZE_BIG);
        line(`MEJA ${toPrintable(String(ticket.tableNumber))}`);
    }
    out.push(SIZE_NORMAL, BOLD_OFF, ALIGN_LEFT);
    line(leftRight(ticket.time, ticket.cashierName ?? '', W));
    rule('=');

    // ── Daftar item ──
    const showSubheadings = ticket.sections.filter(s => s.name).length > 1;
    ticket.sections.forEach((section, si) => {
        if (showSubheadings && section.name) {
            const qty = section.items.reduce((n, it) => n + Number(it.quantity || 0), 0);
            out.push(BOLD_ON);
            line(leftRight(section.name.toUpperCase(), String(qty), W));
            out.push(BOLD_OFF);
            rule('-');
        }

        section.items.forEach((item, ii) => {
            // Qty & kode dapur besar: yang pertama dibaca juru masak.
            const qty = `${item.quantity}x `;
            out.push(BOLD_ON, SIZE_TALL);
            wrap(item.code || item.name, W - qty.length).forEach((l, i) => {
                line((i === 0 ? qty : ' '.repeat(qty.length)) + l);
            });
            out.push(SIZE_NORMAL, BOLD_OFF);

            const indent = ' '.repeat(qty.length);
            wrap(item.name.toUpperCase(), W - indent.length).forEach(l => line(indent + l));

            const tags: string[] = [];
            if (item.variant) tags.push(`[${toPrintable(item.variant)}]`);
            if (item.takeaway) tags.push('[BUNGKUS]');
            if (tags.length) {
                out.push(BOLD_ON);
                wrap(tags.join(' '), W - indent.length).forEach(l => line(indent + l));
                out.push(BOLD_OFF);
            }
            if (item.note) {
                out.push(BOLD_ON, REVERSE_ON);
                wrap(`Note: ${item.note}`, W - indent.length).forEach(l => line(indent + l));
                out.push(REVERSE_OFF, BOLD_OFF);
            }

            const lastItem = si === ticket.sections.length - 1 && ii === section.items.length - 1;
            if (!lastItem) line('- '.repeat(Math.floor(W / 2)).trimEnd());
        });

        if (si < ticket.sections.length - 1) line();
    });

    rule('=');
    out.push(FEED(4), CUT);
    return out.join('');
}

/** Nota uji untuk tombol "Tes Cetak" di pengaturan printer. */
export function buildTestTicket(printerName: string, label: string, paper: PaperWidth = 58): string {
    return buildKitchenTicket({
        title: 'TES PRINTER DAPUR',
        groupLabel: label,
        orderNumber: 'TES',
        orderType: 'Nota uji',
        customerName: toPrintable(printerName),
        time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        sections: [{
            name: null,
            items: [{ quantity: 1, code: 'TES', name: `Bagian ${label} tercetak di printer ini` }],
        }],
    }, paper);
}
