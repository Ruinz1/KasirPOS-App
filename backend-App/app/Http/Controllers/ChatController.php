<?php

namespace App\Http\Controllers;

use App\Models\ChatConversation;
use App\Models\ChatMessage;
use App\Models\ChatRead;
use App\Models\Store;
use App\Models\User;
use App\Events\ChatEvent;
use App\Services\AuditLogger;
use App\Services\WebPush;
use App\Support\ChatAccess;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Chat internal toko.
 *  - Grup outlet: semua akun di outlet itu + owner-nya.
 *  - Chat pribadi: hanya antar akun yang satu toko. Admin bebas chat siapa saja.
 *  - Pembersihan otomatis: pesan karyawan 7 hari, owner 30 hari, admin tidak otomatis.
 */
class ChatController extends Controller
{
    public const MAX_FILE_KB = 10240; // 10 MB

    // ---------------------------------------------------------------- akses

    private function findAccessible(int $id): ChatConversation
    {
        $c = ChatConversation::findOrFail($id);
        abort_unless(ChatAccess::canAccess(Auth::user(), $c), 403, 'Anda tidak punya akses ke chat ini.');
        return $c;
    }

    /** Pastikan grup outlet-outlet user sudah ada. */
    private function ensureGroups(User $user): void
    {
        foreach (ChatAccess::storesOf($user) as $sid) {
            ChatConversation::firstOrCreate(['key' => "store:$sid"], ['type' => 'group', 'store_id' => $sid]);
        }
    }

    private function userCard(?User $u): ?array
    {
        if (!$u) {
            return null;
        }
        return [
            'id' => $u->id,
            'name' => $u->name,
            'role' => $u->role,
            'role_label' => ChatMessage::roleLabel($u),
            'store' => $u->store_id ? Store::withoutGlobalScopes()->whereKey($u->store_id)->value('name') : null,
        ];
    }

    private function prunePeriodically(): void
    {
        // Jaga-jaga bila cron scheduler belum dipasang di server: bersihkan maks. 1x per jam
        if (Cache::add('chat:prune:' . now()->format('YmdH'), 1, 3600)) {
            self::pruneExpired();
        }
    }

    /** Hapus pesan yang sudah lewat masa simpan. @return int jumlah terhapus */
    public static function pruneExpired(): int
    {
        $n = 0;
        ChatMessage::whereNotNull('expires_at')->where('expires_at', '<=', now())
            ->orderBy('id')->chunkById(200, function ($rows) use (&$n) {
                foreach ($rows as $m) {
                    $m->purge();
                    $n++;
                }
            });
        if ($n) {
            self::refreshLastMessages();
        }
        return $n;
    }

    private static function refreshLastMessages(?array $conversationIds = null): void
    {
        ChatConversation::when($conversationIds, fn ($q) => $q->whereIn('id', $conversationIds))
            ->get()->each(function (ChatConversation $c) {
                $last = $c->messages()->latest('id')->first();
                $c->update(['last_message_id' => $last?->id, 'last_message_at' => $last?->created_at]);
            });
    }

    // ---------------------------------------------------------------- endpoint

