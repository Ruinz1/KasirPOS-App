<?php

use App\Support\PermissionCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Role usaha milik owner, modul per jenis usaha, dan pencatatan stok produk.
 *
 * - store_roles               : role buatan owner (Kasir, Supervisor, Gudang, ...)
 *                               berlaku untuk semua outlet milik owner tsb.
 * - users.store_role_id       : role usaha karyawan. Null = pakai izin bawaan
 *                               sistem (role_permissions 'karyawan') seperti sebelumnya.
 * - stores.feature_overrides  : modul yang dinyalakan/dimatikan owner per outlet.
 * - menu_items.*              : data produk retail/apotek (SKU, barcode, harga modal,
 *                               satuan, min. stok, kedaluwarsa, lacak stok).
 * - product_stock_movements   : kartu stok (masuk, keluar, opname, penjualan).
 */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('store_roles')) {
            Schema::create('store_roles', function (Blueprint $table) {
                $table->id();
                $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
                $table->string('name', 60);
                $table->string('description')->nullable();
                $table->json('permissions')->nullable();
                $table->timestamps();
                $table->unique(['owner_id', 'name']);
            });
        }

        Schema::table('users', function (Blueprint $table) {
            if (!Schema::hasColumn('users', 'store_role_id')) {
                $table->foreignId('store_role_id')->nullable()->after('role')
                    ->constrained('store_roles')->nullOnDelete();
            }
        });

        Schema::table('stores', function (Blueprint $table) {
            if (!Schema::hasColumn('stores', 'feature_overrides')) {
                $table->json('feature_overrides')->nullable()->after('business_type');
            }
        });

        Schema::table('menu_items', function (Blueprint $table) {
            if (!Schema::hasColumn('menu_items', 'sku')) {
                $table->string('sku', 64)->nullable()->after('name');
            }
            if (!Schema::hasColumn('menu_items', 'barcode')) {
                $table->string('barcode', 64)->nullable()->after('sku');
                $table->index(['store_id', 'barcode']);
            }
            if (!Schema::hasColumn('menu_items', 'unit')) {
                $table->string('unit', 30)->nullable()->after('category');
            }
            if (!Schema::hasColumn('menu_items', 'cost_price')) {
                $table->decimal('cost_price', 15, 2)->nullable()->after('price');
            }
            if (!Schema::hasColumn('menu_items', 'min_stock')) {
                $table->decimal('min_stock', 12, 2)->nullable()->after('stock');
            }
            if (!Schema::hasColumn('menu_items', 'track_stock')) {
                // false = layanan/jasa: tidak punya stok, selalu bisa dijual
                $table->boolean('track_stock')->default(true)->after('min_stock');
            }
            if (!Schema::hasColumn('menu_items', 'expired_at')) {
                $table->date('expired_at')->nullable()->after('track_stock');
            }
        });

        if (!Schema::hasTable('product_stock_movements')) {
            Schema::create('product_stock_movements', function (Blueprint $table) {
                $table->id();
                $table->foreignId('store_id')->nullable()->constrained('stores')->cascadeOnDelete();
                $table->foreignId('menu_item_id')->constrained('menu_items')->cascadeOnDelete();
                $table->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete();
                // in = stok masuk, out = stok keluar (rusak/hilang), adjust = opname,
                // sale = terjual di kasir, return = pesanan batal/dikembalikan, edit = ubah manual
                $table->string('type', 20);
                $table->decimal('quantity', 12, 2);
                $table->decimal('stock_before', 12, 2)->default(0);
                $table->decimal('stock_after', 12, 2)->default(0);
                $table->decimal('cost_price', 15, 2)->nullable();
                $table->string('note')->nullable();
                $table->timestamps();
                $table->index(['menu_item_id', 'created_at']);
                $table->index(['store_id', 'created_at']);
            });
        }

        // Buat role bawaan untuk setiap owner yang sudah ada.
        $ownerIds = DB::table('users')->where('role', 'owner')->pluck('id');
        foreach ($ownerIds as $ownerId) {
            if (DB::table('store_roles')->where('owner_id', $ownerId)->exists()) {
                continue;
            }
            foreach (PermissionCatalog::DEFAULT_ROLES as $role) {
                DB::table('store_roles')->insert([
                    'owner_id' => $ownerId,
                    'name' => $role['name'],
                    'description' => $role['description'],
                    'permissions' => json_encode($role['permissions']),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('product_stock_movements');

        Schema::table('menu_items', function (Blueprint $table) {
            if (Schema::hasColumn('menu_items', 'barcode')) {
                $table->dropIndex(['store_id', 'barcode']);
            }
            foreach (['sku', 'barcode', 'unit', 'cost_price', 'min_stock', 'track_stock', 'expired_at'] as $col) {
                if (Schema::hasColumn('menu_items', $col)) {
                    $table->dropColumn($col);
                }
            }
        });

        Schema::table('stores', function (Blueprint $table) {
            if (Schema::hasColumn('stores', 'feature_overrides')) {
                $table->dropColumn('feature_overrides');
            }
        });

        Schema::table('users', function (Blueprint $table) {
            if (Schema::hasColumn('users', 'store_role_id')) {
                $table->dropForeign(['store_role_id']);
                $table->dropColumn('store_role_id');
            }
        });

        Schema::dropIfExists('store_roles');
    }
};
