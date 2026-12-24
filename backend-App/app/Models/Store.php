<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class Store extends Model
{
    use HasFactory;

    /**
     * Jenis usaha yang didukung. Kunci disimpan di stores.business_type.
     *
     * Setiap jenis usaha punya set modul bawaan (features). F&B memakai fitur
     * khusus rumah makan (meja, antrian dapur, resep bahan); jenis lain memakai
     * pencatatan produk & stok (retail, apotek/klinik) atau antrian layanan (apotek/klinik, jasa).
     * Owner bisa menyalakan / mematikan modul per outlet (feature_overrides).
     *
     * Antrian umum diatur lewat kolom stores.queue_enabled (sudah ada),
     * nilai awalnya mengikuti 'queue_default' jenis usaha.
     */
    public const BUSINESS_TYPES = [
        'fnb' => [
            'label' => 'Makanan & Minuman (F&B)',
            'description' => 'Restoran, warung bakso, kafe, kedai kopi',
            'item_label' => 'Menu',
            'queue_default' => true,
            'features' => [
                'dine_in' => true, 'tables' => true, 'kitchen_queue' => true, 'recipes' => true,
                'daily_shopping' => true, 'parking' => true, 'delivery' => true, 'members' => true,
                'service_queue' => false, 'product_stock' => false, 'expiry' => false,
                'inventory' => true,
                // Tab Pembayaran: layar khusus pelunasan & tambah pesanan.
                // Bawaan menyala untuk F&B, jenis usaha lain bisa menyalakan sendiri.
                'payment_tab' => true,
            ],
        ],
        'retail' => [
            'label' => 'Retail / Toko',
            'description' => 'Minimarket, toko kelontong, fashion, elektronik',
            'item_label' => 'Produk',
            'queue_default' => false,
            'features' => [
                'dine_in' => false, 'tables' => false, 'kitchen_queue' => false, 'recipes' => false,
                'daily_shopping' => false, 'parking' => false, 'delivery' => true, 'members' => true,
                'service_queue' => false, 'product_stock' => true, 'expiry' => false,
                'inventory' => true,
                // Tab Pembayaran: layar khusus pelunasan & tambah pesanan.
                // Bawaan menyala untuk F&B, jenis usaha lain bisa menyalakan sendiri.
                'payment_tab' => false,
            ],
        ],
        // Apotek & klinik satu jenis usaha: obat (stok, kedaluwarsa, resep) dan
        // layanan pasien (antrian nomor, tindakan tanpa stok) sama-sama tersedia.
        'apotek' => [
            'label' => 'Apotek / Klinik',
            'description' => 'Apotek, toko obat, klinik, praktik dokter',
            'item_label' => 'Obat & Layanan',
            'queue_default' => false,
            'features' => [
                'dine_in' => false, 'tables' => false, 'kitchen_queue' => false, 'recipes' => false,
                'daily_shopping' => false, 'parking' => false, 'delivery' => true, 'members' => true,
                'service_queue' => true, 'product_stock' => true, 'expiry' => true,
                'inventory' => true,
                // Tab Pembayaran: layar khusus pelunasan & tambah pesanan.
                // Bawaan menyala untuk F&B, jenis usaha lain bisa menyalakan sendiri.
                'payment_tab' => false,
            ],
        ],
        'jasa' => [
            'label' => 'Jasa',
            'description' => 'Salon, barbershop, laundry, bengkel',
            'item_label' => 'Layanan',
            'queue_default' => true,
            'features' => [
                'dine_in' => false, 'tables' => false, 'kitchen_queue' => false, 'recipes' => false,
                'daily_shopping' => false, 'parking' => false, 'delivery' => false, 'members' => true,
                'service_queue' => true, 'product_stock' => false, 'expiry' => false,
                'inventory' => true,
                // Tab Pembayaran: layar khusus pelunasan & tambah pesanan.
                // Bawaan menyala untuk F&B, jenis usaha lain bisa menyalakan sendiri.
                'payment_tab' => false,
            ],
        ],
        'lainnya' => [
            'label' => 'Lainnya',
            'description' => 'Usaha lain — atur modulnya sendiri',
            'item_label' => 'Produk',
            'queue_default' => false,
            'features' => [
                'dine_in' => false, 'tables' => false, 'kitchen_queue' => false, 'recipes' => false,
                'daily_shopping' => false, 'parking' => false, 'delivery' => true, 'members' => true,
                'service_queue' => false, 'product_stock' => true, 'expiry' => false,
                'inventory' => true,
                // Tab Pembayaran: layar khusus pelunasan & tambah pesanan.
                // Bawaan menyala untuk F&B, jenis usaha lain bisa menyalakan sendiri.
                'payment_tab' => false,
            ],
        ],
    ];

    /** Modul yang boleh di-override owner per outlet. */
    public const FEATURE_KEYS = [
        'dine_in', 'tables', 'kitchen_queue', 'recipes', 'daily_shopping',
        'parking', 'delivery', 'members', 'product_stock', 'expiry', 'service_queue',
        'inventory', 'payment_tab',
    ];

    protected $appends = ['features', 'business_type_label', 'item_label'];

    protected $fillable = [
        'name',
        'business_type',
        'feature_overrides',
        'shift_schedule',
        'require_shift',
        'shift_open_start',
        'shift_open_end',
        'owner_whatsapp',
        'shift_alert_threshold',
        'location',
        'owner_id',
        'image',
        'latitude',
        'longitude',
        'delivery_base_fee',
        'delivery_fee_per_km',
        'delivery_max_km',
        'parking_fee_motor',
        'parking_fee_mobil',
        'queue_enabled',
        'parking_checkout_enabled',
        'daily_target',
        'tax_enabled',
        'tax_percentage',
        'tax_name',
        'tax_inclusive',
    ];

    protected $casts = [
        'latitude' => 'float',
        'longitude' => 'float',
        'delivery_base_fee' => 'integer',
        'delivery_fee_per_km' => 'integer',
        'delivery_max_km' => 'integer',
        'parking_fee_motor' => 'integer',
        'parking_fee_mobil' => 'integer',
        'queue_enabled' => 'boolean',
        'parking_checkout_enabled' => 'boolean',
        'shift_schedule' => 'array',
        'require_shift' => 'boolean',
        'daily_target' => 'integer',
        'tax_enabled' => 'boolean',
        'tax_percentage' => 'float',
        'tax_inclusive' => 'boolean',
        'feature_overrides' => 'array',
    ];

    /** Jenis lama 'klinik' kini digabung ke 'apotek' (Apotek / Klinik). */
    public static function normalizeType(?string $type): string
    {
        $type = $type ?: 'fnb';
        return $type === 'klinik' ? 'apotek' : $type;
    }

    public static function businessTypeKeys(): array
    {
        return array_keys(self::BUSINESS_TYPES);
    }

    /** Konfigurasi jenis usaha toko ini (fallback F&B untuk data lama). */
    public function businessConfig(): array
    {
        return self::BUSINESS_TYPES[self::normalizeType($this->business_type)] ?? self::BUSINESS_TYPES['fnb'];
    }

    /**
     * Modul aktif = bawaan jenis usaha + override owner.
     * 'queue' mengikuti kolom queue_enabled.
     *
     * @return array<string, bool>
     */
    public function getFeaturesAttribute(): array
    {
        $features = $this->businessConfig()['features'];
        foreach ((array) ($this->feature_overrides ?? []) as $key => $value) {
            if (in_array($key, self::FEATURE_KEYS, true)) {
                $features[$key] = (bool) $value;
            }
        }
        $features['queue'] = (bool) ($this->queue_enabled ?? true);
        return $features;
    }

    /** Jadwal shift bawaan bila owner belum mengatur (contoh: 11:00 & 16:00). */
    public const DEFAULT_SHIFT_SCHEDULE = [
        ['name' => 'Shift 1', 'start' => '11:00'],
        ['name' => 'Shift 2', 'start' => '16:00'],
    ];

    /** @return array<int, array{name:string,start:string}> diurutkan per jam mulai */
    public function shiftSchedule(): array
    {
        $rows = collect($this->shift_schedule ?: self::DEFAULT_SHIFT_SCHEDULE)
            ->filter(fn ($r) => !empty($r['start']) && preg_match('/^\d{2}:\d{2}$/', $r['start']))
            ->sortBy('start')->values()->all();
        return $rows ?: self::DEFAULT_SHIFT_SCHEDULE;
    }

    /**
     * Shift terjadwal yang berlaku pada jam tertentu, plus jam pergantian berikutnya.
     * @return array{current: array, next: ?array, next_at: ?\Carbon\Carbon}
     */
    public function shiftSlotAt(\Carbon\Carbon $at): array
    {
        $schedule = $this->shiftSchedule();
        $time = $at->format('H:i');
        $currentIdx = null;
        foreach ($schedule as $i => $slot) {
            if ($slot['start'] <= $time) {
                $currentIdx = $i;
            }
        }
        // Sebelum shift pertama dimulai: dianggap shift pertama (buka lebih awal)
        $currentIdx ??= 0;
        $next = $schedule[$currentIdx + 1] ?? null;
        $nextAt = $next ? $at->copy()->setTimeFromTimeString($next['start']) : null;
        if ($next && $nextAt->lte($at)) {
            $nextAt = null;
        }
        return ['current' => $schedule[$currentIdx], 'next' => $next, 'next_at' => $nextAt];
    }

    /**
     * Shift yang dibuka berikutnya hari ini, BERURUTAN: shift pertama hari itu
     * selalu shift pertama di jadwal (walau baru dibuka jam 4 sore), lalu
     * shift ke-2, dst.
     * @return array{name:string,start:?string,index:int}
     */
    public function nextShiftSlotToday(): array
    {
        $schedule = $this->shiftSchedule();
        $openedToday = CashierShift::withoutGlobalScopes()
            ->where('store_id', $this->id)
            ->whereDate('opened_at', now()->toDateString())
            ->count();
        if (isset($schedule[$openedToday])) {
            return $schedule[$openedToday] + ['index' => $openedToday];
        }
        return ['name' => 'Shift ' . ($openedToday + 1), 'start' => null, 'index' => $openedToday];
    }

    /** Jam kasir boleh membuka shift PERTAMA hari ini (default 08:00–11:30). */
    public function shiftOpenWindow(): array
    {
        $ok = fn ($v) => is_string($v) && preg_match('/^\d{2}:\d{2}$/', $v);
        return [
            'start' => $ok($this->shift_open_start) ? $this->shift_open_start : '08:00',
            'end' => $ok($this->shift_open_end) ? $this->shift_open_end : '11:30',
        ];
    }

    /**
     * Boleh user ini membuka shift sekarang? Owner/admin bebas kapan pun.
     * Kasir: shift pertama hari ini hanya di jam buka; shift berikutnya
     * (serah terima) boleh kapan pun.
     * @return array{allowed:bool,message:?string}
     */
    public function canOpenShift(User $user, ?\Carbon\Carbon $at = null): array
    {
        $at ??= now();
        if ($user->isAdmin() || $user->isOwner() || $this->nextShiftSlotToday()['index'] > 0) {
            return ['allowed' => true, 'message' => null];
        }
        $w = $this->shiftOpenWindow();
        $time = $at->format('H:i');
        if (($time >= $w['start'] && $time <= $w['end']) || $this->hasShiftOpenGrant($user, $at)) {
            return ['allowed' => true, 'message' => null];
        }
        return [
            'allowed' => false,
            'message' => "Shift pertama hari ini hanya bisa dibuka kasir jam {$w['start']}–{$w['end']}. "
                . ($time < $w['start'] ? 'Tunggu sampai jam ' . $w['start'] . ', atau minta owner membukakan shift.' : 'Sudah lewat jam buka — minta owner membukakan shift.'),
        ];
    }

    /** Owner sudah mengizinkan kasir ini buka shift di luar jam buka (30 menit)? */
    public function hasShiftOpenGrant(User $user, ?\Carbon\Carbon $at = null): bool
    {
        $at ??= now();
        return AppNotification::where('user_id', $user->id)
            ->where('store_id', $this->id)
            ->where('type', 'shift_open_granted')
            ->where('created_at', '>=', $at->copy()->subMinutes(30))
            ->get(['data'])
            ->contains(fn ($n) => isset($n->data['until']) && \Carbon\Carbon::parse($n->data['until'])->gte($at));
    }

    public function hasFeature(string $feature): bool
    {
        return (bool) ($this->features[$feature] ?? false);
    }

    public function getBusinessTypeLabelAttribute(): string
    {
        return $this->businessConfig()['label'];
    }

    public function getItemLabelAttribute(): string
    {
        return $this->businessConfig()['item_label'];
    }

    /**
     * Daftar jenis usaha untuk ditampilkan di frontend (pemilih jenis usaha).
     */
    public static function businessTypeOptions(): array
    {
        $options = [];
        foreach (self::BUSINESS_TYPES as $key => $config) {
            $options[] = [
                'key' => $key,
                'label' => $config['label'],
                'description' => $config['description'],
                'item_label' => $config['item_label'],
                'features' => $config['features'] + ['queue' => $config['queue_default']],
            ];
        }
        return $options;
    }

    /**
     * Tarif pajak efektif toko (persen). 0 bila pajak dimatikan.
     */
    public function effectiveTaxPercentage(): float
    {
        if (!$this->tax_enabled) {
            return 0.0;
        }
        return max(0.0, (float)($this->tax_percentage ?? 0));
    }

    /**
     * Hitung nilai pajak dari nilai sebelum pajak (subtotal).
     * Dibulatkan ke rupiah terdekat agar nota tidak menampilkan pecahan sen.
     *
     * Hanya dipakai pada mode exclusive (harga menu belum termasuk pajak).
     * Untuk mode inclusive gunakan extractTax().
     */
    public function calculateTax(float $subtotal): float
    {
        $percentage = $this->effectiveTaxPercentage();
        if ($percentage <= 0 || $subtotal <= 0) {
            return 0.0;
        }
        return round($subtotal * $percentage / 100);
    }

    /**
     * Mode pajak: harga menu sudah termasuk pajak atau belum.
     */
    public function isTaxInclusive(): bool
    {
        return (bool) $this->tax_inclusive;
    }

    /**
     * Keluarkan nilai pajak yang SUDAH terkandung di dalam sebuah harga.
     *
     * Mis. harga Rp 110.000 dengan PPN 10% -> pajaknya Rp 10.000 dan
     * dasar pengenaan pajaknya Rp 100.000. Rumus: harga x p / (100 + p).
     */
    public function extractTax(float $grossAmount): float
    {
        $percentage = $this->effectiveTaxPercentage();
        if ($percentage <= 0 || $grossAmount <= 0) {
            return 0.0;
        }
        return round($grossAmount * $percentage / (100 + $percentage));
    }

    /**
     * Label pajak untuk ditampilkan di nota, mis. "PPN 11%".
     */
    public function taxLabel(): string
    {
        $name = $this->tax_name ?: 'Pajak';
        $percentage = $this->effectiveTaxPercentage();
        return $percentage > 0
            ? $name . ' ' . rtrim(rtrim(number_format($percentage, 2, '.', ''), '0'), '.') . '%'
            : $name;
    }

    /**
     * Hitung jarak Haversine (km) dari koordinat toko ke koordinat pelanggan.
     */
    public function calculateDistance(float $customerLat, float $customerLng): float
    {
        if (!$this->latitude || !$this->longitude) {
            return 0;
        }
        $earthRadius = 6371; // km
        $latDiff = deg2rad($customerLat - $this->latitude);
        $lngDiff = deg2rad($customerLng - $this->longitude);
        $a = sin($latDiff / 2) ** 2 +
             cos(deg2rad($this->latitude)) * cos(deg2rad($customerLat)) * sin($lngDiff / 2) ** 2;
        $c = 2 * asin(sqrt($a));
        return round($earthRadius * $c, 2);
    }

    /**
     * Hitung ongkir berdasarkan jarak (km).
     */
    public function calculateDeliveryFee(float $distanceKm): int
    {
        $base = (int)($this->delivery_base_fee ?? 0);
        $perKm = (int)($this->delivery_fee_per_km ?? 2000);
        return $base + (int)ceil($distanceKm) * $perKm;
    }

    /**
     * Get the owner of the store.
     */
    public function owner()
    {
        return $this->belongsTo(User::class, 'owner_id');
    }

    public function isFnb(): bool
    {
        return ($this->business_type ?: 'fnb') === 'fnb';
    }

    /**
     * Outlet lain milik owner yang sama (termasuk outlet ini).
     */
    public function siblingOutlets()
    {
        return $this->hasMany(Store::class, 'owner_id', 'owner_id');
    }

    /**
     * Get the users/employees belonging to the store.
     */
    public function users()
    {
        return $this->hasMany(User::class);
    }

    /**
     * Get orders for the store.
     */
    public function orders()
    {
        return $this->hasMany(Order::class);
    }
    
    /**
     * Get inventory items for the store.
     */
    public function inventoryItems()
    {
        return $this->hasMany(InventoryItem::class);
    }

    /**
     * Kategori dapur milik toko ini (Bakso, Nasi Goreng, dst).
     */
    public function kitchenCategories()
    {
        return $this->hasMany(KitchenCategory::class);
    }

    /**
     * Get parking tickets for the store.
     */
    public function parkingTickets()
    {
        return $this->hasMany(ParkingTicket::class);
    }

    /**
     * Ambil tarif parkir flat berdasarkan jenis kendaraan.
     */
    public function parkingFeeFor(string $vehicleType): int
    {
        return $vehicleType === 'mobil'
            ? (int)($this->parking_fee_mobil ?? 3000)
            : (int)($this->parking_fee_motor ?? 2000);
    }
}
