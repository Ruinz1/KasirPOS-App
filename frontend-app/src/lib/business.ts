import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';

/**
 * Jenis usaha & modul (fitur) per outlet.
 * Sumber kebenaran ada di backend (Store::BUSINESS_TYPES); file ini hanya
 * berisi tampilan (ikon/teks) dan helper untuk membaca `store.features`.
 */

// 'apotek' = Apotek / Klinik (satu jenis usaha: obat + layanan pasien)
export type BusinessType = 'fnb' | 'retail' | 'apotek' | 'jasa' | 'lainnya';

export type FeatureKey =
  | 'dine_in'
  | 'tables'
  | 'kitchen_queue'
  | 'recipes'
  | 'daily_shopping'
  | 'parking'
  | 'delivery'
  | 'members'
  | 'product_stock'
  | 'expiry'
  | 'service_queue'
  | 'inventory'
  | 'payment_tab'
  | 'queue';

export type Features = Record<FeatureKey, boolean>;

export interface BusinessTypeOption {
  key: BusinessType;
  label: string;
  description: string;
  item_label: string;
  features: Features;
}

/** Modul yang bisa dinyalakan/dimatikan owner (antrian diatur terpisah). */
export const FEATURE_LABELS: Record<Exclude<FeatureKey, 'queue'>, { label: string; description: string }> = {
  dine_in: { label: 'Makan di Tempat', description: 'Pilihan Dine In di kasir' },
  tables: { label: 'Manajemen Meja', description: 'Halaman Meja & pilih meja di kasir' },
  kitchen_queue: { label: 'Antrian Dapur & Bar', description: 'Antrian makanan/minuman, nota dapur, kategori dapur' },
  recipes: { label: 'Menu & Resep', description: 'Menu dengan resep bahan baku (HPP otomatis)' },
  daily_shopping: { label: 'Belanja Harian', description: 'Catatan belanja bahan harian' },
  parking: { label: 'Parkir', description: 'Karcis parkir motor/mobil' },
  delivery: { label: 'Delivery', description: 'Pesan antar & ongkir per km' },
  members: { label: 'Member & Poin', description: 'Member pelanggan & reward poin' },
  product_stock: { label: 'Produk & Stok', description: 'SKU, barcode, harga modal, stok masuk/keluar, kartu stok' },
  expiry: { label: 'Tanggal Kedaluwarsa', description: 'Catat & pantau tanggal kedaluwarsa produk' },
  service_queue: { label: 'Antrian Nomor (Pasien/Pelanggan)', description: 'Ambil nomor, panggil ke loket/poli dengan suara, layar TV & kiosk' },
  inventory: { label: 'Inventori', description: 'Stok bahan / perlengkapan & inventaris peralatan, bisa impor dari Excel' },
  payment_tab: { label: 'Tab Pembayaran', description: 'Layar khusus pelunasan & tambah pesanan: lihat status sudah/belum bayar, dine in & takeaway' },
};

/** Ikon (emoji) per jenis usaha — ringan, tanpa aset tambahan. */
export const BUSINESS_TYPE_ICON: Record<BusinessType, string> = {
  fnb: '🍜',
  retail: '🛒',
  apotek: '💊',
  jasa: '✂️',
  lainnya: '🏪',
};

/** Fitur F&B penuh — dipakai sebelum data toko termuat agar data lama tidak "hilang". */
const FNB_FEATURES: Features = {
  dine_in: true, tables: true, kitchen_queue: true, recipes: true, daily_shopping: true,
  parking: true, delivery: true, members: true, product_stock: false, expiry: false, service_queue: false, inventory: true, queue: true,
  // Sengaja false: nilai sebenarnya datang dari /store. Kalau default true,
  // tab Pembayaran sempat berkedip muncul di outlet yang mematikannya.
  payment_tab: false,
};

/** Jabatan yang disarankan per jenis usaha (form karyawan). */
export const POSITIONS_BY_TYPE: Record<BusinessType, string[]> = {
  fnb: ['Manager', 'Supervisor', 'Admin', 'Kasir', 'Koki', 'Kitchen Assistant', 'Waiter/Waitress', 'Steward', 'Cleaning Service'],
  retail: ['Manager', 'Supervisor', 'Admin', 'Kasir', 'Pramuniaga', 'Staf Gudang', 'Kurir', 'Cleaning Service'],
  apotek: ['Manager', 'Dokter', 'Perawat', 'Bidan', 'Apoteker', 'Asisten Apoteker', 'Petugas Pendaftaran', 'Kasir', 'Staf Gudang', 'Admin', 'Kurir', 'Cleaning Service'],
  jasa: ['Manager', 'Supervisor', 'Kasir', 'Teknisi', 'Kapster / Stylist', 'Admin', 'Kurir', 'Cleaning Service'],
  lainnya: ['Manager', 'Supervisor', 'Admin', 'Kasir', 'Staf', 'Kurir'],
};

/** Satuan produk yang umum dipakai. */
export const PRODUCT_UNITS = ['pcs', 'box', 'pak', 'lusin', 'kg', 'gram', 'liter', 'ml', 'botol', 'strip', 'tablet', 'kapsul', 'tube', 'sachet', 'set', 'jam', 'sesi'];

export function useStoreInfo() {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: ['store'],
    queryFn: async () => (await api.get('/store')).data,
    enabled: !!user?.store_id,
    staleTime: 1000 * 60 * 5,
    retry: false,
  });
  return data as any;
}

/**
 * Info jenis usaha & modul outlet aktif.
 *   const { has, itemLabel, isFnb } = useBusiness();
 *   if (has('tables')) ...
 */
export function useBusiness() {
  const store = useStoreInfo();
  const features: Features = { ...FNB_FEATURES, ...(store?.features ?? {}) };
  const type: BusinessType = (store?.business_type as BusinessType) || 'fnb';

  return {
    store,
    loaded: !!store,
    type,
    typeLabel: (store?.business_type_label as string) || 'Makanan & Minuman (F&B)',
    itemLabel: (store?.item_label as string) || 'Menu',
    isFnb: type === 'fnb',
    features,
    has: (feature: FeatureKey) => !!features[feature],
  };
}

export function useBusinessTypes() {
  return useQuery<BusinessTypeOption[]>({
    queryKey: ['business-types'],
    queryFn: async () => (await api.get('/business-types')).data,
    staleTime: 1000 * 60 * 60,
  });
}
