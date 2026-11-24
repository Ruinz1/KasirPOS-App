<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use App\Models\Store;

use Illuminate\Support\Facades\Storage;

class StoreController extends Controller
{
    /**
     * Get the current user's store details
     */
    public function show(Request $request) {
        $user = $request->user();
        if ($user->store_id) {
            return Store::withCount('users')->with('owner')->findOrFail($user->store_id);
        }
        return response()->json(['message' => 'No store associated'], 404);
    }

    /**
     * Create a new store (and set current user as owner)
     */
    /**
     * Daftar jenis usaha + modul bawaannya (untuk pemilih jenis usaha).
     */
    public function businessTypes()
    {
        return response()->json(Store::businessTypeOptions());
    }

    public function store(Request $request) {
        $request->validate([
            'name' => 'required|string|max:255',
            'business_type' => ['nullable', \Illuminate\Validation\Rule::in(Store::businessTypeKeys())],
            'location' => 'nullable|string',
            'image' => 'nullable|image|max:2048', // 2MB Max
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
            'delivery_base_fee' => 'nullable|integer|min:0',
            'delivery_fee_per_km' => 'nullable|integer|min:0',
            'delivery_max_km' => 'nullable|integer|min:0',
            'parking_fee_motor' => 'nullable|integer|min:0',
            'parking_fee_mobil' => 'nullable|integer|min:0',
            'tax_enabled' => 'nullable|boolean',
            'tax_percentage' => 'nullable|numeric|min:0|max:100',
            'tax_name' => 'nullable|string|max:50',
            'tax_inclusive' => 'nullable|boolean',
        ]);

        $user = $request->user();

        if (!$user->isOwner()) {
            return response()->json(['message' => 'Hanya owner yang dapat membuat toko'], 403);
        }

        if ($user->ownedStore()->exists()) {
             return response()->json(['message' => 'Anda sudah punya toko. Tambah cabang lewat menu Outlet.'], 400);
        }

        $imagePath = null;
        if ($request->hasFile('image')) {
            $imagePath = $request->file('image')->store('stores', 'public');
        }

        $businessType = $request->input('business_type') ?: 'fnb';

        $store = Store::create([
            'name' => $request->name,
            'business_type' => $businessType,
            'queue_enabled' => Store::BUSINESS_TYPES[$businessType]['queue_default'],
            'location' => $request->location,
            'owner_id' => $user->id,
            'image' => $imagePath,
            'latitude' => $request->latitude,
            'longitude' => $request->longitude,
            'delivery_base_fee' => $request->delivery_base_fee ?? 0,
            'delivery_fee_per_km' => $request->delivery_fee_per_km ?? 2000,
            'delivery_max_km' => $request->delivery_max_km,
            'parking_fee_motor' => $request->parking_fee_motor ?? 2000,
            'parking_fee_mobil' => $request->parking_fee_mobil ?? 3000,
            'tax_enabled' => $request->boolean('tax_enabled'),
            'tax_percentage' => $request->tax_percentage ?? 0,
            'tax_name' => $request->tax_name ?: 'Pajak',
            'tax_inclusive' => $request->boolean('tax_inclusive'),
        ]);

        $user->store_id = $store->id;
        $user->save();

        \App\Models\StoreRole::ensureDefaultsFor($user->id);

        return response()->json($store, 201);
    }
    
    /**
     * Update store details
     */
    /**
     * Atur modul usaha outlet aktif (halaman Modul Usaha). Hanya owner.
     * Body: { features: {key: bool}, queue_enabled?: bool, reset?: bool }
     * Yang disimpan hanya modul yang berbeda dari bawaan jenis usaha, jadi
     * "reset" = kembali ke rekomendasi jenis usaha.
     */
    public function updateModules(Request $request)
    {
        $user = $request->user();
        abort_unless($user->isOwner(), 403, 'Hanya owner yang dapat mengatur modul usaha.');
        abort_if($user->isAllStoresMode() || !$user->store_id, 422, 'Pilih salah satu outlet terlebih dahulu.');

        $validated = $request->validate([
            'features' => 'nullable|array',
            'queue_enabled' => 'nullable|boolean',
            'reset' => 'nullable|boolean',
        ]);

        $store = Store::findOrFail($user->store_id);
        $config = $store->businessConfig();
        $before = $store->features;

        if ($request->boolean('reset')) {
            $store->feature_overrides = null;
            $store->queue_enabled = $config['queue_default'];
        } else {
            $overrides = [];
            $wanted = array_merge($before, (array) ($validated['features'] ?? []));
            foreach (Store::FEATURE_KEYS as $key) {
                $on = filter_var($wanted[$key] ?? false, FILTER_VALIDATE_BOOLEAN);
                if ($on !== (bool) ($config['features'][$key] ?? false)) {
                    $overrides[$key] = $on;
                }
            }
            $store->feature_overrides = $overrides ?: null;
            if (array_key_exists('queue_enabled', $validated) && $validated['queue_enabled'] !== null) {
                $store->queue_enabled = (bool) $validated['queue_enabled'];
            }
        }
        $store->save();

        $after = $store->fresh()->features;
        $changed = collect($after)->filter(fn ($v, $k) => ($before[$k] ?? null) !== $v)
            ->map(fn ($v, $k) => ($v ? '+' : '-') . $k)->values()->implode(', ');
        if ($changed) {
            \App\Services\AuditLogger::log($request, 'store.modul', "Ubah modul usaha: {$changed}", 'Store', $store->id, $before, $after, $store->id);
        }

        return response()->json($store->fresh());
    }

