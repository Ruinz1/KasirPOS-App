<?php

namespace App\Support;

use App\Models\CashierShift;
use App\Models\Store;
use App\Models\User;
use Illuminate\Http\Exceptions\HttpResponseException;

/**
 * Kasir wajib membuka shift sebelum menerima uang, supaya setiap rupiah
 * tercatat di laci (shift) yang benar.
 */
class ShiftGuard
{
    /**
     * Shift aktif user. Bila outlet mewajibkan shift dan belum ada shift terbuka,
     * hentikan request dengan 422 (code: shift_required).
     */
    public static function require(User $user, ?int $storeId, bool $enforce = true): ?CashierShift
    {
        $shift = CashierShift::activeFor($user);
        if ($shift || !$enforce || $user->isAdmin()) {
            return $shift;
        }
        $store = $storeId ? Store::find($storeId) : null;
        if ($store && ($store->require_shift ?? true)) {
            throw new HttpResponseException(response()->json([
                'message' => 'Buka shift kasir terlebih dahulu sebelum menerima pembayaran.',
                'code' => 'shift_required',
            ], 422));
        }
        return null;
    }
}
