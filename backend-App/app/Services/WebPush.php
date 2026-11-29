<?php

namespace App\Services;

use App\Models\PushSubscription;
use Illuminate\Support\Facades\Log;
use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\WebPush as WebPushClient;

/**
 * Kirim notifikasi push ke HP/laptop (bunyi walau aplikasi ditutup).
 * Android: Chrome/Edge/Samsung Internet. iOS 16.4+: bila aplikasi dipasang ke Layar Utama.
 * Butuh kunci VAPID (php artisan webpush:vapid). Tanpa kunci = tidak mengirim apa pun.
 */
class WebPush
{
    public static function enabled(): bool
    {
        return (bool) (config('services.webpush.public_key') && config('services.webpush.private_key'));
    }

    /**
     * Kirim setelah respons HTTP selesai, supaya kirim pesan / tutup shift tidak menunggu server push.
     * @param int[] $userIds
     * @param array{title:string, body?:string, url?:string, tag?:string, data?:array} $payload
     */
    public static function queue(array $userIds, array $payload): void
    {
        $userIds = array_values(array_unique(array_filter(array_map('intval', $userIds))));
        if (!$userIds || !self::enabled()) {
            return;
        }
        if (app()->runningInConsole() && !app()->runningUnitTests()) {
            self::send($userIds, $payload);
            return;
        }
        app()->terminating(fn () => self::send($userIds, $payload));
    }

    /** @return int jumlah perangkat yang berhasil dikirimi */
    public static function send(array $userIds, array $payload): int
    {
        if (!self::enabled()) {
            return 0;
        }
        $subs = PushSubscription::whereIn('user_id', $userIds)->get();
        if ($subs->isEmpty()) {
            return 0;
        }

        try {
            $client = new WebPushClient([
                'VAPID' => [
                    'subject' => config('services.webpush.subject') ?: config('app.url'),
                    'publicKey' => config('services.webpush.public_key'),
                    'privateKey' => config('services.webpush.private_key'),
                ],
            ], ['TTL' => 3600, 'urgency' => 'high'], 10);
            $client->setReuseVAPIDHeaders(true);

            $json = json_encode([
                'title' => mb_substr($payload['title'] ?? 'KedaiPOS', 0, 120),
                'body' => mb_substr($payload['body'] ?? '', 0, 240),
                'url' => $payload['url'] ?? '/',
                'tag' => $payload['tag'] ?? null,
                'data' => $payload['data'] ?? [],
            ], JSON_UNESCAPED_UNICODE);

            $byEndpoint = [];
            foreach ($subs as $s) {
                $byEndpoint[$s->endpoint] = $s;
                $client->queueNotification(Subscription::create([
                    'endpoint' => $s->endpoint,
                    'publicKey' => $s->p256dh,
                    'authToken' => $s->auth,
                    'contentEncoding' => 'aes128gcm',
                ]), $json);
            }

            $ok = 0;
            foreach ($client->flush() as $report) {
                $sub = $byEndpoint[$report->getEndpoint()] ?? null;
                if ($report->isSuccess()) {
                    $ok++;
                    $sub?->forceFill(['last_used_at' => now()])->saveQuietly();
                } elseif ($report->isSubscriptionExpired()) {
                    // Izin dicabut / aplikasi dihapus dari HP → buang langganannya
                    $sub?->delete();
                } else {
                    Log::info('Web push gagal: ' . $report->getReason());
                }
            }
            return $ok;
        } catch (\Throwable $e) {
            Log::warning('Web push error: ' . $e->getMessage());
            return 0;
        }
    }
}
