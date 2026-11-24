<?php

namespace App\Models;

use App\Traits\BelongsToStore;
use Illuminate\Database\Eloquent\Model;

/**
 * Nomor antrian harian (A-001). Status:
 *   waiting   : menunggu dipanggil
 *   called    : sudah dipanggil ke loket/ruang, belum datang
 *   serving   : sedang dilayani
 *   done      : selesai
 *   skipped   : dilewati (tidak hadir saat dipanggil), bisa dikembalikan
 *   cancelled : dibatalkan
 */
class QueueTicket extends Model
{
    use BelongsToStore;

    public const ACTIVE_STATUSES = ['waiting', 'called', 'serving'];

    protected $fillable = [
        'store_id', 'queue_service_id', 'queue_date', 'number', 'code',
        'customer_name', 'customer_phone', 'member_id', 'notes', 'status', 'counter',
        'call_count', 'created_by', 'called_by', 'called_at', 'served_at', 'done_at',
        'transferred_from_id', 'order_id',
    ];

    protected $casts = [
        'queue_date' => 'date:Y-m-d',
        'number' => 'integer',
        'call_count' => 'integer',
        'called_at' => 'datetime',
        'served_at' => 'datetime',
        'done_at' => 'datetime',
    ];

    public function service()
    {
        return $this->belongsTo(QueueService::class, 'queue_service_id');
    }

    public function transferredFrom()
    {
        return $this->belongsTo(QueueTicket::class, 'transferred_from_id');
    }

    public static function formatCode(string $prefix, int $number): string
    {
        return strtoupper($prefix) . '-' . str_pad((string) $number, 3, '0', STR_PAD_LEFT);
    }
}
