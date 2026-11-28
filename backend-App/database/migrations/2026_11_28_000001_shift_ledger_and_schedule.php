<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Shift kasir terpadu di halaman Kasir.
 *
 * Uang dicatat ke shift yang MENERIMA uangnya (bukan shift pembuat nota):
 *  - orders.cashier_shift_id      : shift saat nota dibuat
 *  - orders.paid_shift_id         : shift saat nota dilunasi (uang masuk laci)
 *  - order_payments.cashier_shift_id, order_item_batches.paid_shift_id : idem
 *  - cashier_shifts.ledger        : true = shift baru memakai pencatatan di atas;
 *                                   false = shift lama (hitung pakai rentang waktu)
 *  - cashier_shifts.shift_label   : "Shift 1", "Shift 2", ...
 *  - cashier_shifts.cash_taken    : uang yang diambil/disetor saat tutup shift
 *  - daily_shopping.paid_from_cash : belanja dibayar pakai uang laci kasir
 *  - stores.shift_schedule        : jadwal jam mulai tiap shift
 *  - stores.require_shift         : kasir wajib buka shift sebelum transaksi
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            if (!Schema::hasColumn('orders', 'cashier_shift_id')) {
                $table->foreignId('cashier_shift_id')->nullable()->after('user_id')->constrained('cashier_shifts')->nullOnDelete();
                $table->foreignId('paid_shift_id')->nullable()->after('cashier_shift_id')->constrained('cashier_shifts')->nullOnDelete();
            }
        });
        Schema::table('order_payments', function (Blueprint $table) {
            if (!Schema::hasColumn('order_payments', 'cashier_shift_id')) {
                $table->foreignId('cashier_shift_id')->nullable()->after('user_id')->constrained('cashier_shifts')->nullOnDelete();
            }
        });
        Schema::table('order_item_batches', function (Blueprint $table) {
            if (!Schema::hasColumn('order_item_batches', 'paid_shift_id')) {
                $table->foreignId('paid_shift_id')->nullable()->after('paid_at')->constrained('cashier_shifts')->nullOnDelete();
            }
        });
        Schema::table('cashier_shifts', function (Blueprint $table) {
            if (!Schema::hasColumn('cashier_shifts', 'ledger')) {
                $table->boolean('ledger')->default(true)->after('status');
                $table->string('shift_label', 50)->nullable()->after('ledger');
                $table->decimal('cash_taken', 12, 2)->nullable()->after('closing_cash');
            }
        });
        // Shift yang sudah ada tetap dihitung dengan cara lama (rentang waktu).
        DB::table('cashier_shifts')->update(['ledger' => false]);

        Schema::table('daily_shopping', function (Blueprint $table) {
            if (!Schema::hasColumn('daily_shopping', 'paid_from_cash')) {
                $table->boolean('paid_from_cash')->default(false)->after('cashier_shift_id');
            }
        });
        // Belanja yang dulu dibuat dari tutup shift memang memakai uang kasir.
        DB::table('daily_shopping')->whereNotNull('cashier_shift_id')->update(['paid_from_cash' => true]);

        Schema::table('stores', function (Blueprint $table) {
            if (!Schema::hasColumn('stores', 'shift_schedule')) {
                $table->json('shift_schedule')->nullable();
                $table->boolean('require_shift')->default(true);
            }
        });
    }

    public function down(): void
    {
        Schema::table('stores', fn (Blueprint $t) => $t->dropColumn(['shift_schedule', 'require_shift']));
        Schema::table('daily_shopping', fn (Blueprint $t) => $t->dropColumn('paid_from_cash'));
        Schema::table('cashier_shifts', fn (Blueprint $t) => $t->dropColumn(['ledger', 'shift_label', 'cash_taken']));
        Schema::table('order_item_batches', fn (Blueprint $t) => $t->dropConstrainedForeignId('paid_shift_id'));
        Schema::table('order_payments', fn (Blueprint $t) => $t->dropConstrainedForeignId('cashier_shift_id'));
        Schema::table('orders', function (Blueprint $t) {
            $t->dropConstrainedForeignId('paid_shift_id');
            $t->dropConstrainedForeignId('cashier_shift_id');
        });
    }
};
