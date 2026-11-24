/**
 * Impor inventori dari Excel (.xlsx / .xls / .csv).
 *
 * File dibaca di browser. Nama kolom dicocokkan secara longgar sehingga Excel
 * milik toko (mis. "Nama Barang", "Qty", "Harga Satuan", "Kondisi") bisa
 * langsung dipakai tanpa harus persis sama dengan template.
 */
import type { BusinessType } from '@/lib/business';

export type InvType = 'stock' | 'equipment';

export interface ImportRow {
  row: number;
  sheet: string;
  name: string;
  type: InvType;
  category?: string;
  unit?: string;
  current_stock?: number;
  min_stock?: number;
  price_per_unit?: number;
  total_price?: number;
  quantity?: number;
  status?: string;
  description?: string;
  is_shared?: boolean;
  /** Masalah yang ditemukan saat membaca (baris tetap ditampilkan). */
  problems: string[];
}

type Field = Exclude<keyof ImportRow, 'row' | 'sheet' | 'problems'> | 'jumlah';

/** Alias nama kolom → field. Dicocokkan setelah dinormalkan (huruf kecil, tanpa simbol). */
const ALIASES: Record<Field, string[]> = {
  name: ['nama', 'nama barang', 'nama bahan', 'nama item', 'item', 'barang', 'nama produk', 'produk', 'nama inventaris', 'nama alat', 'bahan'],
  type: ['jenis', 'tipe', 'type', 'jenis inventori', 'jenis barang'],
  category: ['kategori', 'kelompok', 'golongan', 'category', 'kategori barang'],
  unit: ['satuan', 'unit', 'uom', 'sat'],
  current_stock: ['stok', 'stock', 'stok awal', 'stok saat ini', 'sisa stok', 'persediaan', 'jumlah stok', 'qty stok', 'saldo'],
  min_stock: ['min stok', 'stok min', 'stok minimum', 'minimal stok', 'stok minimal', 'min', 'minimum', 'batas minimum', 'reorder', 'min stock'],
  price_per_unit: ['harga satuan', 'harga per satuan', 'harga unit', 'harga beli', 'harga', 'harga per unit', 'hpp', 'harga beli satuan', 'price'],
  total_price: ['total', 'total harga', 'nilai', 'nilai barang', 'jumlah harga', 'subtotal', 'total nilai', 'nilai aset', 'nilai total'],
  quantity: ['jumlah unit', 'banyak', 'qty unit', 'jumlah alat'],
  jumlah: ['jumlah', 'qty', 'kuantitas', 'quantity', 'jml'],
  status: ['kondisi', 'status', 'keadaan'],
  description: ['keterangan', 'catatan', 'deskripsi', 'ket', 'note', 'notes', 'lokasi'],
  is_shared: ['stok bersama', 'bersama', 'shared', 'gudang bersama'],
};

