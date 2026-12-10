<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;

/**
 * Buat sertifikat + kunci privat untuk menandatangani permintaan cetak QZ Tray.
 *
 * Tanpa ini QZ Tray menganggap tiap permintaan "anonim" dan selalu menampilkan
 * popup "Allow" (tidak bisa diingat). Setelah sertifikat dibuat, pasang isinya
 * sebagai `override.crt` di folder QZ Tray tiap laptop kasir (lihat PRINTER.md),
 * lalu centang "Remember this decision" sekali saja.
 */
class GenerateQzCertificate extends Command
{
    protected $signature = 'qz:certificate {--force : Timpa sertifikat yang sudah ada} {--name=POS Kasir : Nama yang tampil di popup QZ Tray}';

    protected $description = 'Buat sertifikat & kunci privat untuk cetak QZ Tray tanpa popup izin';

    public function handle(): int
    {
        $certPath = storage_path('app/' . ltrim(config('services.qz.certificate'), '/\\'));
        $keyPath = storage_path('app/' . ltrim(config('services.qz.private_key'), '/\\'));

        if ((is_file($certPath) || is_file($keyPath)) && !$this->option('force')) {
            $this->warn('Sertifikat QZ sudah ada:');
            $this->line("  {$certPath}");
            $this->line('Pakai --force untuk membuat ulang (laptop kasir harus memasang override.crt yang baru).');
            return self::SUCCESS;
        }

        // PHP di Windows sering tidak menemukan openssl.cnf bawaan, jadi pakai
        // konfigurasi minimal sendiri supaya perintah ini jalan di mana saja.
        $cnf = tempnam(sys_get_temp_dir(), 'qzcnf');
        file_put_contents($cnf, "[req]\ndistinguished_name = req_dn\n[req_dn]\n[v3_req]\nbasicConstraints = CA:FALSE\n");
        $keyPem = $certPem = '';
        $ok = false;
        $opts = ['config' => $cnf, 'digest_alg' => 'sha256', 'private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA];

        try {
            $key = openssl_pkey_new($opts);
            $csr = $key ? openssl_csr_new(['commonName' => (string) $this->option('name')], $key, $opts) : false;
            // Berlaku ±31 tahun supaya laptop kasir tidak perlu dipasang ulang.
            $cert = $csr ? openssl_csr_sign($csr, null, $key, 11499, $opts, random_int(1, PHP_INT_MAX)) : false;
            $ok = $cert && openssl_pkey_export($key, $keyPem, null, $opts) && openssl_x509_export($cert, $certPem);
        } finally {
            @unlink($cnf);
        }

        if (!$ok) {
            $this->error('Gagal membuat sertifikat: ' . openssl_error_string());
            return self::FAILURE;
        }

        foreach ([dirname($certPath), dirname($keyPath)] as $dir) {
            if (!is_dir($dir)) {
                mkdir($dir, 0700, true);
            }
        }

        file_put_contents($keyPath, $keyPem);
        @chmod($keyPath, 0600);
        file_put_contents($certPath, $certPem);

        $this->info('Sertifikat QZ dibuat.');
        $this->line("  Sertifikat : {$certPath}");
        $this->line("  Kunci      : {$keyPath}  (RAHASIA — jangan dibagikan / di-commit)");
        $this->newLine();
        $this->line('Langkah berikutnya di tiap laptop kasir:');
        $this->line('  1. Kasir → ikon Printer → "Unduh override.crt"');
        $this->line('  2. Salin ke C:\\Program Files\\QZ Tray\\override.crt, lalu restart QZ Tray');
        $this->line('  3. Saat popup muncul terakhir kali: centang "Remember this decision" → Allow');

        return self::SUCCESS;
    }
}
