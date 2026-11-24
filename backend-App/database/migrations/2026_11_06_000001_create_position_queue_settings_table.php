<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Visibilitas antrian per jabatan karyawan (positions bebas-teks di users.positions).
     *
     * Dua mode independen, bisa aktif berbarengan:
     *  - kitchen_category_ids terisi -> jabatan ini di papan antrian hanya melihat ITEM
     *    dari kategori dapur yang ditandai (lintas semua pesanan). Mis. "Koki Bakso"
     *    ditandai ke kategori "Bakso".
     *  - restrict_to_own_orders=true -> jabatan ini hanya melihat PESANAN yang dia
     *    sendiri input sebagai kasir (order.user_id = dirinya). Dipakai untuk mis.
     *    "Pramusaji" yang cuma perlu lihat pesanan yang dia layani.
     *
     * Default (tidak ada baris untuk suatu jabatan) = lihat semua, perilaku lama.
     * Owner & admin selalu melihat semua, tidak terpengaruh tabel ini.
     */
    public function up(): void
    {
        Schema::create('position_queue_settings', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained()->cascadeOnDelete();
            $table->string('position_name');
            $table->boolean('restrict_to_own_orders')->default(false);
            $table->timestamps();

            $table->unique(['store_id', 'position_name']);
        });

        // Nama tabel & kolom dipendekkan supaya nama constraint FK (digabung
        // otomatis oleh Laravel) tidak melebihi batas 64 karakter identifier MySQL.
        Schema::create('position_setting_categories', function (Blueprint $table) {
            $table->id();
            $table->foreignId('setting_id')
                ->constrained('position_queue_settings')
                ->cascadeOnDelete();
            $table->foreignId('kitchen_category_id')
                ->constrained('kitchen_categories')
                ->cascadeOnDelete();
            $table->timestamps();

            $table->unique(['setting_id', 'kitchen_category_id'], 'pos_setting_cat_unique');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('position_setting_categories');
        Schema::dropIfExists('position_queue_settings');
    }
};