    /** Daftar percakapan + jumlah belum dibaca (dipoll widget chat). */
    public function conversations()
    {
        $user = Auth::user();
        $this->prunePeriodically();
        $this->ensureGroups($user);

        $stores = ChatAccess::storesOf($user);
        $convs = ChatConversation::query()
            ->where(function ($q) use ($user, $stores) {
                $q->where(fn ($d) => $d->where('type', 'direct')->where(fn ($x) => $x->where('user_a_id', $user->id)->orWhere('user_b_id', $user->id)))
                    ->orWhere(fn ($g) => $g->where('type', 'group')->whereIn('store_id', $stores ?: [0]));
            })
            ->get();

        $reads = ChatRead::where('user_id', $user->id)->whereIn('conversation_id', $convs->pluck('id'))
            ->pluck('last_read_message_id', 'conversation_id');
        $lastIds = $convs->pluck('last_message_id')->filter()->all();
        $lasts = ChatMessage::with('user:id,name')->whereIn('id', $lastIds ?: [0])->get()->keyBy('id');

        $rows = $convs->map(function (ChatConversation $c) use ($user, $reads, $lasts) {
            $readId = (int) ($reads[$c->id] ?? 0);
            $unread = $c->last_message_id && $c->last_message_id > $readId
                ? ChatMessage::where('conversation_id', $c->id)->where('id', '>', $readId)->where('user_id', '!=', $user->id)->count()
                : 0;
            $other = null;
            if ($c->type === 'direct') {
                $other = $this->userCard(User::withoutGlobalScopes()->find((int) $c->user_a_id === $user->id ? $c->user_b_id : $c->user_a_id));
            }
            $last = $c->last_message_id ? ($lasts[$c->last_message_id] ?? null) : null;
            return [
                'id' => $c->id,
                'type' => $c->type,
                'title' => $c->type === 'group' ? 'Grup ' . ($c->store?->name ?? 'Outlet') : ($other['name'] ?? 'Akun dihapus'),
                'store_id' => $c->store_id,
                'other' => $other,
                'unread' => $unread,
                'last_message' => $last ? [
                    'id' => $last->id,
                    'body' => $last->body,
                    'has_attachment' => (bool) $last->attachment_name,
                    'user_id' => $last->user_id,
                    'user_name' => $last->user?->name,
                    'created_at' => $last->created_at,
                ] : null,
                'last_message_at' => $c->last_message_at,
            ];
        })
            // DM tanpa pesan tidak ditampilkan; grup selalu tampil
            ->filter(fn ($r) => $r['type'] === 'group' || $r['last_message'])
            ->sortByDesc(fn ($r) => $r['last_message_at'] ? strtotime((string) $r['last_message_at']) : 0)
            ->values();

        return response()->json([
            'conversations' => $rows,
            'unread_total' => $rows->sum('unread'),
            'retention_days' => ChatMessage::RETENTION_DAYS[$user->role] ?? 7,
        ]);
    }

    /** Akun yang bisa diajak chat pribadi. */
    public function contacts()
    {
        $user = Auth::user();
        $q = User::withoutGlobalScopes()->where('id', '!=', $user->id);
        if ($user->role !== 'admin') {
            $stores = ChatAccess::storesOf($user) ?: [0];
            $ownerIds = Store::withoutGlobalScopes()->whereIn('id', $stores)->pluck('owner_id')->filter()->all();
            $q->where(fn ($w) => $w->whereIn('store_id', $stores)
                ->orWhereIn('id', $ownerIds)
                ->orWhere('role', 'admin'));
        }
        $users = $q->orderByRaw("CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 2 ELSE 1 END")->orderBy('name')
            ->limit(300)->get();
        return response()->json($users->filter(fn ($u) => ChatAccess::canDirect($user, $u))->map(fn ($u) => $this->userCard($u))->values());
    }

    /** Buka (atau buat) chat pribadi dengan seorang user. */
    public function direct(Request $request)
    {
        $user = Auth::user();
        $v = $request->validate(['user_id' => 'required|integer']);
        $other = User::withoutGlobalScopes()->findOrFail($v['user_id']);
        abort_unless(ChatAccess::canDirect($user, $other), 403, 'Chat hanya bisa dengan akun yang satu toko.');

        $shared = array_values(array_intersect(ChatAccess::storesOf($user), ChatAccess::storesOf($other)));
        $c = ChatConversation::firstOrCreate(
            ['key' => ChatConversation::directKey($user->id, $other->id)],
            ['type' => 'direct', 'user_a_id' => min($user->id, $other->id), 'user_b_id' => max($user->id, $other->id), 'store_id' => $shared[0] ?? null],
        );
        return response()->json(['id' => $c->id, 'type' => 'direct', 'title' => $other->name, 'other' => $this->userCard($other)]);
    }

    /** Pesan: ?after_id= untuk polling pesan baru, ?before_id= untuk memuat pesan lama. */
    public function messages(Request $request, int $id)
    {
        $c = $this->findAccessible($id);
        $q = ChatMessage::with('user:id,name,role')->where('conversation_id', $c->id);
        if ($after = (int) $request->query('after_id')) {
            $rows = $q->where('id', '>', $after)->orderBy('id')->limit(100)->get();
        } else {
            if ($before = (int) $request->query('before_id')) {
                $q->where('id', '<', $before);
            }
            $rows = $q->orderByDesc('id')->limit(50)->get()->reverse()->values();
        }

        $otherRead = null;
        if ($c->type === 'direct') {
            $otherId = (int) $c->user_a_id === Auth::id() ? $c->user_b_id : $c->user_a_id;
            $otherRead = (int) ChatRead::where('conversation_id', $c->id)->where('user_id', $otherId)->value('last_read_message_id');
        }
        $rows->each(fn ($m) => $m->user?->setAppends([]));
        return response()->json(['messages' => $rows, 'other_read_id' => $otherRead]);
    }

