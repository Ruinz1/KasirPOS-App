<?php

namespace App\Support;

/**
 * Daftar izin (permission) yang bisa diberikan ke sebuah role.
 *
 * Satu sumber kebenaran untuk:
 *  - Role usaha buatan owner (tabel store_roles)
 *  - Role bawaan sistem yang diatur admin (tabel role_permissions)
 *  - Pengecekan izin di backend (User::hasPermission) & menu di frontend.
 */
class PermissionCatalog
{
    public const PERMISSIONS = [
        ['key' => 'view_dashboard',      'label' => 'Lihat Dashboard',                         'group' => 'Dashboard'],
        ['key' => 'manage_orders',       'label' => 'Akses Kasir / POS, Antrian & Riwayat',    'group' => 'Transaksi'],
        ['key' => 'delete_transactions', 'label' => 'Hapus / Batalkan Transaksi',              'group' => 'Transaksi'],
        ['key' => 'view_menu',           'label' => 'Lihat Menu / Produk',                     'group' => 'Produk & Stok'],
        ['key' => 'manage_menu',         'label' => 'Kelola Menu / Produk & Harga',            'group' => 'Produk & Stok'],
        ['key' => 'view_inventory',      'label' => 'Lihat Inventori & Stok',                  'group' => 'Produk & Stok'],
        ['key' => 'manage_inventory',    'label' => 'Kelola Inventori & Stok Masuk/Keluar',    'group' => 'Produk & Stok'],
        ['key' => 'view_reports',        'label' => 'Lihat Laporan Penjualan',                 'group' => 'Laporan'],
        ['key' => 'view_employees',      'label' => 'Lihat Daftar Karyawan',                   'group' => 'Karyawan'],
        ['key' => 'manage_employees',    'label' => 'Kelola Karyawan & Gaji',                  'group' => 'Karyawan'],
        ['key' => 'manage_capital',      'label' => 'Kelola Modal & Analisis Keuangan',        'group' => 'Keuangan'],
        ['key' => 'manage_store',        'label' => 'Ubah Pengaturan Toko (pajak, ongkir, dll)', 'group' => 'Toko'],
    ];

    /**
     * Role bawaan yang otomatis dibuat untuk owner baru agar langsung jelas
     * pembagian tugasnya. Owner bebas mengubah / menghapus / menambah.
     */
    public const DEFAULT_ROLES = [
        [
            'name' => 'Kasir',
            'description' => 'Melayani transaksi di kasir',
            'permissions' => ['view_dashboard', 'manage_orders', 'view_menu', 'view_inventory'],
        ],
        [
            'name' => 'Supervisor',
            'description' => 'Kasir senior: bisa lihat laporan & daftar karyawan',
            'permissions' => ['view_dashboard', 'manage_orders', 'view_menu', 'view_inventory', 'view_reports', 'view_employees'],
        ],
        [
            'name' => 'Staf Gudang',
            'description' => 'Mengelola stok barang & inventori',
            'permissions' => ['view_dashboard', 'view_menu', 'view_inventory', 'manage_inventory'],
        ],
        [
            'name' => 'Manager',
            'description' => 'Mengelola operasional outlet',
            'permissions' => [
                'view_dashboard', 'manage_orders', 'delete_transactions', 'view_menu', 'manage_menu',
                'view_inventory', 'manage_inventory', 'view_reports', 'view_employees', 'manage_employees',
            ],
        ],
    ];

    /** @return string[] */
    public static function keys(): array
    {
        return array_column(self::PERMISSIONS, 'key');
    }

    /**
     * Buang izin yang tidak dikenal.
     *
     * @param  array<int, mixed>  $permissions
     * @return string[]
     */
    public static function sanitize(array $permissions): array
    {
        $valid = self::keys();
        return array_values(array_unique(array_filter(
            $permissions,
            fn ($p) => is_string($p) && in_array($p, $valid, true)
        )));
    }
}
