<?php

namespace App\Http\Controllers;

use App\Models\PushSubscription;
use App\Services\WebPush;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/** Daftarkan / lepas perangkat untuk notifikasi push (chat & lonceng). */
class PushSubscriptionController extends Controller
{
    public function config()
    {
        return response()->json([
            'enabled' => WebPush::enabled(),
            'public_key' => config('services.webpush.public_key'),
            'devices' => PushSubscription::where('user_id', Auth::id())->count(),
        ]);
    }

    public function subscribe(Request $request)
    {
        abort_unless(WebPush::enabled(), 422, 'Notifikasi push belum diaktifkan di server.');
        $v = $request->validate([
            'endpoint' => 'required|url|max:2000|starts_with:https://',
            'keys.p256dh' => 'required|string|max:255',
            'keys.auth' => 'required|string|max:255',
            'device' => 'nullable|string|max:120',
        ]);
        $hash = PushSubscription::hashEndpoint($v['endpoint']);
        // Satu perangkat hanya milik satu akun: bila HP dipakai bergantian, pindahkan ke akun yang login
        $sub = PushSubscription::updateOrCreate(['endpoint_hash' => $hash], [
            'user_id' => Auth::id(),
            'endpoint' => $v['endpoint'],
            'p256dh' => $v['keys']['p256dh'],
            'auth' => $v['keys']['auth'],
            'device' => $v['device'] ?? mb_substr((string) $request->userAgent(), 0, 120),
        ]);

        return response()->json(['ok' => true, 'id' => $sub->id], 201);
    }

    public function unsubscribe(Request $request)
    {
        $request->validate(['endpoint' => 'required|string|max:2000']);
        PushSubscription::where('endpoint_hash', PushSubscription::hashEndpoint($request->input('endpoint')))
            ->where('user_id', Auth::id())
            ->delete();

        return response()->json(['ok' => true]);
    }

    public function test()
    {
        abort_unless(WebPush::enabled(), 422, 'Notifikasi push belum diaktifkan di server.');
        $sent = WebPush::send([Auth::id()], [
            'title' => '🔔 Tes notifikasi KedaiPOS',
            'body' => 'Notifikasi di perangkat ini sudah aktif.',
            'url' => '/',
            'tag' => 'push-test',
        ]);
        abort_if($sent === 0, 422, 'Belum ada perangkat aktif untuk akun ini. Aktifkan notifikasi terlebih dulu.');

        return response()->json(['ok' => true, 'sent' => $sent]);
    }
}
