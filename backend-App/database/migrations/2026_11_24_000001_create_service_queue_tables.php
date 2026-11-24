<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Antrian layanan (klinik, apotek, jasa) — berbasis nomor tiket, terpisah dari
 * antrian pesanan dapur F&B.
 *
 * - queue_services : titik layanan per outlet (Pendaftaran, Poli Umum, Apotek,
 *                    Resep, ...). Kode huruf menjadi awalan nomor (A-001).
 * - queue_tickets  : nomor antrian harian. Nomor reset tiap hari per layanan.
 *                    Status: waiting -> called -> serving -> done
 *                    (atau skipped / cancelled). Pindah layanan membuat tiket
 *                    baru di layanan tujuan (transferred_from_id).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('queue_services', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->string('name', 60);
            $table->string('code', 3);
            $table->string('description')->nullable();
            $table->string('color', 20)->default('blue');
            $table->boolean('is_active')->default(true);
            $table->unsignedInteger('sort_order')->default(0);
            $table->timestamps();
            $table->unique(['store_id', 'code']);
        });

        Schema::create('queue_tickets', function (Blueprint $table) {
            $table->id();
            $table->foreignId('store_id')->constrained('stores')->cascadeOnDelete();
            $table->foreignId('queue_service_id')->constrained('queue_services')->cascadeOnDelete();
            $table->date('queue_date');
            $table->unsignedInteger('number');
            $table->string('code', 12);
            $table->string('customer_name', 120)->nullable();
            $table->string('customer_phone', 30)->nullable();
            $table->foreignId('member_id')->nullable()->constrained('members')->nullOnDelete();
            $table->string('notes')->nullable();
            $table->string('status', 20)->default('waiting');
            $table->string('counter', 40)->nullable();
            $table->unsignedSmallInteger('call_count')->default(0);
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('called_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('called_at')->nullable();
            $table->timestamp('served_at')->nullable();
            $table->timestamp('done_at')->nullable();
            $table->foreignId('transferred_from_id')->nullable()->constrained('queue_tickets')->nullOnDelete();
            $table->timestamps();

            $table->unique(['queue_service_id', 'queue_date', 'number']);
            $table->index(['store_id', 'queue_date', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('queue_tickets');
        Schema::dropIfExists('queue_services');
    }
};
