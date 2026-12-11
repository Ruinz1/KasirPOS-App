# Printer Dapur & Struk Pelanggan (QZ Tray)

Begitu kasir menyimpan pesanan, nota bisa langsung keluar di **dua tempat berbeda**
tanpa dialog print browser:

- **Nota dapur** di printer dapur, untuk dimasak.
- **Struk pelanggan** di printer kasir, untuk diberikan ke pembeli.

Karena keduanya keluar bersamaan dari pesanan yang sama, perbedaan pesanan langsung
terlihat dan bisa dibetulkan saat itu juga.

Cara kerjanya: web POS mengirim nota ke **QZ Tray**, aplikasi kecil yang berjalan
di laptop kasir. QZ Tray lalu meneruskannya ke printer Windows sesuai nama.

```
                              ┌─► "Printer Dapur" ──► nota dapur (untuk dimasak)
Web POS ──► QZ Tray (laptop) ─┤
                              └─► "Printer Kasir" ──► struk (untuk pelanggan)
```

Nota dapur sendiri bisa diatur dua cara:

| Mode | Hasil | Cocok untuk |
|---|---|---|
| **Satu nota, semua menu** | 1 nota berisi semua pesanan ke 1 printer dapur | Dapur di satu tempat |
| **Pisah per bagian** | 1 nota per warna kategori, tiap bagian punya printer sendiri | Dapur terpisah (mis. bakso & minuman beda tempat) |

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
   *"Atur printer dapur & struk pelanggan"* di bawah nota.
2. Kalau muncul popup dari QZ Tray yang menanyakan apakah situs ini boleh mencetak,
   klik **Allow**. Lihat bagian 4 kalau popup ini ingin dihilangkan.
3. Status harus berbunyi **"QZ Tray terhubung · N printer terdeteksi"**.

### Nota dapur

- Nyalakan **Cetak nota dapur lewat QZ Tray**.
- Pilih **cara memecah nota dapur**:
  - **Satu nota, semua menu** — pilih satu **Printer dapur**. Semua pesanan jadi
    satu nota. Tidak perlu mengatur warna apa pun.
  - **Pisah per bagian** — pilih printer untuk tiap bagian. Bagian dibentuk dari
    **warna** Kategori Dapur, misalnya Merah (Bakso) → Printer Bakso dan
    Oranye (Nasi Goreng) → Printer Nasgor. **Printer cadangan** dipakai untuk
    bagian yang belum diberi printer.
- Pilih lebar kertas, **58 mm** atau **80 mm**.
- Nyalakan **Cetak otomatis saat pesanan baru disimpan** kalau nota dapur harus
  langsung keluar setiap kali kasir menyimpan pesanan.

### Nota pelanggan (struk)

- Nyalakan **Cetak struk lewat QZ Tray**.
- Pilih **Printer struk pelanggan** — biasanya printer di meja kasir.
  **Pilih printer yang berbeda dari printer dapur**, supaya nota dapur dan struk
  pelanggan benar-benar keluar di dua tempat. Kalau sama, POS memberi peringatan.
- Pilih lebar kertas struk; boleh berbeda dari printer dapur.
- Nyalakan **Cetak otomatis saat pesanan baru disimpan** agar struk langsung keluar
  untuk diberikan ke pelanggan.

Terakhir, klik **Tes** di tiap printer untuk memastikan nota uji keluar di tempat
yang benar, lalu klik **Simpan**.

Pengaturan ini tersimpan **di laptop itu saja**, karena nama printer milik Windows laptop tersebut.

> Dalam mode **Pisah per bagian**, kategori yang diberi **warna sama** dicetak dalam
> satu nota dan dikirim ke printer yang sama. Untuk memisah dua kategori ke dua
> printer, beri keduanya warna berbeda di **Menu → Kategori Dapur**.

### Kapan nota tercetak

| Kejadian | Hasil |
|---|---|
| **Pesanan baru disimpan**, kedua opsi otomatis menyala | Nota dapur ke printer dapur **dan** struk ke printer kasir, bersamaan |
| Tombol **Print** di tab Struk | Struk ke printer kasir (kalau diatur), selain itu dialog browser |
| Tombol **Print** / **Cetak Terpisah** di tab Nota Dapur | Nota dapur ke printernya |
| **Tambah pesanan** ke pesanan yang sudah ada | Hanya item tambahan, ke printer dapur |
| Printer gagal (Bluetooth mati, kertas habis) | Muncul pesan error; nota dapur dialihkan ke dialog browser |
| QZ Tray tidak berjalan | Kembali ke dialog print browser seperti dulu |

### Isi struk pelanggan

Sama dengan struk yang selama ini dicetak lewat dialog browser: nama & alamat toko,
nomor nota, kasir, meja, daftar menu beserta harga (sudah termasuk pajak), catatan
dan penanda bungkus, promo beserta harga normalnya, potongan, pajak, TOTAL,
pembayaran, dan kembalian. Porsi gratis ditulis **GRATIS**, bukan Rp0.

Di bawah struk tercetak ajakan **"Cek pesanan Anda, bila keliru segera beritahu kasir"**,
supaya pembeli ikut mencocokkan pesanannya.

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
- **Nota dapur dan struk keluar di printer yang sama**: kedua pengaturan menunjuk
  printer yang sama. Buka pengaturan Printer, pilih printer berbeda pada
  **Printer struk pelanggan**.
- **Struk pelanggan tidak keluar otomatis**: pastikan **Cetak struk lewat QZ Tray**
  menyala, printernya sudah dipilih, dan **Cetak otomatis saat pesanan baru disimpan**
  pada bagian Nota pelanggan juga menyala (saklarnya terpisah dari yang dapur).
