<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class ParkingTicket extends Model
{
    use HasFactory;

    protected $fillable = [
        'ticket_number',
        'store_id',
        'order_id',
        'table_id',
        'vehicle_type',
        'is_ojol',
        'plate_number',
        'fee',
        'status',
        'checked_in_by',
        'checked_out_by',
        'checked_out_at',
    ];

    protected $casts = [
        'fee' => 'integer',
        'is_ojol' => 'boolean',
        'checked_out_at' => 'datetime',
    ];

    /**
     * Terbitkan karcis baru. Dipakai halaman Parkir dan kasir (parkir ikut bon).
     * Nomor urut reset tiap hari per toko. Ojol (Grab/Gojek) tercatat tapi gratis.
     *
     * @param array{vehicle_type:string, is_ojol?:bool, plate_number?:?string, order_id?:?int, table_id?:?int} $data
     */
    public static function issue(Store $store, int $userId, array $data): self
    {
        $todayCount = static::where('store_id', $store->id)
            ->whereDate('created_at', now()->toDateString())
            ->lockForUpdate()
            ->count();

        $isOjol = !empty($data['is_ojol']);
        $checkoutEnabled = $store->parking_checkout_enabled ?? true;

        return static::create([
            'ticket_number' => str_pad((string) ($todayCount + 1), 4, '0', STR_PAD_LEFT),
            'store_id' => $store->id,
            'order_id' => $data['order_id'] ?? null,
            'table_id' => $data['table_id'] ?? null,
            'vehicle_type' => $isOjol ? 'motor' : $data['vehicle_type'],
            'is_ojol' => $isOjol,
            'plate_number' => !empty($data['plate_number']) ? strtoupper(trim($data['plate_number'])) : null,
            'fee' => $isOjol ? 0 : $store->parkingFeeFor($data['vehicle_type']),
            // Jika toko tidak memakai proses jam keluar, karcis langsung selesai saat dicetak
            'status' => $checkoutEnabled ? 'active' : 'checked_out',
            'checked_in_by' => $userId,
            'checked_out_by' => $checkoutEnabled ? null : $userId,
            'checked_out_at' => $checkoutEnabled ? null : now(),
        ]);
    }

    public function store()
    {
        return $this->belongsTo(Store::class);
    }

    public function order()
    {
        return $this->belongsTo(Order::class);
    }

    public function table()
    {
        return $this->belongsTo(Table::class);
    }

    public function checkedInBy()
    {
        return $this->belongsTo(User::class, 'checked_in_by');
    }

    public function checkedOutBy()
    {
        return $this->belongsTo(User::class, 'checked_out_by');
    }
}
