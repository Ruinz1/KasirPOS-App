<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Tautan nomor antrian layanan -> tagihan di kasir, supaya kasir klinik/apotek
 * tahu pasien mana yang sudah / belum membayar.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('queue_tickets', function (Blueprint $table) {
            if (!Schema::hasColumn('queue_tickets', 'order_id')) {
                $table->foreignId('order_id')->nullable()->after('transferred_from_id')
                    ->constrained('orders')->nullOnDelete();
            }
        });
    }

    public function down(): void
    {
        Schema::table('queue_tickets', function (Blueprint $table) {
            if (Schema::hasColumn('queue_tickets', 'order_id')) {
                $table->dropForeign(['order_id']);
                $table->dropColumn('order_id');
            }
        });
    }
};
