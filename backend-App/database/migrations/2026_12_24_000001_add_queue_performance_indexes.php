<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Index untuk query papan antrian & laporan harian.
 *
 * Sebelum ini tabel orders TIDAK punya index yang cocok untuk pola query yang
 * paling sering dipakai (store_id + status + tanggal). EXPLAIN menunjukkan
 * "type=ALL, key=NULL" alias FULL TABLE SCAN pada setiap polling papan antrian.
 * Dengan 3 papan antrian + halaman kasir yang polling terus-menerus, inilah
 * penyebab utama load average tinggi di VPS 1 core saat jam ramai.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            // Dipakai QueueController::index/statistics/version dan laporan harian:
            // WHERE store_id = ? AND status = ? AND created_at BETWEEN ...
            $table->index(['store_id', 'status', 'created_at'], 'orders_store_status_created_idx');

            // Statistik "selesai hari ini" memfilter queue_status + queue_completed_at
            $table->index(['store_id', 'queue_status', 'queue_completed_at'], 'orders_store_qstatus_qdone_idx');
        });

        Schema::table('order_item_batches', function (Blueprint $table) {
            // Agregat batch pada papan antrian & statistik
            $table->index(['queue_status', 'queue_completed_at'], 'oib_qstatus_qdone_idx');
            $table->index('drink_queue_status', 'oib_drink_qstatus_idx');
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            $table->dropIndex('orders_store_status_created_idx');
            $table->dropIndex('orders_store_qstatus_qdone_idx');
        });

        Schema::table('order_item_batches', function (Blueprint $table) {
            $table->dropIndex('oib_qstatus_qdone_idx');
            $table->dropIndex('oib_drink_qstatus_idx');
        });
    }
};