    public function send(Request $request, int $id)
    {
        $user = Auth::user();
        $c = $this->findAccessible($id);
        $request->validate([
            'body' => 'nullable|string|max:4000',
            'file' => 'nullable|file|max:' . self::MAX_FILE_KB
                . '|mimes:jpg,jpeg,png,gif,webp,heic,pdf,doc,docx,xls,xlsx,csv,ppt,pptx,txt,zip,rar,mp3,m4a,mp4,mov',
        ]);
        $body = trim((string) $request->input('body', ''));
        abort_if($body === '' && !$request->hasFile('file'), 422, 'Tulis pesan atau pilih file.');

        // Chat pribadi: pastikan masih satu toko (mis. karyawan sudah pindah outlet)
        if ($c->type === 'direct') {
            $other = User::withoutGlobalScopes()->find((int) $c->user_a_id === $user->id ? $c->user_b_id : $c->user_a_id);
            abort_unless($other && ChatAccess::canDirect($user, $other), 403, 'Akun ini sudah tidak satu toko dengan Anda.');
        }

        $data = [
            'conversation_id' => $c->id,
            'user_id' => $user->id,
            'sender_role' => ChatMessage::roleLabel($user),
            'body' => $body !== '' ? $body : null,
            'expires_at' => ChatMessage::expiryFor($user),
        ];
        if ($file = $request->file('file')) {
            $data['attachment_path'] = $file->store("chat/{$c->id}", 'local');
            $data['attachment_name'] = mb_substr($file->getClientOriginalName(), 0, 250);
            $data['attachment_mime'] = $file->getMimeType();
            $data['attachment_size'] = $file->getSize();
        }

        $msg = DB::transaction(function () use ($data, $c, $user) {
            $m = ChatMessage::create($data);
            $c->update(['last_message_id' => $m->id, 'last_message_at' => $m->created_at]);
            ChatRead::updateOrCreate(['conversation_id' => $c->id, 'user_id' => $user->id], ['last_read_message_id' => $m->id]);
            return $m;
        });

        $msg->load('user:id,name,role');
        $msg->user?->setAppends([]);
        ChatEvent::emit($c, 'message', ['message' => $msg->toArray()]);
        $this->pushNewMessage($c, $msg, $user);
        return response()->json($msg, 201);
    }

    /** Penerima pesan (selain pengirim) yang perlu dibunyikan di HP-nya. @return int[] */
    public static function pushRecipients(ChatConversation $c, int $senderId): array
    {
        if ($c->type === 'direct') {
            $ids = [(int) $c->user_a_id, (int) $c->user_b_id];
        } else {
            // Grup outlet: owner outlet + semua akun yang terdaftar di outlet itu (admin tidak ikut grup)
            $ids = User::withoutGlobalScopes()->where('store_id', $c->store_id)
                ->where('role', '!=', 'admin')->pluck('id')->map(fn ($id) => (int) $id)->all();
            if ($owner = Store::withoutGlobalScopes()->whereKey($c->store_id)->value('owner_id')) {
                $ids[] = (int) $owner;
            }
        }
        return array_values(array_diff(array_unique($ids), [$senderId]));
    }

    private function pushNewMessage(ChatConversation $c, ChatMessage $m, User $sender): void
    {
        $who = "{$sender->name} ({$m->sender_role})";
        $text = $m->body ? mb_strimwidth($m->body, 0, 140, '…') : '📎 ' . ($m->is_image ? 'Gambar' : ($m->attachment_name ?: 'Lampiran'));
        if ($c->type === 'group') {
            $store = Store::withoutGlobalScopes()->whereKey($c->store_id)->value('name') ?: 'Outlet';
            $title = "💬 Grup {$store}";
            $body = "{$who}: {$text}";
        } else {
            $title = "💬 {$who}";
            $body = $text;
        }
        WebPush::queue(self::pushRecipients($c, $sender->id), [
            'title' => $title,
            'body' => $body,
            'url' => '/?chat=' . $c->id,
            'tag' => 'chat-' . $c->id,
            'data' => ['kind' => 'chat', 'conversation_id' => $c->id, 'message_id' => $m->id],
        ]);
    }

