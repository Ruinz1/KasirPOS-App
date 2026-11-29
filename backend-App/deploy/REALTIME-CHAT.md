# Chat realtime (Laravel Reverb) di VPS

Chat tetap berfungsi tanpa langkah ini (memakai polling tiap 3 detik).
Setelah langkah ini, pesan muncul instan (< 1 detik).

## 1. Backend `.env` (server)

```env
BROADCAST_CONNECTION=reverb

REVERB_APP_ID=123456              # angka acak
REVERB_APP_KEY=isi_acak_20_huruf  # SAMA dengan VITE_REVERB_APP_KEY di frontend
REVERB_APP_SECRET=isi_acak_32_huruf_rahasia

# Laravel mengirim event ke Reverb di VPS yang sama
REVERB_HOST=127.0.0.1
REVERB_PORT=8080
REVERB_SCHEME=http
REVERB_SERVER_HOST=127.0.0.1
REVERB_SERVER_PORT=8080

# Opsional: batasi domain frontend yang boleh tersambung
REVERB_ALLOWED_ORIGINS=kedaiposapp.online,www.kedaiposapp.online
```

Buat nilai acak: `php -r "echo bin2hex(random_bytes(10)), PHP_EOL, bin2hex(random_bytes(16)), PHP_EOL;"`

Lalu: `php artisan config:cache`

## 2. Jalankan Reverb terus-menerus (Supervisor)

```bash
sudo apt install supervisor        # bila belum ada
sudo cp deploy/supervisor/kedaipos-reverb.conf /etc/supervisor/conf.d/
# sesuaikan path /var/www/kedaipos/backend-App & user di file tsb
sudo supervisorctl reread && sudo supervisorctl update
sudo supervisorctl status kedaipos-reverb   # harus RUNNING
```

## 3. Nginx: teruskan websocket

Tempel isi `deploy/nginx/reverb-location.conf` ke dalam `server { }` domain API, lalu
`sudo nginx -t && sudo systemctl reload nginx`.

Port 8080 **tidak perlu** dibuka di firewall — hanya Nginx (443) yang diakses dari luar.

## 4. Frontend `.env.production`

```env
VITE_REVERB_APP_KEY=isi_acak_20_huruf   # sama dengan REVERB_APP_KEY
VITE_REVERB_HOST=api.kedaiposapp.online
VITE_REVERB_PORT=443
VITE_REVERB_SCHEME=https
```

Build ulang frontend (`npm run build`) dan upload.

## Cek

- Buka chat: titik kecil di judul **Chat Toko** berwarna hijau = realtime tersambung
  (abu-abu = mode cadangan/polling).
- Log: `storage/logs/reverb.log`
- Setiap deploy kode backend baru: `sudo supervisorctl restart kedaipos-reverb`

## Pembersihan chat otomatis

Butuh cron scheduler Laravel (sekali saja):

```
* * * * * cd /var/www/kedaipos/backend-App && php artisan schedule:run >> /dev/null 2>&1
```

## Notifikasi HP (bunyi walau aplikasi ditutup)

Chat baru dan notifikasi lonceng (selisih kas, izin buka shift) dikirim sebagai push ke HP.

1. Buat kunci sekali saja di server, lalu salin ke `.env`:

   ```bash
   php artisan webpush:vapid
   ```

   ```env
   VAPID_PUBLIC_KEY=...
   VAPID_PRIVATE_KEY=...      # rahasia, jangan dibagikan
   VAPID_SUBJECT=mailto:email-pengelola@domainanda.com
   ```

   Lalu `php artisan migrate --force && php artisan config:cache`.
   Jangan ganti kunci setelah dipakai: semua HP harus mengaktifkan ulang notifikasinya.

2. Di setiap HP: buka chat atau lonceng → **Aktifkan** (Notifikasi HP) → izinkan.
   - **Android**: pakai Chrome / Edge / Samsung Internet.
   - **iPhone (iOS 16.4+)**: buka di Safari → Bagikan → **Tambah ke Layar Utama**,
     lalu buka KedaiPOS dari ikon itu dan tekan Aktifkan. Lewat tab Safari biasa tidak bisa.
   - Tekan **Tes** untuk mencoba, lalu kunci layar.

3. Bila tidak bunyi: cek mode senyap / Jangan Ganggu, dan di Android matikan
   penghemat baterai untuk Chrome. Gagal kirim dicatat di `storage/logs/laravel.log`.

Catatan: PHP di Windows (XAMPP) butuh variabel sistem
`OPENSSL_CONF=C:\xampp\php\extras\ssl\openssl.cnf` untuk mengirim push. Di VPS Linux tidak perlu.
