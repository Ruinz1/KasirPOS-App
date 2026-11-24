<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Sumber bon: dibuat langsung di sistem, offline, atau diinput manual.
 *
 * - entry_source    : system (normal) | offline (dibuat saat internet putus,
 *                     dikirim otomatis saat online) | manual (dicatat di kertas
 *                     saat sistem down, diinput belakangan).
 * - entered_at      : kapan bon benar-benar masuk ke sistem. created_at tetap
 *                     memakai jam transaksi asli supaya laporan per hari benar.
 * - manual_reference: nomor bon kertas (untuk dicocokkan).
 * - manual_reason   : alasan input manual (sistem down, listrik padam, ...).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            if (!Schema::hasColumn('orders', 'entry_source')) {
                $table->string('entry_source', 20)->default('system')->after('status');
                $table->timestamp('entered_at')->nullable()->after('entry_source');
                $table->string('manual_reference', 50)->nullable()->after('entered_at');
                $table->string('manual_reason')->nullable()->after('manual_reference');
                $table->index(['store_id', 'entry_source']);
            }
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            if (Schema::hasColumn('orders', 'entry_source')) {
                $table->dropIndex(['store_id', 'entry_source']);
                $table->dropColumn(['entry_source', 'entered_at', 'manual_reference', 'manual_reason']);
            }
        });
    }
};
