<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Pembersihan chat otomatis: karyawan 7 hari, owner 30 hari, admin tidak otomatis.
// Butuh cron server: * * * * * php artisan schedule:run
Artisan::command('chat:prune', function () {
    $n = \App\Http\Controllers\ChatController::pruneExpired();
    $this->info("{$n} pesan chat kedaluwarsa dihapus.");
})->purpose('Hapus chat yang melewati masa simpan');

\Illuminate\Support\Facades\Schedule::command('chat:prune')->dailyAt('02:00');
