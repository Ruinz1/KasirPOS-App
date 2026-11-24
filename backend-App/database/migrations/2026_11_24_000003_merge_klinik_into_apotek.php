<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Apotek & klinik digabung menjadi satu jenis usaha "Apotek / Klinik"
 * (kunci 'apotek'). Outlet lama berjenis 'klinik' dipindahkan.
 * Modul yang sebelumnya diatur owner (feature_overrides) tetap dipertahankan.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('stores')->where('business_type', 'klinik')->update(['business_type' => 'apotek']);
    }

    public function down(): void
    {
        // Tidak bisa dibedakan lagi mana yang dulunya klinik; dibiarkan 'apotek'.
    }
};
