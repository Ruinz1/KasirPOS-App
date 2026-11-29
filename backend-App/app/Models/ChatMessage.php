<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\URL;

class ChatMessage extends Model
{
    /** Lama simpan chat menurut role pengirim (hari). null = tidak dihapus otomatis. */
    public const RETENTION_DAYS = ['admin' => null, 'owner' => 30, 'karyawan' => 7];

    protected $fillable = [
        'conversation_id', 'user_id', 'sender_role', 'body',
        'attachment_path', 'attachment_name', 'attachment_mime', 'attachment_size', 'expires_at',
    ];

    protected $casts = ['expires_at' => 'datetime'];

    protected $appends = ['attachment_url', 'is_image'];

    protected $hidden = ['attachment_path'];

    public function user()
    {
        return $this->belongsTo(User::class)->withoutGlobalScopes();
    }

    public function conversation()
    {
        return $this->belongsTo(ChatConversation::class, 'conversation_id');
    }

    public static function expiryFor(User $user): ?\Carbon\Carbon
    {
        $days = array_key_exists($user->role, self::RETENTION_DAYS) ? self::RETENTION_DAYS[$user->role] : 7;
        return $days === null ? null : now()->addDays($days);
    }

    /** Label role untuk ditampilkan di chat. */
    public static function roleLabel(User $user): string
    {
        if ($user->role === 'admin') {
            return 'Admin';
        }
        if ($user->role === 'owner') {
            return 'Owner';
        }
        $name = $user->store_role_id
            ? StoreRole::withoutGlobalScopes()->whereKey($user->store_role_id)->value('name')
            : null;
        if ($name) {
            return $name;
        }
        $pos = is_array($user->positions) ? ($user->positions[0] ?? null) : null;
        return $pos ? ucfirst((string) $pos) : 'Karyawan';
    }

    /** URL file bertanda tangan (berlaku 12 jam) — bisa dipakai langsung di <img>. */
    public function getAttachmentUrlAttribute(): ?string
    {
        if (!$this->attachment_path) {
            return null;
        }
        return URL::temporarySignedRoute('chat.file', now()->addHours(12), ['message' => $this->id], false);
    }

    public function getIsImageAttribute(): bool
    {
        return $this->attachment_mime ? str_starts_with($this->attachment_mime, 'image/') : false;
    }

    /** Hapus pesan beserta filenya. */
    public function purge(): void
    {
        if ($this->attachment_path) {
            Storage::disk('local')->delete($this->attachment_path);
        }
        $this->delete();
    }
}
