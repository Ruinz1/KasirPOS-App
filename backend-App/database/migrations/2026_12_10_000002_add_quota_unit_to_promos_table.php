<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Satuan kuota harian promo:
 *  - portion : kuota = jumlah porsi promo per hari (mis. 100 porsi pertama).
 *  - order   : kuota = jumlah nota per hari (mis. 100 pesanan pertama); semua
 *              porsi menu promo di nota yang kebagian kuota dapat harga promo.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('promos', function (Blueprint $table) {
            $table->string('quota_unit', 10)->default('portion')->after('daily_quota');
        });
    }

    public function down(): void
    {
        Schema::table('promos', function (Blueprint $table) {
            $table->dropColumn('quota_unit');
        });
    }
};
