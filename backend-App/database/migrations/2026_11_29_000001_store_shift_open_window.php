<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Jam boleh buka shift pertama hari ini untuk kasir (owner bebas kapan pun).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('stores', function (Blueprint $table) {
            if (!Schema::hasColumn('stores', 'shift_open_start')) {
                $table->string('shift_open_start', 5)->nullable()->default('08:00');
            }
            if (!Schema::hasColumn('stores', 'shift_open_end')) {
                $table->string('shift_open_end', 5)->nullable()->default('11:30');
            }
        });
    }

    public function down(): void
    {
        Schema::table('stores', function (Blueprint $table) {
            foreach (['shift_open_start', 'shift_open_end'] as $col) {
                if (Schema::hasColumn('stores', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
