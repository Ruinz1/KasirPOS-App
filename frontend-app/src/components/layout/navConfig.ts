import {
  LayoutDashboard, Package, Coffee, ShoppingCart, BarChart3, Users, DollarSign, Shield, Store, UserCog,
  Building2, ClipboardList, History, ShoppingBag, CalendarClock, Table, ChefHat, GlassWater, Clock, Star,
  Gift, ScrollText, ParkingCircle, FileText, Boxes, KeyRound, Ticket, BadgeCheck, Wallet, UsersRound, HandCoins,
  Settings, type LucideIcon,
  LayoutGrid, Receipt, BadgePercent,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { FeatureKey, useBusiness } from '@/lib/business';
import { serviceQueueLabel } from '@/lib/serviceQueue';

/**
 * Struktur menu sidebar: dikelompokkan sesuai kegunaan (Kasir, Antrian,
 * Produk & Stok, ...). Owner melihat semua kelompok; role lain hanya melihat
 * menu yang izinnya dimiliki. Kelompok kosong otomatis disembunyikan.
 */

export type NavGroupKey = 'utama' | 'kasir' | 'antrian' | 'pelanggan' | 'produk' | 'laporan' | 'karyawan' | 'usaha' | 'akun' | 'admin';

export const NAV_GROUPS: Array<{ key: NavGroupKey; label: string; icon: LucideIcon; description: string }> = [
  { key: 'utama', label: 'Utama', icon: LayoutDashboard, description: 'Ringkasan usaha' },
  { key: 'kasir', label: 'Kasir', icon: ShoppingCart, description: 'Transaksi, meja, riwayat & shift kasir' },
  { key: 'antrian', label: 'Antrian', icon: ClipboardList, description: 'Antrian pesanan, dapur & nomor antrian' },
  { key: 'pelanggan', label: 'Pelanggan', icon: Star, description: 'Member, reward poin & promo' },
  { key: 'produk', label: 'Produk & Stok', icon: Boxes, description: 'Menu/produk, inventori & belanja' },
  { key: 'laporan', label: 'Laporan & Keuangan', icon: Wallet, description: 'Laporan penjualan, modal & audit' },
  { key: 'karyawan', label: 'Karyawan', icon: UsersRound, description: 'Data karyawan, cuti & hak akses' },
  { key: 'usaha', label: 'Usaha', icon: Settings, description: 'Outlet & pengaturan toko' },
  { key: 'akun', label: 'Akun', icon: BadgeCheck, description: 'Akses akun Anda' },
  { key: 'admin', label: 'Admin Sistem', icon: Shield, description: 'Pengelolaan seluruh sistem' },
];

export interface MenuEntry {
  icon: LucideIcon;
  label: string;
  path: string;
  group: NavGroupKey;
  /** Izin yang membuka menu ini (lihat PermissionCatalog di backend). */
  permission: string;
  /** Modul jenis usaha yang wajib aktif agar menu tampil. */
  features?: FeatureKey[];
}

export const ALL_MENU_ITEMS: MenuEntry[] = [
  { icon: LayoutDashboard, label: 'Dashboard', path: '/', group: 'utama', permission: 'view_dashboard' },

  { icon: ShoppingCart, label: 'Kasir', path: '/pos', group: 'kasir', permission: 'manage_orders' },
  // Tab Pembayaran: layar khusus pelunasan & tambah pesanan (bisa dimatikan per outlet)
  { icon: HandCoins, label: 'Pembayaran', path: '/payment', group: 'kasir', permission: 'manage_orders', features: ['payment_tab'] },
  { icon: FileText, label: 'Nota Pesanan', path: '/nota-pesanan', group: 'kasir', permission: 'manage_orders', features: ['kitchen_queue'] },
  { icon: Table, label: 'Meja', path: '/tables', group: 'kasir', permission: 'manage_orders', features: ['tables'] },
  { icon: ParkingCircle, label: 'Parkir', path: '/parking', group: 'kasir', permission: 'manage_orders', features: ['parking'] },
  { icon: History, label: 'Riwayat Pesanan', path: '/order-history', group: 'kasir', permission: 'manage_orders' },

  { icon: Ticket, label: 'Antrian Pasien', path: '/service-queue', group: 'antrian', permission: 'manage_orders', features: ['service_queue'] },
  { icon: ClipboardList, label: 'Antrian Pesanan', path: '/queue', group: 'antrian', permission: 'manage_orders', features: ['queue'] },
  { icon: ChefHat, label: 'Antrian Makanan', path: '/queue/food', group: 'antrian', permission: 'manage_orders', features: ['queue', 'kitchen_queue'] },
  { icon: GlassWater, label: 'Antrian Minuman', path: '/queue/drink', group: 'antrian', permission: 'manage_orders', features: ['queue', 'kitchen_queue'] },

  { icon: Star, label: 'Member', path: '/members', group: 'pelanggan', permission: 'manage_orders', features: ['members'] },
  { icon: Gift, label: 'Reward Poin', path: '/point-rewards', group: 'pelanggan', permission: 'manage_orders', features: ['members'] },
  { icon: BadgePercent, label: 'Promo', path: '/promos', group: 'pelanggan', permission: 'manage_menu' },

  { icon: Coffee, label: 'Menu', path: '/menu', group: 'produk', permission: 'view_menu', features: ['recipes'] },
  { icon: Boxes, label: 'Produk & Stok', path: '/products', group: 'produk', permission: 'view_menu' },
  { icon: Package, label: 'Inventori', path: '/inventory', group: 'produk', permission: 'view_inventory', features: ['inventory'] },
  { icon: ShoppingBag, label: 'Belanja Harian', path: '/daily-shopping', group: 'produk', permission: 'view_inventory', features: ['daily_shopping'] },

  { icon: BarChart3, label: 'Laporan', path: '/reports', group: 'laporan', permission: 'view_reports' },
  { icon: Receipt, label: 'Rekap Pajak', path: '/reports/tax', group: 'laporan', permission: 'view_reports' },
  { icon: DollarSign, label: 'Modal', path: '/capital', group: 'laporan', permission: 'manage_capital' },
  { icon: ScrollText, label: 'Audit Log', path: '/audit-logs', group: 'laporan', permission: 'owner_access' },

  { icon: Users, label: 'Karyawan', path: '/employees', group: 'karyawan', permission: 'view_employees' },
  { icon: CalendarClock, label: 'Manajemen Cuti', path: '/leaves', group: 'karyawan', permission: 'everyone' },
  { icon: KeyRound, label: 'Role & Akses', path: '/staff-roles', group: 'karyawan', permission: 'owner_access' },

  { icon: Building2, label: 'Outlet', path: '/outlets', group: 'usaha', permission: 'owner_access' },
  { icon: Store, label: 'Profil Toko', path: '/store', group: 'usaha', permission: 'owner_access' },
  { icon: LayoutGrid, label: 'Modul Usaha', path: '/modules', group: 'usaha', permission: 'owner_access' },

  { icon: BadgeCheck, label: 'Akses Saya', path: '/my-access', group: 'akun', permission: 'everyone' },

  { icon: UserCog, label: 'User Sistem', path: '/users', group: 'admin', permission: 'admin_only' },
  { icon: Building2, label: 'Manajemen Toko', path: '/stores-management', group: 'admin', permission: 'admin_only' },
  { icon: Shield, label: 'Role & Izin Sistem', path: '/roles', group: 'admin', permission: 'admin_only' },
];

/** Penjelasan izin yang membuka menu (untuk halaman Akses Saya). */
export const MENU_PERMISSION_HINT: Record<string, string> = {
  owner_access: 'Khusus owner',
  admin_only: 'Khusus admin sistem',
  everyone: 'Semua karyawan',
};

/** Menu yang boleh dibuka user saat ini, sesuai role & modul jenis usaha outlet. */
export function useVisibleMenuItems(): MenuEntry[] {
  const { user, hasPermission } = useAuth();
  const { has, itemLabel, type } = useBusiness();

  if (!user) return [];
  const isOwner = user.role === 'owner';
  const isAdmin = user.role === 'admin';

  return ALL_MENU_ITEMS
    .filter((item) => {
      // Modul jenis usaha (mis. Meja hanya untuk F&B)
      if (item.features && !item.features.every((f) => has(f))) return false;
      // Usaha non-dapur dengan Antrian Nomor: antrian pesanan lama tidak perlu tampil
      if (item.path === '/queue' && has('service_queue') && !has('kitchen_queue')) return false;
      // Produk & Stok: usaha non-F&B, atau F&B yang menyalakan modul Produk & Stok
      if (item.path === '/products' && !(has('product_stock') || !has('recipes'))) return false;

      switch (item.permission) {
        case 'admin_only': return isAdmin;
        case 'owner_access': return isOwner || (isAdmin && item.path === '/audit-logs');
        case 'everyone': return true;
      }
      if (isOwner) return true; // owner: semua fitur outlet
      if (item.path === '/employees') return hasPermission('manage_employees') || hasPermission('view_employees');
      if (item.path === '/menu' || item.path === '/products') return hasPermission('view_menu') || hasPermission('manage_menu');
      // Promo mengubah harga jual → butuh izin Kelola Menu & Harga.
      if (item.path === '/promos') return isAdmin || hasPermission('manage_menu');
      if (item.group === 'pelanggan') return isAdmin || hasPermission('manage_orders');
      return hasPermission(item.permission);
    })
    // Label mengikuti jenis usaha: "Produk", "Obat & Layanan", "Antrian Pasien"
    .map((item) => {
      if (item.path === '/products') return { ...item, label: itemLabel === 'Menu' ? 'Produk & Stok' : itemLabel };
      if (item.path === '/service-queue') return { ...item, label: serviceQueueLabel(type) };
      return item;
    });
}

/** Menu yang terlihat, dikelompokkan dan diurutkan sesuai NAV_GROUPS. */
export function useNavGroups() {
  const items = useVisibleMenuItems();
  return NAV_GROUPS
    .map((group) => ({ ...group, items: items.filter((i) => i.group === group.key) }))
    .filter((group) => group.items.length > 0);
}
