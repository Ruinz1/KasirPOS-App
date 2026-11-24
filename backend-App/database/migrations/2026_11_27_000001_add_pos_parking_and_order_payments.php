<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 1. Parkir langsung dari kasir
 *    - orders.parking_fee        : total biaya parkir yang ikut ditagih di bon (tidak kena pajak).
 *    - parking_tickets.order_id  : karcis milik bon/meja mana (1 meja bisa beberapa kendaraan).
 *    - parking_tickets.table_id  : nomor meja, supaya petugas parkir tahu kendaraan siapa.
 *    - parking_tickets.is_ojol   : ojol (Grab/Gojek) — tercatat tapi gratis.
 *    - parking_tickets.plate_number : plat nomor (opsional).
 *
 * 2. Bayar per orang (per menu)
 *    - order_payments : satu baris = satu orang yang membayar menu-menunya sendiri
 *                       dengan metode masing-masing (cash / kartu / transfer-QRIS).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            if (!Schema::hasColumn('orders', 'parking_fee')) {
                $table->unsignedInteger('parking_fee')->default(0)->after('delivery_fee');
            }
        });

        Schema::table('parking_tickets', function (Blueprint $table) {
            if (!Schema::hasColumn('parking_tickets', 'order_id')) {
                $table->foreignId('order_id')->nullable()->after('store_id')->constrained('orders')->nullOnDelete();
                $table->foreignId('table_id')->nullable()->after('order_id')->constrained('tables')->nullOnDelete();
                $table->boolean('is_ojol')->default(false)->after('vehicle_type');
                $table->string('plate_number', 20)->nullable()->after('is_ojol');
            }
        });

        if (!Schema::hasTable('order_payments')) {
            Schema::create('order_payments', function (Blueprint $table) {
                $table->id();
                $table->foreignId('order_id')->constrained('orders')->cascadeOnDelete();
                $table->foreignId('store_id')->nullable()->constrained('stores')->nullOnDelete();
                $table->string('payer_label', 50);
                $table->enum('method', ['cash', 'card', 'qris']);
                $table->decimal('amount', 12, 2);              // bagian tagihan orang ini
                $table->decimal('received', 12, 2)->nullable(); // uang diterima (cash)
                $table->decimal('change_amount', 12, 2)->default(0);
                $table->json('items');                          // [{order_item_id, name, quantity, price, subtotal}]
                $table->decimal('items_subtotal', 12, 2)->default(0);
                $table->decimal('extra_amount', 12, 2)->default(0); // porsi pajak/ongkir/parkir
                $table->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete();
                $table->timestamps();
                $table->index(['order_id']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('order_payments');

        Schema::table('parking_tickets', function (Blueprint $table) {
            if (Schema::hasColumn('parking_tickets', 'order_id')) {
                $table->dropConstrainedForeignId('order_id');
                $table->dropConstrainedForeignId('table_id');
                $table->dropColumn(['is_ojol', 'plate_number']);
            }
        });

        Schema::table('orders', function (Blueprint $table) {
            if (Schema::hasColumn('orders', 'parking_fee')) {
                $table->dropColumn('parking_fee');
            }
        });
    }
};
