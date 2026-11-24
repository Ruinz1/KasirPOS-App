<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Multi jenis usaha & multi outlet (cabang).
 *
 * - stores.business_type   : jenis usaha outlet (fnb, retail, jasa, lainnya).
 *                            Semua toko yang sudah ada (mis. Bakso Bento) otomatis 'fnb'.
 * - users.view_all_stores  : owner sedang melihat gabungan SEMUA outletnya
 *                            (users.store_id tetap menyimpan outlet aktif terakhir).
 * - inventory_items.owner_id  : pemilik usaha (pengelompok semua outlet milik owner).
 * - inventory_items.is_shared : true = stok bersama, terlihat & dipakai semua outlet owner.
 *                               false = stok khusus outlet tempat item dibuat.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('stores', function (Blueprint $table) {
            if (!Schema::hasColumn('stores', 'business_type')) {
                $table->string('business_type', 30)->default('fnb')->after('name');
            }
        });

        // Data lama (Bakso Bento dst) dipastikan tercatat sebagai F&B.
        DB::table('stores')->whereNull('business_type')->orWhere('business_type', '')->update(['business_type' => 'fnb']);

        Schema::table('users', function (Blueprint $table) {
            if (!Schema::hasColumn('users', 'view_all_stores')) {
                $table->boolean('view_all_stores')->default(false)->after('store_id');
            }
        });

        Schema::table('inventory_items', function (Blueprint $table) {
            if (!Schema::hasColumn('inventory_items', 'owner_id')) {
                $table->foreignId('owner_id')->nullable()->after('store_id')
                    ->constrained('users')->nullOnDelete();
            }
            if (!Schema::hasColumn('inventory_items', 'is_shared')) {
                $table->boolean('is_shared')->default(false)->after('owner_id');
            }
        });

        // Isi owner_id inventori lama dari pemilik tokonya.
        $stores = DB::table('stores')->select('id', 'owner_id')->get();
        foreach ($stores as $store) {
            DB::table('inventory_items')
                ->where('store_id', $store->id)
                ->whereNull('owner_id')
                ->update(['owner_id' => $store->owner_id]);
        }
    }

    public function down(): void
    {
        Schema::table('inventory_items', function (Blueprint $table) {
            if (Schema::hasColumn('inventory_items', 'owner_id')) {
                $table->dropForeign(['owner_id']);
                $table->dropColumn('owner_id');
            }
            if (Schema::hasColumn('inventory_items', 'is_shared')) {
                $table->dropColumn('is_shared');
            }
        });

        Schema::table('users', function (Blueprint $table) {
            if (Schema::hasColumn('users', 'view_all_stores')) {
                $table->dropColumn('view_all_stores');
            }
        });

        Schema::table('stores', function (Blueprint $table) {
            if (Schema::hasColumn('stores', 'business_type')) {
                $table->dropColumn('business_type');
            }
        });
    }
};
