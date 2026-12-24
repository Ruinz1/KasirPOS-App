<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Penanda "kategori ini dikerjakan dapur" per kategori dapur.
 *
 * Sebelumnya aturan mana yang tampil di papan dapur bersifat tetap: semua item
 * yang punya kategori dapur ikut tampil. Sekarang owner bisa menentukan sendiri
 * kategori mana yang benar-benar dikerjakan dapur (mis. Bakso & Mie Goreng ya,
 * tapi kategori "Tambahan"/"Snack" tidak) lewat halaman Menu > Kategori Dapur.
 *
 * Default true supaya perilaku kategori yang sudah ada tidak berubah saat
 * migrasi dijalankan — owner tinggal mematikan yang tidak perlu.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('kitchen_categories', function (Blueprint $table) {
            $table->boolean('show_in_kitchen')->default(true)->after('color');
        });
    }

    public function down(): void
    {
        Schema::table('kitchen_categories', function (Blueprint $table) {
            $table->dropColumn('show_in_kitchen');
        });
    }
};
