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

// Buat kunci VAPID untuk notifikasi push (sekali saja, lalu salin ke .env)
Artisan::command('webpush:vapid', function () {
    $k = \Minishlink\WebPush\VAPID::createVapidKeys();
    $this->line('VAPID_PUBLIC_KEY=' . $k['publicKey']);
    $this->line('VAPID_PRIVATE_KEY=' . $k['privateKey']);
    $this->comment('Salin dua baris di atas ke .env, lalu: php artisan config:cache');
})->purpose('Buat kunci VAPID untuk notifikasi push');

\Illuminate\Support\Facades\Schedule::command('chat:prune')->dailyAt('02:00');
