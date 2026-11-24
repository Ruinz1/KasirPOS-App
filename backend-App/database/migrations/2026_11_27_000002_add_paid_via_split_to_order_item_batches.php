<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Pesanan tambahan (batch) yang belum dibayar ikut dibagi di "Bayar per Orang".
 * Batch seperti itu ditandai supaya uangnya dihitung dari pembayaran per orang,
 * bukan dari batch (tidak terhitung dua kali di rekap shift).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('order_item_batches', function (Blueprint $table) {
            if (!Schema::hasColumn('order_item_batches', 'paid_via_split')) {
                $table->boolean('paid_via_split')->default(false)->after('payment_status');
            }
        });
    }

    public function down(): void
    {
        Schema::table('order_item_batches', function (Blueprint $table) {
            if (Schema::hasColumn('order_item_batches', 'paid_via_split')) {
                $table->dropColumn('paid_via_split');
            }
        });
    }
};
