<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Notifikasi di aplikasi untuk satu penerima (lonceng di header). */
class AppNotification extends Model
{
    protected $fillable = ['store_id', 'user_id', 'type', 'title', 'body', 'data', 'read_at'];

    protected $casts = [
        'data' => 'array',
        'read_at' => 'datetime',
    ];

    protected static function booted(): void
    {
        // Setiap notifikasi lonceng juga dikirim sebagai push ke HP penerima
        static::created(function (AppNotification $n) {
            \App\Services\WebPush::queue([(int) $n->user_id], [
                'title' => $n->title,
                'body' => (string) $n->body,
                'url' => self::pushUrl($n->type),
                'tag' => 'notif-' . $n->id,
                'data' => ['kind' => 'notification', 'type' => $n->type, 'id' => $n->id],
            ]);
        });
    }

    /** Halaman yang dibuka saat notifikasi push ditekan. */
    public static function pushUrl(string $type): string
    {
        return match ($type) {
            'shift_discrepancy' => '/pos?shift=riwayat',
            'shift_open_granted' => '/pos',
            default => '/?notif=1',
        };
    }

    public function store()
    {
        return $this->belongsTo(Store::class);
    }
}
