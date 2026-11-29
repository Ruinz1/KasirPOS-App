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

    public function store()
    {
        return $this->belongsTo(Store::class);
    }
}
