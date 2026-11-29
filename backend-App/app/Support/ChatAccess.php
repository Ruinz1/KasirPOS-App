<?php

namespace App\Support;

use App\Models\ChatConversation;
use App\Models\Store;
use App\Models\User;

/** Aturan akses chat: satu toko, kecuali admin. Dipakai controller & channel websocket. */
class ChatAccess
{
    /** Outlet tempat user berada (owner: semua outlet miliknya, admin: tidak terikat). */
    public static function storesOf(User $user): array
    {
        if ($user->role === 'admin') {
            return [];
        }
        if ($user->role === 'owner') {
            return array_map('intval', Store::withoutGlobalScopes()->where('owner_id', $user->id)->pluck('id')->all());
        }
        return $user->store_id ? [(int) $user->store_id] : [];
    }

    public static function canDirect(User $a, User $b): bool
    {
        if ($a->id === $b->id) {
            return false;
        }
        if ($a->role === 'admin' || $b->role === 'admin') {
            return true;
        }
        return (bool) array_intersect(self::storesOf($a), self::storesOf($b));
    }

    public static function canAccess(User $user, ChatConversation $c): bool
    {
        if ($c->type === 'direct') {
            return in_array($user->id, [(int) $c->user_a_id, (int) $c->user_b_id], true);
        }
        return in_array((int) $c->store_id, self::storesOf($user), true);
    }

    public static function canListenStore(User $user, int $storeId): bool
    {
        return in_array($storeId, self::storesOf($user), true);
    }
}
