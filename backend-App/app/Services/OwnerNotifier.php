<?php

namespace App\Services;

use App\Jobs\SendOwnerWhatsAppJob;
use App\Models\AppNotification;
use App\Models\Store;
use App\Models\User;
use Illuminate\Support\Facades\Log;

/**
 * Kirim notifikasi ke owner (dan pengelola outlet) sebuah outlet:
 *  - selalu: notifikasi di aplikasi (lonceng)
 *  - opsional: WhatsApp ke nomor owner outlet, bila nomor & template WA diatur
 */
class OwnerNotifier
{
    /** Owner outlet + karyawan outlet itu yang punya akses kelola toko. */
    public static function recipients(Store $store): array
    {
        $ids = [];
        if ($store->owner_id) {
            $ids[] = (int) $store->owner_id;
        }
        $managers = User::withoutGlobalScopes()
            ->where('store_id', $store->id)
            ->where('role', 'karyawan')
            ->get()
            ->filter(fn (User $u) => $u->hasPermission('manage_store'))
            ->pluck('id')->map(fn ($id) => (int) $id)->all();

        return array_values(array_unique(array_merge($ids, $managers)));
    }

    /** @return AppNotification[] */
    public static function notify(Store $store, string $type, string $title, string $body, array $data = [], bool $whatsapp = true, ?int $exceptUserId = null): array
    {
        $created = [];
        foreach (self::recipients($store) as $uid) {
            if ($uid === $exceptUserId) {
                continue;
            }
            $created[] = AppNotification::create([
                'store_id' => $store->id,
                'user_id' => $uid,
                'type' => $type,
                'title' => $title,
                'body' => $body,
                'data' => $data,
            ]);
        }

        if ($whatsapp && $store->owner_whatsapp && config('services.whatsapp.owner_alert_template')) {
            try {
                SendOwnerWhatsAppJob::dispatch($store->id, $title, $body);
            } catch (\Throwable $e) {
                Log::warning('Gagal antre WA owner: ' . $e->getMessage());
            }
        }

        return $created;
    }

    /** Notifikasi langsung ke satu user (mis. kasir yang diizinkan owner). */
    public static function notifyUser(User $user, ?int $storeId, string $type, string $title, string $body, array $data = []): AppNotification
    {
        return AppNotification::create([
            'store_id' => $storeId,
            'user_id' => $user->id,
            'type' => $type,
            'title' => $title,
            'body' => $body,
            'data' => $data,
        ]);
    }
}
