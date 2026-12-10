# Printer Dapur per Bagian (QZ Tray)

Nota dapur bisa dikirim otomatis ke printer yang berbeda per bagian dapur,
misalnya nota **Bakso** ke Printer A dan nota **Nasi Goreng** ke Printer B,
tanpa dialog print browser.

Cara kerjanya: web POS mengirim nota ke **QZ Tray**, aplikasi kecil yang berjalan
di laptop kasir. QZ Tray lalu meneruskannya ke printer Windows sesuai nama.

```
Web POS (browser) ──► QZ Tray (laptop kasir) ──► "Printer Bakso"  (Bluetooth)
                                              └─► "Printer Nasgor" (Bluetooth)
```

Kalau QZ Tray tidak berjalan, POS otomatis kembali ke cara lama (dialog print browser).

---

## 1. Sambungkan printer Bluetooth ke Windows (sekali saja)

1. Nyalakan printer, lalu buka **Settings → Bluetooth & devices → Add device → Bluetooth**.
   Pilih printernya. Kalau diminta PIN, biasanya `0000` atau `1234`.
2. Buka **Settings → Bluetooth & devices → Printers & scanners**.
   - **Printer sudah muncul:** lanjut ke langkah 3.
   - **Printer tidak muncul** (sering terjadi pada printer thermal murah):
     1. Buka **Settings → Bluetooth & devices → Devices → More Bluetooth settings → tab COM Ports**.
        Catat nomor port **Outgoing** milik printer, misalnya `COM5`.
     2. Buka **Printers & scanners → Add device → Add manually →
        "Add a local printer or network printer with manual settings"**.
     3. Pada pilihan port, pilih **Use an existing port → COM5**, yaitu port dari langkah 1.
     4. Untuk driver, pakai driver bawaan printer kalau ada. Kalau tidak ada, pilih
        **Manufacturer: Generic → Generic / Text Only**.
3. Ganti nama printer supaya mudah dikenali, misalnya **Printer Bakso** dan **Printer Nasgor**.
4. Klik **Print test page** untuk memastikan printer bisa mencetak dari Windows.

Ulangi langkah di atas untuk printer kedua.

## 2. Pasang QZ Tray (sekali saja)

1. Unduh dari **https://qz.io/download** (versi Windows), lalu install.
2. Setelah terpasang, ikon QZ Tray muncul di system tray (pojok kanan bawah).
   QZ Tray ikut berjalan otomatis setiap kali Windows menyala.
3. Kalau ikonnya tidak ada, buka **QZ Tray** dari Start Menu.

## 3. Atur printer di POS

1. Buka halaman **Kasir**. Klik ikon **🖨 Printer** di kanan atas, atau tombol
   *"Atur printer per bagian dapur"* di tab **Nota Dapur**.
2. Kalau muncul popup dari QZ Tray yang menanyakan apakah situs ini boleh mencetak,
   klik **Allow**. Lihat bagian 4 kalau popup ini ingin dihilangkan.
3. Status harus berbunyi **"QZ Tray terhubung · N printer terdeteksi"**.
4. Lakukan pengaturan berikut:
   - Nyalakan **Cetak nota dapur lewat QZ Tray**.
   - Pilih printer untuk tiap bagian. Bagian dibentuk dari **warna** Kategori Dapur,
     misalnya Merah (Bakso) → Printer Bakso dan Oranye (Nasi Goreng) → Printer Nasgor.
   - **Printer cadangan** dipakai untuk bagian yang belum diberi printer.
   - Pilih lebar kertas, **58 mm** atau **80 mm**.
   - Nyalakan **Cetak otomatis saat pesanan baru disimpan** kalau nota dapur harus langsung
     keluar setiap kali kasir menyimpan pesanan.
5. Klik **Tes** di setiap bagian, lalu pastikan nota uji keluar di printer yang benar.
6. Klik **Simpan**.

Pengaturan ini tersimpan **di laptop itu saja**, karena nama printer milik Windows laptop tersebut.

> Kategori yang diberi **warna sama** dicetak dalam satu nota dan dikirim ke printer yang sama.
> Untuk memisah dua kategori ke dua printer, beri keduanya warna berbeda di
> **Menu → Kategori Dapur**.

### Kapan nota dapur tercetak

| Kejadian | Hasil |
|---|---|
| Tombol **Print** / **Cetak Terpisah** di tab Nota Dapur | Tiap bagian dicetak ke printernya |
| **Tambah pesanan** ke pesanan yang sudah ada | Hanya item tambahan, tiap bagian ke printernya |
| **Pesanan baru disimpan**, kalau opsi otomatis menyala | Tiap bagian dicetak ke printernya |
| Printer gagal (Bluetooth mati, kertas habis) | Muncul pesan error, lalu bagian itu dicetak lewat dialog browser |
| QZ Tray tidak berjalan | Kembali ke dialog print browser seperti dulu |

---

## 4. Hilangkan popup "Allow" dari QZ Tray (sekali saja)

Tanpa sertifikat, QZ Tray menganggap setiap permintaan cetak "anonim". Akibatnya popup
izin muncul terus dan pilihan **Remember this decision** tidak bisa dicentang.

**Di server (sekali saja):**

```bash
cd backend-App
php artisan qz:certificate
```

- Perintah ini membuat `storage/app/qz/digital-certificate.txt` dan `storage/app/qz/private-key.pem`.
- Folder `storage/app` sudah di-ignore git. **Jangan pernah commit atau membagikan `private-key.pem`.**
- Lokasi berkas bisa diubah lewat `.env`: `QZ_CERT_PATH` dan `QZ_PRIVATE_KEY_PATH`, dengan path
  relatif ke `storage/app`.
- `--force` membuat sertifikat baru. Setelah itu semua laptop kasir harus memasang `override.crt` yang baru.

**Di setiap laptop kasir:**

1. Di halaman Kasir, buka **ikon Printer** dan klik **Unduh override.crt**.
2. Salin berkas itu ke `C:\Program Files\QZ Tray\override.crt`. Windows akan meminta izin Administrator.
3. Restart QZ Tray: klik kanan ikon → **Exit**, lalu buka lagi dari Start Menu.
4. Buka lagi pengaturan Printer Dapur. Popup kini menampilkan **"POS Kasir"**, bukan lagi
   "anonymous request". Centang **Remember this decision**, lalu klik **Allow**.
   Setelah itu QZ Tray langsung tersambung tanpa popup.

---

## Masalah umum

- **"QZ Tray tidak terhubung"**: pastikan ikon QZ Tray ada di system tray, lalu klik
  **Hubungkan ulang** di pengaturan printer.
- **Printer tidak ada di daftar**: printer belum terdaftar di Windows. Ulangi bagian 1.
- **Printer "(tidak terdeteksi)"**: nama printer di Windows sudah berubah atau dihapus.
  Pilih ulang printernya.
- **Tes cetak gagal atau macet**: nyalakan printer dan dekatkan ke laptop. Printer
  Bluetooth sering tertidur setelah lama menganggur.
- **Huruf aneh / kotak-kotak**: printer tidak mendukung ESC/POS, atau driver bukan
  driver thermal. Coba driver **Generic / Text Only**.
