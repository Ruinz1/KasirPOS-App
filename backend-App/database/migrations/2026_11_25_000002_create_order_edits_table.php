<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Riwayat edit bon / nota. Setiap kali isi pesanan (item, jumlah, harga,
 * catatan) atau detailnya (tipe pesanan, meja, metode bayar) diubah setelah
 * pesanan dibuat, satu baris dicatat beserta rincian sebelum -> sesudah.
 *
 * orders.edit_count & orders.last_edited_at dipakai sebagai penanda cepat
 * "bon sudah diedit" di laporan.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('order_edits', function (Blueprint $table) {
            $table->id();
            $table->foreignId('order_id')->constrained('orders')->cascadeOnDelete();
            $table->foreignId('store_id')->nullable()->constrained('stores')->cascadeOnDelete();
            $table->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('user_name')->nullable();
            // kasir_bayar (dialog Bayar/Lunasi), kasir (mode edit di kasir),
            // antrian (papan antrian), detail (meja/tipe/metode bayar)
            $table->string('source', 30)->nullable();
            $table->string('reason')->nullable();
            $table->json('changes');
            $table->decimal('total_before', 15, 2)->default(0);
            $table->decimal('total_after', 15, 2)->default(0);
            $table->string('payment_status_before', 20)->nullable();
            $table->timestamps();
            $table->index(['store_id', 'created_at']);
        });

        Schema::table('orders', function (Blueprint $table) {
            if (!Schema::hasColumn('orders', 'edit_count')) {
                $table->unsignedSmallInteger('edit_count')->default(0)->after('status');
                $table->timestamp('last_edited_at')->nullable()->after('edit_count');
            }
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            if (Schema::hasColumn('orders', 'edit_count')) {
                $table->dropColumn(['edit_count', 'last_edited_at']);
            }
        });
        Schema::dropIfExists('order_edits');
    }
};
