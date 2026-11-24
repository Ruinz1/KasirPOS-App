<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Urutan & gambar menu di kasir.
 *
 * - menu_categories : kategori menu per outlet (Makanan, Minuman, Snack, ...)
 *                     dengan urutan tampil & gambar. Nama kategori tetap disimpan
 *                     sebagai teks di menu_items.category (tidak mengubah data lama);
 *                     tabel ini menambahkan urutan & gambarnya.
 * - menu_items.sort_order : urutan menu di dalam kategorinya.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('menu_categories', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('name', 100);
            $table->unsignedInteger('sort_order')->default(0);
            $table->string('image')->nullable();
            $table->timestamps();
            $table->unique(['store_id', 'name']);
        });

        Schema::table('menu_items', function (Blueprint $table) {
            if (!Schema::hasColumn('menu_items', 'sort_order')) {
                $table->unsignedInteger('sort_order')->default(0)->after('category');
                $table->index(['store_id', 'category', 'sort_order']);
            }
        });

        // Data lama: kategori yang sudah ada dibuat berurutan sesuai abjad,
        // menu di tiap kategori diurutkan sesuai nama.
        $rows = DB::table('menu_items')->whereNotNull('store_id')
            ->select('store_id', 'category')->distinct()->orderBy('store_id')->orderBy('category')->get();
        $positions = [];
        foreach ($rows as $row) {
            if ($row->category === null || $row->category === '') {
                continue;
            }
            $pos = $positions[$row->store_id] = ($positions[$row->store_id] ?? -1) + 1;
            DB::table('menu_categories')->insert([
                'store_id' => $row->store_id,
                'name' => $row->category,
                'sort_order' => $pos,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $items = DB::table('menu_items')->orderBy('store_id')->orderBy('category')->orderBy('name')
            ->get(['id', 'store_id', 'category']);
        $counter = [];
        foreach ($items as $item) {
            $key = $item->store_id . '|' . $item->category;
            $counter[$key] = ($counter[$key] ?? -1) + 1;
            DB::table('menu_items')->where('id', $item->id)->update(['sort_order' => $counter[$key]]);
        }
    }

    public function down(): void
    {
        Schema::table('menu_items', function (Blueprint $table) {
            if (Schema::hasColumn('menu_items', 'sort_order')) {
                $table->dropIndex(['store_id', 'category', 'sort_order']);
                $table->dropColumn('sort_order');
            }
        });
        Schema::dropIfExists('menu_categories');
    }
};
