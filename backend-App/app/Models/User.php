<?php

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;

use App\Traits\BelongsToStore;

class User extends Authenticatable
{
    /** @use HasFactory<\Database\Factories\UserFactory> */
    use HasApiTokens, HasFactory, Notifiable, BelongsToStore;
    
    /**
     * Get the store owned by the user.
     */
    public function ownedStore()
    {
        return $this->hasOne(Store::class, 'owner_id');
    }

    /**
     * Semua outlet / cabang milik owner.
     */
    public function ownedStores()
    {
        return $this->hasMany(Store::class, 'owner_id');
    }

    /**
     * Cache per-request agar global scope tidak query berulang.
     * @var array<string, mixed>
     */
    protected static array $outletCache = [];

    public static function flushOutletCache(): void
    {
        static::$outletCache = [];
    }

    /**
     * Owner sedang berada di mode "Semua Outlet" (gabungan).
     */
    public function isAllStoresMode(): bool
    {
        return $this->role === 'owner' && (bool) $this->view_all_stores;
    }

    /**
     * ID semua outlet yang boleh diakses user ini.
     * Owner: semua outlet miliknya. Lainnya: outlet tempat ia bekerja.
     *
     * @return int[]
     */
    public function accessibleStoreIds(): array
    {
        if ($this->role === 'owner') {
            $key = 'owned:' . $this->id;
            if (!array_key_exists($key, static::$outletCache)) {
                static::$outletCache[$key] = Store::where('owner_id', $this->id)
                    ->pluck('id')->map(fn ($id) => (int) $id)->all();
            }
            $ids = static::$outletCache[$key];
            if ($this->store_id && !in_array((int) $this->store_id, $ids, true)) {
                $ids[] = (int) $this->store_id;
            }
            return $ids;
        }

        return $this->store_id ? [(int) $this->store_id] : [];
    }

    /**
     * ID outlet yang datanya sedang ditampilkan:
     * mode Semua Outlet -> semua outlet owner, selain itu -> outlet aktif saja.
     *
     * @return int[]
     */
    public function scopedStoreIds(): array
    {
        if ($this->isAllStoresMode()) {
            return $this->accessibleStoreIds();
        }
        return $this->store_id ? [(int) $this->store_id] : [];
    }

    /**
     * ID owner pemilik usaha tempat user ini berada (untuk stok bersama).
     */
    public function businessOwnerId(): ?int
    {
        if ($this->role === 'owner') {
            return (int) $this->id;
        }
        if (!$this->store_id) {
            return null;
        }
        $key = 'store-owner:' . $this->store_id;
        if (!array_key_exists($key, static::$outletCache)) {
            $ownerId = Store::whereKey($this->store_id)->value('owner_id');
            static::$outletCache[$key] = $ownerId ? (int) $ownerId : null;
        }
        return static::$outletCache[$key];
    }

    /**
     * The attributes that are mass assignable.
     *
     * @var list<string>
     */
    protected $fillable = [
        'name',
        'email',
        'password',
        'role',
        'positions',
        'salary_type',
        'base_salary',
        'bonus',
        'store_id',
        'view_all_stores',
        'store_role_id',
    ];

    /**
     * The attributes that should be hidden for serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'password',
        'remember_token',
    ];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'positions' => 'array',
            'base_salary' => 'decimal:2',
            'bonus' => 'decimal:2',
            'view_all_stores' => 'boolean',
        ];
    }

    /**
     * Get orders created by this user (kasir)
     */
    public function orders()
    {
        return $this->hasMany(\App\Models\Order::class);
    }

    /**
     * Get capital records created by this user (owner)
     */
    public function capitalRecords()
    {
        return $this->hasMany(\App\Models\CapitalRecord::class);
    }

    /**
     * Calculate monthly salary based on salary type
     */
    public function calculateMonthlySalary(?int $month = null, ?int $year = null): float
    {
        if ($this->salary_type === 'manual') {
            return $this->base_salary + $this->bonus;
        }

        // Auto calculation: 50,000 × calendar days in month
        $month = $month ?? now()->month;
        $year = $year ?? now()->year;
        $daysInMonth = cal_days_in_month(CAL_GREGORIAN, $month, $year);
        
        return ($daysInMonth * 50000) + $this->bonus;
    }

    /**
     * Check if user is owner
     */
    public function isOwner(): bool
    {
        return $this->role === 'owner';
    }

    /**
     * Check if user is admin
     */
    public function isAdmin(): bool
    {
        return $this->role === 'admin';
    }

    /**
     * Check if user is kasir
     */
    public function isKasir(): bool
    {
        return $this->role === 'kasir';
    }

    /**
     * Check if user can edit (admin or owner)
     */
    public function canEdit(): bool
    {
        return in_array($this->role, ['admin', 'owner']);
    }

    /**
     * The accessors to append to the model's array form.
     *
     * @var array
     */
    protected $appends = ['permissions'];

    /** Cache izin per instance agar tidak query berulang saat serialisasi. */
    protected ?array $resolvedPermissions = null;

    /**
     * Role usaha (buatan owner) yang dipegang karyawan ini.
     */
    public function storeRole()
    {
        return $this->belongsTo(StoreRole::class, 'store_role_id');
    }

    /**
     * Izin efektif user:
     *  - owner    : semua izin (pemilik usaha).
     *  - karyawan : izin dari role usaha (store_role) bila ada, selain itu
     *               izin bawaan sistem untuk role 'karyawan'.
     *  - admin    : izin bawaan sistem untuk role 'admin'.
     */
    public function getPermissionsAttribute()
    {
        if ($this->resolvedPermissions !== null) {
            return $this->resolvedPermissions;
        }

        if ($this->isOwner()) {
            return $this->resolvedPermissions = \App\Support\PermissionCatalog::keys();
        }

        if ($this->role === 'karyawan' && $this->store_role_id) {
            // Query langsung: relasi storeRole sering dimuat sebagian (id,name saja)
            // untuk tampilan, sehingga kolom permissions bisa tidak ikut terbaca.
            $storeRole = StoreRole::whereKey($this->store_role_id)->first(['id', 'permissions']);
            if ($storeRole) {
                return $this->resolvedPermissions = \App\Support\PermissionCatalog::sanitize($storeRole->permissions ?? []);
            }
        }

        return $this->resolvedPermissions = \App\Models\RolePermission::where('role', $this->role)
            ->pluck('permission')
            ->toArray();
    }

    /**
     * Reset cache izin (mis. setelah role diganti).
     */
    public function refreshPermissions(): void
    {
        $this->resolvedPermissions = null;
        $this->unsetRelation('storeRole');
    }

    /**
     * Check if user has a specific permission
     */
    public function hasPermission(string $permission): bool
    {
        // Owner has full access
        if ($this->isOwner()) {
            return true;
        }

        return in_array($permission, $this->permissions);
    }

    /**
     * Check if user has a specific position
     */
    public function hasPosition(string $position): bool
    {
        if (!is_array($this->positions)) {
            return false;
        }

        return in_array($position, $this->positions);
    }
}
