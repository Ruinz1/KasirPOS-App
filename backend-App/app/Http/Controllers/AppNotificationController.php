<?php

namespace App\Http\Controllers;

use App\Models\AppNotification;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

class AppNotificationController extends Controller
{
    /** Notifikasi terbaru milik user login + jumlah belum dibaca. */
    public function index(Request $request)
    {
        $uid = Auth::id();
        $items = AppNotification::with('store:id,name')
            ->where('user_id', $uid)
            ->latest('id')->limit(30)->get();

        return response()->json([
            'items' => $items,
            'unread' => AppNotification::where('user_id', $uid)->whereNull('read_at')->count(),
        ]);
    }

    public function read(int $id)
    {
        $n = AppNotification::where('user_id', Auth::id())->findOrFail($id);
        $n->update(['read_at' => $n->read_at ?? now()]);
        return response()->json($n);
    }

    public function readAll()
    {
        AppNotification::where('user_id', Auth::id())->whereNull('read_at')->update(['read_at' => now()]);
        return response()->json(['ok' => true]);
    }
}
