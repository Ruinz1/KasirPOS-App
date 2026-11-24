<?php

namespace App\Models;

use App\Traits\BelongsToStore;
use Illuminate\Database\Eloquent\Model;

/**
 * Titik layanan antrian (Pendaftaran, Poli Umum, Apotek, Loket Resep, ...).
 */
class QueueService extends Model
{
    use BelongsToStore;

    protected $fillable = ['store_id', 'name', 'code', 'description', 'color', 'is_active', 'sort_order'];

    protected $casts = [
        'is_active' => 'boolean',
        'sort_order' => 'integer',
    ];

    /** Layanan bawaan saat outlet pertama kali membuka modul antrian. */
    public const DEFAULTS = [
        // Apotek / Klinik: alur pasien dari pendaftaran, periksa, sampai ambil obat.
        'apotek' => [
            ['name' => 'Pendaftaran', 'code' => 'A', 'color' => 'blue', 'description' => 'Daftar pasien & rekam medis'],
            ['name' => 'Poli Umum', 'code' => 'B', 'color' => 'green', 'description' => 'Pemeriksaan dokter'],
            ['name' => 'Resep Dokter', 'code' => 'R', 'color' => 'violet', 'description' => 'Penebusan resep / ambil obat'],
            ['name' => 'Obat Bebas', 'code' => 'N', 'color' => 'orange', 'description' => 'Beli obat tanpa resep'],
        ],
        'default' => [
            ['name' => 'Layanan', 'code' => 'A', 'color' => 'blue', 'description' => null],
        ],
    ];

    public static function ensureDefaultsFor(Store $store): void
    {
        if (static::withoutGlobalScope('store')->where('store_id', $store->id)->exists()) {
            return;
        }
        $defaults = self::DEFAULTS[Store::normalizeType($store->business_type)] ?? self::DEFAULTS['default'];
        foreach ($defaults as $i => $service) {
            static::withoutGlobalScope('store')->create($service + ['store_id' => $store->id, 'sort_order' => $i]);
        }
    }

    public function tickets()
    {
        return $this->hasMany(QueueTicket::class);
    }
}
