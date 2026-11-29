<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ChatConversation extends Model
{
    protected $fillable = ['type', 'key', 'store_id', 'user_a_id', 'user_b_id', 'last_message_id', 'last_message_at'];

    protected $casts = ['last_message_at' => 'datetime'];

    public function store()
    {
        return $this->belongsTo(Store::class)->withoutGlobalScopes();
    }

    public function messages()
    {
        return $this->hasMany(ChatMessage::class, 'conversation_id');
    }

    public function userA()
    {
        return $this->belongsTo(User::class, 'user_a_id')->withoutGlobalScopes();
    }

    public function userB()
    {
        return $this->belongsTo(User::class, 'user_b_id')->withoutGlobalScopes();
    }

    public static function directKey(int $a, int $b): string
    {
        return 'dm:' . min($a, $b) . '-' . max($a, $b);
    }
}
