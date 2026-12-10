<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;

/**
 * Sertifikat & tanda tangan untuk QZ Tray.
 *
 * QZ Tray (aplikasi cetak di laptop kasir) meminta setiap permintaan cetak
 * ditandatangani. Kalau sertifikat situs ini sudah dipercaya di QZ Tray, cetak
 * berjalan tanpa popup "Allow". Kalau berkas belum dipasang, endpoint ini
 * mengembalikan kosong dan QZ Tray tetap bisa dipakai dengan konfirmasi manual.
 *
 * Cara membuat berkasnya: lihat PRINTER.md di root repo.
 */
class QzController extends Controller
{
    private function path(string $key): ?string
    {
        $relative = config("services.qz.{$key}");
        if (!$relative) {
            return null;
        }
        $path = storage_path('app/' . ltrim($relative, '/\\'));
        return is_file($path) ? $path : null;
    }

    public function certificate()
    {
        $path = $this->path('certificate');

        return response($path ? file_get_contents($path) : '', 200)
            ->header('Content-Type', 'text/plain');
    }

    public function sign(Request $request)
    {
        $data = $request->validate([
            'request' => ['required', 'string', 'max:10000'],
        ]);

        $path = $this->path('private_key');
        if (!$path) {
            return response()->json(['signature' => '']);
        }

        $key = openssl_pkey_get_private(file_get_contents($path));
        if ($key === false || !openssl_sign($data['request'], $signature, $key, OPENSSL_ALGO_SHA512)) {
            return response()->json(['signature' => '', 'message' => 'Gagal menandatangani'], 500);
        }

        return response()->json(['signature' => base64_encode($signature)]);
    }
}
