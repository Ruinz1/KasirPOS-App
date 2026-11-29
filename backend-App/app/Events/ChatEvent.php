<?php

namespace App\Events;

use App\Models\ChatConversation;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

/**
 * Event chat realtime (lewat Reverb), dikirim langsung tanpa queue.
 *  - message : pesan baru (payload: message)
 *  - deleted : pesan dihapus (payload: message_id)
 *  - read    : lawan bicara sudah membaca sampai message_id (chat pribadi)
 *
 * Grup outlet  -> channel private-chat.store.{storeId}
 * Chat pribadi -> channel private-chat.user.{userId} milik kedua peserta
 */
class ChatEvent implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets;

    public function __construct(
        public ChatConversation $conversation,
        public string $kind,
        public array $payload = [],
    ) {
    }

    public function broadcastOn(): array
    {
        if ($this->conversation->type === 'group') {
            return [new PrivateChannel('chat.store.' . $this->conversation->store_id)];
        }
        return [
            new PrivateChannel('chat.user.' . $this->conversation->user_a_id),
            new PrivateChannel('chat.user.' . $this->conversation->user_b_id),
        ];
    }

    public function broadcastAs(): string
    {
        return 'chat';
    }

    public function broadcastWith(): array
    {
        return ['kind' => $this->kind, 'conversation_id' => $this->conversation->id] + $this->payload;
    }

    /**
     * Kirim event; bila server Reverb mati, chat tetap jalan (klien memakai polling).
     */
    public static function emit(ChatConversation $conversation, string $kind, array $payload = []): void
    {
        try {
            broadcast(new self($conversation, $kind, $payload))->toOthers();
        } catch (\Throwable $e) {
            report_if(config('app.debug'), $e);
        }
    }
}
