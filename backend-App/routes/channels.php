<?php

use App\Support\ChatAccess;
use Illuminate\Support\Facades\Broadcast;

Broadcast::channel('App.Models.User.{id}', function ($user, $id) {
    return (int) $user->id === (int) $id;
});

// Chat pribadi: hanya pemilik akun
Broadcast::channel('chat.user.{id}', function ($user, $id) {
    return (int) $user->id === (int) $id;
});

// Grup outlet: akun di outlet itu + owner-nya
Broadcast::channel('chat.store.{storeId}', function ($user, $storeId) {
    return ChatAccess::canListenStore($user, (int) $storeId);
});
