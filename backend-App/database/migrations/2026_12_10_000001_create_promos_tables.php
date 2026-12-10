<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Promo menu, diatur owner per outlet.
 *
 * Dua jenis promo:
 *  - special_price : harga khusus per menu (mis. 20rb → 15rb), bisa dibatasi
 *                    kuota porsi per hari per outlet (mis. 100 porsi pertama).
 *  - buy_get       : beli X gratis Y (mis. beli 2 gratis 1). Porsi termurah yang
 *                    digratiskan, kecuali kasir menunjuk porsi lain di keranjang.
 *
 * Cara pakai di kasir:
 *  - auto   : langsung berlaku untuk setiap pesanan yang memenuhi syarat.
 *  - manual : kasir memilih promo setelah mengecek syaratnya (mis. postingan IG
 *             pelanggan). Siapa yang memverifikasi dicatat di order_promos.
 *
 * Harga promo dikunci di order_items.price (baris dipecah bila hanya sebagian
 * porsi yang kena promo), sehingga semua laporan yang menjumlah price × qty
 * tetap benar tanpa perubahan.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('promos', function (Blueprint $table) {
            $table->id();
            // Pemilik usaha — promo bisa berlaku di beberapa outlet miliknya.
            $table->foreignId('owner_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('name');
            $table->text('description')->nullable();
            $table->string('type', 20); // special_price | buy_get
            $table->string('apply_mode', 10)->default('auto'); // auto | manual
            // Syarat yang dicek kasir sebelum memakai promo manual.
            $table->string('verification_note', 255)->nullable();
            $table->date('start_date');
            $table->date('end_date');
            // Kuota porsi promo per hari per outlet. null = tanpa batas.
            $table->unsignedInteger('daily_quota')->nullable();
            // Beli X gratis Y.
            $table->unsignedSmallInteger('buy_qty')->nullable();
            $table->unsignedSmallInteger('free_qty')->nullable();
            // Berapa kali promo boleh dipakai dalam satu transaksi. null = tanpa batas.
            $table->unsignedSmallInteger('max_per_order')->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps();

            $table->index(['is_active', 'start_date', 'end_date']);
        });

        Schema::create('promo_store', function (Blueprint $table) {
            $table->foreignId('promo_id')->constrained()->cascadeOnDelete();
            $table->foreignId('store_id')->constrained()->cascadeOnDelete();
            $table->primary(['promo_id', 'store_id']);
        });

        // Menu yang ikut promo. Menu tersimpan per outlet, jadi promo multi-outlet
        // menyimpan id menu dari tiap outlet (dicocokkan per nama di halaman Promo).
        Schema::create('promo_menu_items', function (Blueprint $table) {
            $table->foreignId('promo_id')->constrained()->cascadeOnDelete();
            $table->foreignId('menu_item_id')->constrained()->cascadeOnDelete();
            // Harga promo (khusus special_price).
            $table->decimal('promo_price', 12, 2)->nullable();
            $table->primary(['promo_id', 'menu_item_id']);
        });

        // Promo yang dipakai sebuah pesanan (jejak audit + laporan).
        Schema::create('order_promos', function (Blueprint $table) {
            $table->id();
            $table->foreignId('order_id')->constrained()->cascadeOnDelete();
            $table->foreignId('promo_id')->nullable()->constrained()->nullOnDelete();
            $table->string('promo_name');
            $table->unsignedInteger('units')->default(0);
            $table->decimal('discount_amount', 12, 2)->default(0);
            // Promo manual: kasir yang mengecek syarat & catatan bukti (mis. akun IG).
            $table->foreignId('verified_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('reference', 100)->nullable();
            $table->timestamps();
        });

        Schema::table('order_items', function (Blueprint $table) {
            $table->foreignId('promo_id')->nullable()->after('price')->constrained()->nullOnDelete();
            $table->string('promo_name')->nullable()->after('promo_id');
            // Harga normal per porsi sebelum promo (untuk coretan di nota & hitung hemat).
            $table->decimal('original_price', 10, 2)->nullable()->after('promo_name');
        });

        Schema::table('orders', function (Blueprint $table) {
            $table->decimal('promo_discount', 12, 2)->default(0)->after('subtotal');
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            $table->dropColumn('promo_discount');
        });

        Schema::table('order_items', function (Blueprint $table) {
            $table->dropConstrainedForeignId('promo_id');
            $table->dropColumn(['promo_name', 'original_price']);
        });

        Schema::dropIfExists('order_promos');
        Schema::dropIfExists('promo_menu_items');
        Schema::dropIfExists('promo_store');
        Schema::dropIfExists('promos');
    }
};