const norm = (s: unknown) =>
  String(s ?? '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

const ALIAS_LOOKUP: Record<string, Field> = Object.fromEntries(
  (Object.entries(ALIASES) as [Field, string[]][]).flatMap(([f, list]) => list.map((a) => [norm(a), f])),
);

function fieldFor(header: unknown): Field | null {
  const h = norm(header);
  if (!h) return null;
  if (ALIAS_LOOKUP[h]) return ALIAS_LOOKUP[h];
  // "Harga Satuan (Rp)", "Stok Awal Bulan" dll: cocokkan awalan alias terpanjang
  let best: { f: Field; len: number } | null = null;
  for (const [alias, f] of Object.entries(ALIAS_LOOKUP)) {
    if ((h.startsWith(alias + ' ') || h === alias) && (!best || alias.length > best.len)) best = { f, len: alias.length };
  }
  return best?.f ?? null;
}

/** "Rp 12.500" → 12500, "1,5" → 1.5, "12.500,75" → 12500.75, 3 → 3 */
export function parseNumber(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  let s = String(v).replace(/rp|idr/gi, '').replace(/\s/g, '').replace(/[^0-9.,-]/g, '');
  if (!s) return undefined;
  if (s.includes('.') && s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  // Hanya koma: "12,500" / "1,250,000" = ribuan; "1,5" = desimal
  else if (s.includes(',')) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}

function parseType(v: unknown, fallback: InvType): InvType {
  const s = norm(v);
  if (!s) return fallback;
  if (/(inventaris|peralatan|alat|aset|asset|equipment|perlengkapan tetap)/.test(s)) return 'equipment';
  if (/(stok|stock|bahan|habis pakai|persediaan|konsumsi)/.test(s)) return 'stock';
  return fallback;
}

const sheetType = (name: string): InvType =>
  /(inventaris|peralatan|aset|asset|equipment|alat)/i.test(name) ? 'equipment' : 'stock';

const SKIP_SHEETS = /(petunjuk|panduan|instruksi|cara|readme|info)/i;

/** Baca semua sheet → baris impor. */
export async function readInventoryFile(file: File): Promise<{ rows: ImportRow[]; unknownHeaders: string[] }> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  const rows: ImportRow[] = [];
  const unknown = new Set<string>();

  for (const sheetName of wb.SheetNames) {
    if (SKIP_SHEETS.test(sheetName)) continue;
    const grid: unknown[][] = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '', blankrows: true });
    if (!grid.length) continue;

    // Baris judul = baris pertama (dari 10 teratas) yang punya kolom nama barang
    const headerIdx = grid.slice(0, 10).findIndex((r) => r.some((c) => fieldFor(c) === 'name'));
    if (headerIdx < 0) continue;
    const headers = grid[headerIdx].map(fieldFor);
    grid[headerIdx].forEach((h, i) => { if (String(h).trim() && !headers[i]) unknown.add(String(h).trim()); });
    const hasStockCol = headers.includes('current_stock');
    const defaultType = headers.includes('status') && !hasStockCol ? 'equipment' : sheetType(sheetName);

    for (let r = headerIdx + 1; r < grid.length; r++) {
      const cells = grid[r];
      const get = (f: Field) => {
        const i = headers.indexOf(f);
        return i >= 0 ? cells[i] : undefined;
      };
      const name = String(get('name') ?? '').trim();
      // Baris kosong / baris total di bawah tabel dilewati
      if (!name && cells.every((c) => String(c).trim() === '')) continue;
      if (/^(total|jumlah|grand total)$/i.test(name)) continue;

      const type = parseType(get('type'), defaultType);
      const jumlah = parseNumber(get('jumlah'));
      const row: ImportRow = {
        row: r + 1,
        sheet: sheetName,
        name,
        type,
        category: String(get('category') ?? '').trim() || undefined,
        unit: String(get('unit') ?? '').trim() || undefined,
        current_stock: parseNumber(get('current_stock')) ?? (type === 'stock' ? jumlah : undefined),
        min_stock: parseNumber(get('min_stock')),
        price_per_unit: parseNumber(get('price_per_unit')),
        total_price: parseNumber(get('total_price')),
        quantity: parseNumber(get('quantity')) ?? (type === 'equipment' ? jumlah : undefined),
        status: String(get('status') ?? '').trim() || undefined,
        description: String(get('description') ?? '').trim() || undefined,
        is_shared: /^(ya|y|yes|true|1|bersama)$/i.test(String(get('is_shared') ?? '').trim()) || undefined,
        problems: [],
      };
      if (!name) row.problems.push('Nama kosong');
      for (const k of ['current_stock', 'min_stock', 'price_per_unit', 'total_price', 'quantity'] as const) {
        const v = row[k];
        if (v !== undefined && v < 0) row.problems.push(`${k} negatif`);
      }
      if (row.quantity !== undefined) row.quantity = Math.max(1, Math.round(row.quantity));
      rows.push(row);
    }
  }
  return { rows, unknownHeaders: [...unknown] };
}

/** Contoh isi template per jenis usaha. */
const EXAMPLES: Record<BusinessType, { stock: (string | number)[][]; equipment: (string | number)[][]; note: string }> = {
  fnb: {
    stock: [
      ['Daging Sapi', 'Bahan Utama', 'kg', 10, 2, 120000, ''],
      ['Mie Kuning', 'Bahan Utama', 'kg', 15, 5, 14000, ''],
      ['Gas LPG 3 kg', 'Operasional', 'tabung', 6, 2, 22000, ''],
    ],
    equipment: [
      ['Kompor 2 Tungku', 'Dapur', 2, 'Baik', 850000, 'Dapur belakang'],
      ['Freezer 200L', 'Dapur', 1, 'Baik', 3500000, ''],
      ['Meja Makan', 'Ruang Makan', 8, 'Baik', 450000, ''],
    ],
    note: 'Stok Bahan = bahan baku & bahan habis pakai yang dipakai resep menu. Inventaris = peralatan dapur & ruang makan.',
  },
  retail: {
    stock: [
      ['Kantong Plastik Sedang', 'Kemasan', 'pak', 20, 5, 12000, ''],
      ['Kertas Struk 58mm', 'Operasional', 'roll', 30, 10, 4500, ''],
      ['Lakban Bening', 'Operasional', 'pcs', 12, 3, 9000, ''],
    ],
    equipment: [
      ['Rak Display Besi', 'Toko', 6, 'Baik', 650000, ''],
      ['Mesin Kasir / Printer', 'Kasir', 1, 'Baik', 1200000, ''],
      ['Timbangan Digital', 'Toko', 1, 'Baik', 450000, ''],
    ],
    note: 'Barang yang DIJUAL dicatat di menu Produk & Stok. Inventori di sini untuk perlengkapan toko (kemasan, kertas struk) & inventaris peralatan.',
  },
  apotek: {
    stock: [
      ['Plastik Klip Obat', 'Kemasan', 'pak', 20, 5, 8000, ''],
      ['Kertas Puyer', 'Kemasan', 'pak', 10, 3, 6000, ''],
      ['Sarung Tangan Medis', 'Habis Pakai', 'box', 5, 2, 55000, ''],
    ],
    equipment: [
      ['Tensimeter Digital', 'Alat Medis', 2, 'Baik', 350000, 'Ruang periksa'],
      ['Lemari Obat Kaca', 'Penyimpanan', 3, 'Baik', 1800000, ''],
      ['Kulkas Vaksin', 'Penyimpanan', 1, 'Baik', 4200000, ''],
    ],
    note: 'Obat yang DIJUAL dicatat di menu Produk & Stok (lengkap dengan kedaluwarsa). Inventori di sini untuk bahan habis pakai & alat medis.',
  },
  jasa: {
    stock: [
      ['Shampo 1 Liter', 'Bahan Habis Pakai', 'botol', 6, 2, 45000, ''],
      ['Handuk Sekali Pakai', 'Bahan Habis Pakai', 'pak', 10, 3, 25000, ''],
      ['Detergen Cair', 'Bahan Habis Pakai', 'liter', 20, 5, 15000, ''],
    ],
    equipment: [
      ['Kursi Pangkas Hidrolik', 'Peralatan', 3, 'Baik', 2500000, ''],
      ['Hair Dryer', 'Peralatan', 4, 'Baik', 350000, ''],
      ['Mesin Cuci 10 kg', 'Peralatan', 2, 'Maintenance', 4500000, 'Servis rutin'],
    ],
    note: 'Stok Bahan = bahan habis pakai untuk layanan. Inventaris = peralatan kerja.',
  },
  lainnya: {
    stock: [
      ['Bahan A', 'Bahan', 'pcs', 10, 2, 5000, ''],
      ['Bahan B', 'Bahan', 'kg', 5, 1, 20000, ''],
    ],
    equipment: [
      ['Meja Kerja', 'Peralatan', 2, 'Baik', 750000, ''],
      ['Laptop Kasir', 'Elektronik', 1, 'Baik', 6000000, ''],
    ],
    note: 'Stok Bahan = barang habis pakai. Inventaris = peralatan/aset.',
  },
};