    public function update(Request $request) {
        $user = $request->user();
         if (!$user->store_id) {
            return response()->json(['message' => 'No store found'], 404);
        }
        
        if (!$user->isOwner() && !$user->hasPermission('manage_store') && !$user->hasPermission('manage_capital')) {
             return response()->json(['message' => 'Unauthorized'], 403);
        }

        if ($user->isAllStoresMode()) {
            return response()->json(['message' => 'Anda sedang di mode "Semua Outlet". Pilih salah satu outlet untuk mengubah pengaturannya.'], 422);
        }

        $store = Store::findOrFail($user->store_id);

        $request->validate([
            'name' => 'required|string|max:255',
            'business_type' => ['nullable', \Illuminate\Validation\Rule::in(Store::businessTypeKeys())],
            'feature_overrides' => 'nullable',
            'location' => 'nullable|string',
            'image' => 'nullable|image|max:2048',
            'latitude' => 'nullable|numeric|between:-90,90',
            'longitude' => 'nullable|numeric|between:-180,180',
            'delivery_base_fee' => 'nullable|integer|min:0',
            'delivery_fee_per_km' => 'nullable|integer|min:0',
            'delivery_max_km' => 'nullable|integer|min:0',
            'parking_fee_motor' => 'nullable|integer|min:0',
            'parking_fee_mobil' => 'nullable|integer|min:0',
            'queue_enabled' => 'nullable|boolean',
            'parking_checkout_enabled' => 'nullable|boolean',
            'daily_target' => 'nullable|integer|min:0',
            'tax_enabled' => 'nullable|boolean',
            'tax_percentage' => 'nullable|numeric|min:0|max:100',
            'tax_name' => 'nullable|string|max:50',
            'tax_inclusive' => 'nullable|boolean',
        ]);

        $data = $request->only(
            'name', 'location',
            'latitude', 'longitude',
            'delivery_base_fee', 'delivery_fee_per_km', 'delivery_max_km',
            'parking_fee_motor', 'parking_fee_mobil',
            'daily_target'
        );

        if ($request->has('tax_percentage')) {
            $data['tax_percentage'] = (float)$request->tax_percentage;
        }
        if ($request->has('tax_name')) {
            $data['tax_name'] = $request->tax_name ?: 'Pajak';
        }
        if ($request->has('tax_enabled')) {
            $data['tax_enabled'] = $request->boolean('tax_enabled');
        }
        if ($request->has('tax_inclusive')) {
            $data['tax_inclusive'] = $request->boolean('tax_inclusive');
        }

        if ($request->has('queue_enabled')) {
            $data['queue_enabled'] = $request->boolean('queue_enabled');
        }
        if ($request->has('parking_checkout_enabled')) {
            $data['parking_checkout_enabled'] = $request->boolean('parking_checkout_enabled');
        }

        // Jenis usaha & modul hanya boleh diubah owner.
        if ($user->isOwner()) {
            if ($request->filled('business_type')) {
                $data['business_type'] = $request->input('business_type');
            }
            if ($request->has('feature_overrides')) {
                // Dikirim sebagai JSON string (form multipart) atau array.
                $raw = $request->input('feature_overrides');
                $overrides = is_string($raw) ? json_decode($raw, true) : $raw;
                $clean = [];
                foreach ((array) ($overrides ?? []) as $key => $value) {
                    if (in_array($key, Store::FEATURE_KEYS, true)) {
                        $clean[$key] = filter_var($value, FILTER_VALIDATE_BOOLEAN);
                    }
                }
                $data['feature_overrides'] = $clean ?: null;
            }
        }

        if ($request->hasFile('image')) {
            // Delete old image if exists
            if ($store->image) {
                Storage::disk('public')->delete($store->image);
            }
            $data['image'] = $request->file('image')->store('stores', 'public');
        }
        
        $store->update($data);
        
        return response()->json($store);
    }

    /**
     * Hitung estimasi ongkir berdasarkan koordinat pelanggan.
     * POST /api/delivery/calculate
     * Body: { customer_lat, customer_lng }
     */
    public function calculateDeliveryFee(Request $request)
    {
        $validated = $request->validate([
            'customer_lat' => 'required|numeric|between:-90,90',
            'customer_lng' => 'required|numeric|between:-180,180',
        ]);

        $user = $request->user();
        if (!$user->store_id) {
            return response()->json(['message' => 'Toko belum dikonfigurasi'], 404);
        }

        $store = Store::findOrFail($user->store_id);

        if (!$store->latitude || !$store->longitude) {
            return response()->json([
                'message' => 'Koordinat toko belum diset. Silakan set di halaman Profil Toko.',
                'needs_store_location' => true,
            ], 422);
        }

        $distanceKm = $store->calculateDistance(
            (float)$validated['customer_lat'],
            (float)$validated['customer_lng']
        );

        // Cek batas jarak maksimum
        if ($store->delivery_max_km && $distanceKm > $store->delivery_max_km) {
            return response()->json([
                'message' => "Jarak {$distanceKm} km melebihi batas pengiriman ({$store->delivery_max_km} km)",
                'distance_km' => $distanceKm,
                'exceeds_max' => true,
            ], 422);
        }

        $fee = $store->calculateDeliveryFee($distanceKm);

        return response()->json([
            'distance_km' => $distanceKm,
            'delivery_fee' => $fee,
            'base_fee' => $store->delivery_base_fee ?? 0,
            'fee_per_km' => $store->delivery_fee_per_km ?? 2000,
            'store_lat' => $store->latitude,
            'store_lng' => $store->longitude,
            'exceeds_max' => false,
        ]);
    }
}
