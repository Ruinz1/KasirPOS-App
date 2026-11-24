import { Coffee, Package, Pill, Scissors, Store, type LucideIcon } from 'lucide-react';
import type { BusinessType, Features } from '@/lib/business';

/**
 * Profil kasir per jenis usaha: teks, ikon, dan perilaku yang berbeda antara
 * rumah makan, toko, apotek/klinik, dan jasa. Semua penyesuaian halaman
 * Kasir dibaca dari sini supaya konsisten.
 */
export interface PosProfile {
  title: string;
  subtitle: string;
  itemNoun: string;              // "menu", "produk", "obat", "layanan"
  searchPlaceholder: string;
  customerPlaceholder: string;
  customerNoun: string;          // "pembeli", "pasien", "pelanggan"
  icon: LucideIcon;              // ikon kartu item (non-F&B)
  /** Fokus otomatis ke kolom cari agar scanner barcode langsung bisa dipakai. */
  scannerFocus: boolean;
  /** Tampilkan stok & satuan di kartu item. */
  showStock: boolean;
  /** Tampilkan & blokir tanggal kedaluwarsa (apotek). */
  showExpiry: boolean;
  /** Isian resep dokter (no. resep & nama dokter) — apotek. */
  prescription: boolean;
  /** Ambil nama pasien/pelanggan dari Antrian Nomor. */
  fromQueue: boolean;
  /** Nota dapur & cetak per bagian dapur. */
  kitchenReceipt: boolean;
  /** Tombol Bungkus/Makan per item. */
  perItemTakeaway: boolean;
  /** Tulis tipe pesanan (Dine In / Takeaway) di nota. */
  orderTypeOnReceipt: boolean;
}

export function getPosProfile(type: BusinessType, features: Features, itemLabel: string): PosProfile {
  const base: PosProfile = {
    title: 'Kasir',
    subtitle: 'Transaksi penjualan',
    itemNoun: itemLabel.toLowerCase(),
    searchPlaceholder: `Cari ${itemLabel.toLowerCase()}...`,
    customerPlaceholder: 'Nama pembeli (opsional)',
    customerNoun: 'pembeli',
    icon: Store,
    scannerFocus: features.product_stock,
    showStock: true,
    showExpiry: features.expiry,
    prescription: false,
    fromQueue: features.service_queue,
    kitchenReceipt: features.kitchen_queue,
    perItemTakeaway: features.dine_in,
    orderTypeOnReceipt: features.dine_in || features.delivery,
  };

  switch (type) {
    case 'fnb':
      return { ...base, title: 'Kasir', subtitle: 'Pesanan makan & minum', itemNoun: 'menu', searchPlaceholder: 'Cari menu...', icon: Coffee };
    case 'retail':
      return {
        ...base, title: 'Kasir Toko', subtitle: 'Scan barcode atau ketik nama produk', itemNoun: 'produk',
        searchPlaceholder: 'Scan barcode / cari produk (Enter = tambah)', icon: Package,
      };
    case 'apotek':
      // Apotek / Klinik: obat (stok, kedaluwarsa, resep) + layanan/tindakan pasien
      return {
        ...base, title: 'Kasir Apotek / Klinik', subtitle: 'Obat, resep & layanan pasien', itemNoun: 'obat / layanan',
        searchPlaceholder: 'Scan barcode / cari obat atau layanan (Enter = tambah)',
        customerPlaceholder: 'Nama pasien / pembeli (opsional)', customerNoun: 'pasien', icon: Pill, prescription: true,
      };
    case 'jasa':
      return {
        ...base, title: 'Kasir Layanan', subtitle: 'Tagihan jasa pelanggan', itemNoun: 'layanan',
        searchPlaceholder: 'Cari layanan...', customerPlaceholder: 'Nama pelanggan',
        customerNoun: 'pelanggan', icon: Scissors, showStock: features.product_stock,
      };
    default:
      return { ...base, subtitle: 'Scan barcode atau cari produk', icon: Package };
  }
}

/** Selisih hari ke tanggal kedaluwarsa (negatif = sudah lewat). */
export function daysToExpiry(date?: string | null): number | null {
  if (!date) return null;
  const target = new Date(date.slice(0, 10) + 'T00:00:00').getTime();
  const today = new Date(new Date().toDateString()).getTime();
  return Math.round((target - today) / 86400000);
}