    public function markRead(Request $request, int $id)
    {
        $c = $this->findAccessible($id);
        $upTo = (int) ($request->input('message_id') ?: $c->last_message_id);
        $read = ChatRead::firstOrNew(['conversation_id' => $c->id, 'user_id' => Auth::id()]);
        $before = (int) $read->last_read_message_id;
        $read->last_read_message_id = max($before, $upTo);
        $read->save();
        if ($c->type === 'direct' && $read->last_read_message_id > $before) {
            ChatEvent::emit($c, 'read', ['user_id' => Auth::id(), 'message_id' => $read->last_read_message_id]);
        }
        return response()->json(['ok' => true]);
    }

    /** Hapus pesan: pengirimnya sendiri atau admin. */
    public function destroyMessage(Request $request, int $id)
    {
        $user = Auth::user();
        $m = ChatMessage::findOrFail($id);
        abort_unless($m->user_id === $user->id || $user->role === 'admin', 403);
        $cid = $m->conversation_id;
        $mid = $m->id;
        $m->purge();
        self::refreshLastMessages([$cid]);
        if ($c = ChatConversation::find($cid)) {
            ChatEvent::emit($c, 'deleted', ['message_id' => $mid]);
        }
        return response()->json(['ok' => true]);
    }

    /** File lampiran (link bertanda tangan, tanpa token). */
    public function file(Request $request, int $message)
    {
        abort_unless($request->hasValidRelativeSignature(), 403, 'Link file sudah kedaluwarsa.');
        $m = ChatMessage::findOrFail($message);
        abort_unless($m->attachment_path && Storage::disk('local')->exists($m->attachment_path), 404);
        $disposition = $m->is_image ? 'inline' : 'attachment';
        return Storage::disk('local')->response($m->attachment_path, $m->attachment_name, [
            'Content-Type' => $m->attachment_mime ?: 'application/octet-stream',
            'Cache-Control' => 'private, max-age=3600',
        ], $disposition);
    }

    // ---------------------------------------------------------------- admin

    /** Admin: daftar akun beserta jumlah chat yang dikirim. */
    public function adminUsers()
    {
        abort_unless(Auth::user()->role === 'admin', 403);
        $counts = ChatMessage::select('user_id', DB::raw('COUNT(*) as total'), DB::raw('MAX(created_at) as last_at'))
            ->groupBy('user_id')->get()->keyBy('user_id');
        $users = User::withoutGlobalScopes()->whereIn('id', $counts->keys()->all() ?: [0])->orderBy('name')->get();
        return response()->json($users->map(fn ($u) => $this->userCard($u) + [
            'messages' => (int) $counts[$u->id]->total,
            'last_at' => $counts[$u->id]->last_at,
        ])->sortByDesc('messages')->values());
    }

    /** Admin: hapus semua chat yang dikirim sebuah akun. */
    public function adminPurgeUser(Request $request, int $userId)
    {
        $admin = Auth::user();
        abort_unless($admin->role === 'admin', 403);
        $target = User::withoutGlobalScopes()->findOrFail($userId);
        $n = 0;
        $cids = [];
        ChatMessage::where('user_id', $target->id)->orderBy('id')->chunkById(200, function ($rows) use (&$n, &$cids) {
            foreach ($rows as $m) {
                $cids[$m->conversation_id] = true;
                $m->purge();
                $n++;
            }
        });
        self::refreshLastMessages(array_keys($cids) ?: [0]);
        ChatConversation::whereIn('id', array_keys($cids) ?: [0])->get()
            ->each(fn ($c) => ChatEvent::emit($c, 'purged', ['user_id' => $target->id]));
        AuditLogger::log($request, 'chat.hapus_akun', "Hapus {$n} chat milik {$target->name}", 'User', $target->id, null, ['deleted' => $n], $target->store_id);
        return response()->json(['message' => "{$n} chat milik {$target->name} dihapus.", 'deleted' => $n]);
    }
}
