<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class OrderItem extends Model
{
    protected $fillable = [
        'order_id',
        'menu_item_id',
        'quantity',
        'price',
        'promo_id',
        'promo_name',
        'original_price',
        'note',
        'is_takeaway',
        'is_addon',
        'batch_id',
        'variant_stock_deduction',
        'ingredient_deductions',
    ];

    protected $casts = [
        'price' => 'decimal:2',
        'original_price' => 'decimal:2',
        'is_takeaway' => 'boolean',
        'is_addon' => 'boolean',
        'variant_stock_deduction' => 'float',
        'ingredient_deductions' => 'array',
    ];

    /**
     * Get the order
     */
    public function order(): BelongsTo
    {
        return $this->belongsTo(Order::class);
    }

    /**
     * Get the menu item
     */
    public function menuItem(): BelongsTo
    {
        return $this->belongsTo(MenuItem::class);
    }

    /**
     * Batch tambahan (null = pesanan awal / batch 0)
     */
    public function batch(): BelongsTo
    {
        return $this->belongsTo(OrderItemBatch::class, 'batch_id');
    }
}
