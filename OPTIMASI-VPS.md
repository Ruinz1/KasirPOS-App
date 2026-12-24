# Optimasi Beban VPS — Load Average Merah di Jam Ramai

Dokumen ini merangkum penyebab load average tinggi (10.89 / 6.13 / 6.56 pada VPS
**1 core**) dan apa yang sudah diperbaiki di kode vs apa yang masih harus
dikerjakan **di server**.

> Load average 10.89 di 1 core artinya rata-rata ~11 proses mengantre untuk 1 CPU
> — server kelebihan beban sekitar 10x lipat. Target sehat untuk 1 core adalah
> **di bawah 1.00**.

---

## A. Sudah diperbaiki di kode (tinggal deploy)

### 1. Polling frontend dibuat hemat request
Tiga papan antrian dulu memanggil `/api/queue` + `/api/queue/statistics` tiap
5 detik tanpa henti = **1.440 request/jam per tab**, dan tidak berhenti walau
tab tidak dilihat.

Sekarang:
- Yang dipolling hanya `/api/queue/version` (COUNT + MAX, 2 query ringan).
- `/api/queue` + `/api/queue/statistics` **hanya diambil saat isi antrian
  benar-benar berubah**.
- Tab tersembunyi **berhenti polling total**, menyusul otomatis saat dibuka lagi.

### 2. Index database (penyebab terbesar)
Tabel `orders` **tidak punya index** untuk pola query papan antrian.
`EXPLAIN` membuktikan **full table scan** pada setiap polling:

| Kondisi | type | key | baris dipindai |
|---|---|---|---|
| Sebelum (tanpa index, `whereDate`) | `ALL` | NULL | **3.451** |
| Hanya ditambah index, masih `whereDate` | `ref` | idx | **3.466** |
| **Index + filter rentang (perbaikan ini)** | `range` | idx | **1** |

Perhatikan baris kedua: **menambah index saja hampir tidak membantu.** Sebabnya
`whereDate()` menghasilkan `DATE(created_at) = CURDATE()` — membungkus kolom
dalam fungsi membuat MySQL tidak bisa memakai index. Karena itu dua-duanya
diperbaiki: index ditambah DAN filter diubah jadi rentang
(`>= hari ini AND < besok`), yang hasilnya identik tapi ramah index.

Migrasi: `backend-App/database/migrations/2026_12_24_000001_add_queue_performance_indexes.php`

---

## B. Yang HARUS dicek/dikerjakan di VPS

### 1. Pastikan mode produksi (dampak besar, paling mudah)
Cek `.env` di VPS:
```bash
cd /var/www/kedaipos/backend-App
grep -E "APP_ENV|APP_DEBUG|LOG_LEVEL" .env
```
Harus:
```
APP_ENV=production
APP_DEBUG=false
LOG_LEVEL=error
```
`APP_DEBUG=true` membuat Laravel mengumpulkan stack trace & menyimpan semua
query di memori tiap request — berat di CPU dan RAM. `LOG_LEVEL=debug` menulis
ke disk terus-menerus.

### 2. Cache konfigurasi & route
```bash
php artisan config:cache
php artisan route:cache
php artisan view:cache
php artisan event:cache
```
> Catatan: setelah `config:cache`, perubahan `.env` tidak berpengaruh sampai
> perintah ini dijalankan ulang. Jalankan lagi setiap habis ubah `.env`.

### 3. Aktifkan OPcache (dampak besar di PHP)
Tanpa OPcache, PHP mengkompilasi ulang seluruh file tiap request.
```bash
sudo nano /etc/php/8.3/fpm/conf.d/10-opcache.ini   # sesuaikan versi PHP
```
```ini
opcache.enable=1
opcache.memory_consumption=128
opcache.max_accelerated_files=20000
opcache.validate_timestamps=0   ; produksi: wajib reload php-fpm tiap deploy
opcache.jit=tracing
opcache.jit_buffer_size=64M
```
```bash
sudo systemctl reload php8.3-fpm
```

### 4. Batasi jumlah proses PHP-FPM (penting di 1 core / 4 GB)
Default `pm=dynamic` dengan `max_children` besar membuat RAM habis lalu swap —
ini sering jadi penyebab load meledak padahal CPU tidak 100% bekerja.
```bash
sudo nano /etc/php/8.3/fpm/pool.d/www.conf
```
Untuk 1 core / ~4 GB RAM:
```ini
pm = static
pm.max_children = 6
pm.max_requests = 500
```
`pm=static` menghindari biaya fork proses baru terus-menerus.

### 5. Matikan Reverb bila tidak dipakai
`frontend-app/.env.production` punya `VITE_REVERB_APP_KEY=` **kosong**, artinya
websocket **tidak dipakai sama sekali** di produksi — tapi prosesnya tetap
jalan dan memakan RAM:
```bash
sudo supervisorctl stop kedaipos-reverb
sudo supervisorctl status
```
Kalau nanti mau pakai realtime, isi key-nya dan nyalakan lagi — itu justru akan
menghapus kebutuhan polling sepenuhnya.

### 6. Tuning MySQL untuk RAM kecil
```bash
sudo nano /etc/mysql/mysql.conf.d/mysqld.cnf
```
```ini
innodb_buffer_pool_size = 512M     ; ~25-30% RAM di 4 GB
max_connections = 30               ; default 151 kebesaran untuk 1 core
slow_query_log = 1
long_query_time = 1
```

### 7. Aktifkan gzip di nginx
Payload `/api/queue` sekitar **6,2 KB per order** (~364 KB saat 60 order).
Gzip biasanya memangkas JSON 70-80%:
```nginx
gzip on;
gzip_types application/json text/css application/javascript;
gzip_min_length 1024;
```

---

## Urutan pengerjaan (dampak terbesar lebih dulu)

1. Deploy kode ini + `php artisan migrate --force` ← index, dampak terbesar
2. Cek `APP_ENV=production`, `APP_DEBUG=false`, lalu `config:cache`
3. Aktifkan OPcache
4. Batasi `pm.max_children` PHP-FPM
5. Matikan Reverb bila belum dipakai
6. Tuning MySQL + gzip nginx

Setelah itu pantau:
```bash
uptime                       # target load < 1.00 di 1 core
htop
tail -f backend-App/storage/logs/laravel.log
```