export const STOCK_HEADERS = ['Nama Barang', 'Kategori', 'Satuan', 'Stok', 'Min Stok', 'Harga Satuan', 'Keterangan'];
export const EQUIPMENT_HEADERS = ['Nama Barang', 'Kategori', 'Jumlah', 'Kondisi', 'Harga Satuan', 'Keterangan'];

/** Unduh template Excel yang contoh isinya mengikuti jenis usaha. */
export async function downloadInventoryTemplate(type: BusinessType, typeLabel: string, storeName?: string) {
  const XLSX = await import('xlsx');
  const ex = EXAMPLES[type] ?? EXAMPLES.lainnya;
  const wb = XLSX.utils.book_new();

  const stock = XLSX.utils.aoa_to_sheet([STOCK_HEADERS, ...ex.stock]);
  stock['!cols'] = [{ wch: 28 }, { wch: 16 }, { wch: 10 }, { wch: 8 }, { wch: 9 }, { wch: 14 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, stock, 'Stok Bahan');

  const equip = XLSX.utils.aoa_to_sheet([EQUIPMENT_HEADERS, ...ex.equipment]);
  equip['!cols'] = [{ wch: 28 }, { wch: 16 }, { wch: 8 }, { wch: 12 }, { wch: 14 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, equip, 'Inventaris');

  const guide = XLSX.utils.aoa_to_sheet([
    [`Template Impor Inventori — ${typeLabel}${storeName ? ` (${storeName})` : ''}`],
    [],
    ['Cara pakai'],
    ['1. Hapus baris contoh, isi data Anda. Satu baris = satu barang.'],
    ['2. Sheet "Stok Bahan" untuk barang yang stoknya berkurang (bahan, kemasan, habis pakai).'],
    ['3. Sheet "Inventaris" untuk peralatan / aset (dicatat jumlah unit & kondisinya).'],
    ['4. Kolom wajib: Nama Barang. Kolom lain boleh kosong (Satuan default pcs, Kondisi default Baik).'],
    ['5. Harga boleh ditulis 12000 atau Rp 12.000. Total dihitung otomatis dari Stok x Harga Satuan.'],
    ['6. Excel milik Anda sendiri juga bisa langsung diimpor — nama kolom seperti "Qty", "Harga Beli",'],
    ['   "Nama Bahan" dikenali otomatis. Kolom "Jenis" (Stok/Inventaris) boleh dipakai di satu sheet.'],
    ['7. Barang yang namanya sudah ada: bisa dilewati, diperbarui, atau stoknya ditambah (pilih saat impor).'],
    [],
    ['Catatan jenis usaha'],
    [ex.note],
  ]);
  guide['!cols'] = [{ wch: 100 }];
  XLSX.utils.book_append_sheet(wb, guide, 'Petunjuk');

  XLSX.writeFile(wb, `Template_Inventori_${typeLabel.replace(/[^a-z0-9]+/gi, '_')}.xlsx`);
}
