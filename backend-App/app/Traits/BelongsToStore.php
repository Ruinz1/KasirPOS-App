<?php

namespace App\Traits;

use App\Models\Store;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;

trait BelongsToStore
{
    /**
     * The "booted" method of the model.
     */
    protected static function bootBelongsToStore(): void
    {
        // Filter data per outlet.
        // - Outlet biasa / karyawan : hanya outlet aktif (users.store_id).
        // - Owner mode Semua Outlet : gabungan semua outlet milik owner.
        static::addGlobalScope('store', function (Builder $builder) {
            if (!Auth::check()) {
                return;
            }
            $user = Auth::user();
            $column = $builder->qualifyColumn('store_id');

            if ($user->isAllStoresMode()) {
                $builder->whereIn($column, $user->scopedStoreIds() ?: [0]);
                return;
            }

            if ($user->store_id) {
                $builder->where($column, $user->store_id);
            }
        });

        static::creating(function ($model) {
            if (!Auth::check()) {
                return;
            }
            $user = Auth::user();

            // Mode Semua Outlet hanya untuk melihat gabungan. Transaksi & data
            // operasional harus dibuat di dalam outlet tertentu agar jelas
            // milik cabang mana. Model yang mendukung data bersama (mis. stok
            // inventori) boleh dibuat di mode ini.
            if ($user->isAllStoresMode() && !static::allowsCreateInAllStoresMode()) {
                abort(422, 'Anda sedang di mode "Semua Outlet". Pilih salah satu outlet terlebih dahulu untuk menambah data ini.');
            }

            if ($user->store_id && !$model->store_id) {
                $model->store_id = $user->store_id;
            }
        });
    }

    /**
     * Override di model yang boleh dibuat saat owner di mode Semua Outlet.
     */
    public static function allowsCreateInAllStoresMode(): bool
    {
        return false;
    }

    /**
     * Get the store that the model belongs to.
     */
    public function store()
    {
        return $this->belongsTo(Store::class);
    }
}
