<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Notifikasi di aplikasi (lonceng di header) + pengaturan WA owner per outlet.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('app_notifications')) {
            Schema::create('app_notifications', function (Blueprint $table) {
                $table->id();
                $table->foreignId('store_id')->nullable()->constrained('stores')->nullOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete(); // penerima
                $table->string('type', 50);
                $table->string('title');
                $table->text('body')->nullable();
                $table->json('data')->nullable();
                $table->timestamp('read_at')->nullable();
                $table->timestamps();
                $table->index(['user_id', 'read_at']);
            });
        }

        Schema::table('stores', function (Blueprint $table) {
            if (!Schema::hasColumn('stores', 'owner_whatsapp')) {
                $table->string('owner_whatsapp', 30)->nullable();
            }
            if (!Schema::hasColumn('stores', 'shift_alert_threshold')) {
                $table->decimal('shift_alert_threshold', 12, 2)->default(10000);
            }
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('app_notifications');
        Schema::table('stores', function (Blueprint $table) {
            foreach (['owner_whatsapp', 'shift_alert_threshold'] as $col) {
                if (Schema::hasColumn('stores', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
