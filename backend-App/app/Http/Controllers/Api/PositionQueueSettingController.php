<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\PositionQueueSetting;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Kelola visibilitas antrian per jabatan karyawan: jabatan mana hanya melihat
 * kategori dapur tertentu, dan/atau dibatasi ke pesanan yang dia input sendiri.
 * Dikelola Owner dari halaman Kelola Kategori Dapur.
 */
class PositionQueueSettingController extends Controller
{
    private function resolveStoreId(Request $request): ?int
    {
        $user = $request->user();

        if ($user->role === 'admin' && $request->filled('store_id')) {
            return (int) $request->input('store_id');
        }

        return $user->store_id ? (int) $user->store_id : null;
    }

    /**
     * Daftar semua jabatan yang pernah dipakai karyawan di toko ini, digabung
     * dengan setelan antrian yang sudah ada (kalau ada). Jabatan tanpa setelan
     * tetap ditampilkan dengan kategori kosong & restrict=false (default: lihat semua).
     */
    public function index(Request $request)
    {
        $storeId = $this->resolveStoreId($request);
        if (!$storeId) {
            return response()->json([]);
        }

        // Kumpulkan nama jabatan unik dari seluruh karyawan toko (positions = JSON array).
        $positionNames = User::withoutGlobalScope('store')
            ->where('store_id', $storeId)
            ->where('role', 'karyawan')
            ->whereNotNull('positions')
            ->pluck('positions')
            ->flatMap(fn ($positions) => is_array($positions) ? $positions : [])
            ->unique()
            ->sort()
            ->values();

        $settings = PositionQueueSetting::withoutGlobalScope('store')
            ->where('store_id', $storeId)
            ->with('kitchenCategories')
            ->get()
            ->keyBy('position_name');

        $result = $positionNames->map(function ($name) use ($settings) {
            $setting = $settings->get($name);
            return [
                'position_name' => $name,
                'restrict_to_own_orders' => $setting ? $setting->restrict_to_own_orders : false,
                'kitchen_category_ids' => $setting
                    ? $setting->kitchenCategories->pluck('id')->values()
                    : [],
            ];
        });

        // Jabatan yang sudah punya setelan tapi kebetulan sudah tidak dipakai
        // karyawan manapun (mis. karyawannya dihapus) tetap ditampilkan supaya
        // Owner bisa lihat & menghapus setelan yang sudah tidak relevan.
        $orphaned = $settings->keys()->diff($positionNames)->map(function ($name) use ($settings) {
            $setting = $settings->get($name);
            return [
                'position_name' => $name,
                'restrict_to_own_orders' => $setting->restrict_to_own_orders,
                'kitchen_category_ids' => $setting->kitchenCategories->pluck('id')->values(),
            ];
        });

        return response()->json($result->concat($orphaned)->sortBy('position_name')->values());
    }

    /**
     * Simpan/perbarui setelan untuk satu jabatan (upsert by position_name).
     */
    public function upsert(Request $request)
    {
        if (!$request->user()->hasPermission('manage_menu') && $request->user()->role !== 'owner') {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $storeId = $this->resolveStoreId($request);
        if (!$storeId) {
            return response()->json(['message' => 'Toko belum dikonfigurasi'], 422);
        }

        $validated = $request->validate([
            'position_name' => 'required|string|max:255',
            'restrict_to_own_orders' => 'nullable|boolean',
            'kitchen_category_ids' => 'nullable|array',
            'kitchen_category_ids.*' => 'integer|exists:kitchen_categories,id',
        ]);

        DB::beginTransaction();
        try {
            $setting = PositionQueueSetting::withoutGlobalScope('store')->updateOrCreate(
                ['store_id' => $storeId, 'position_name' => $validated['position_name']],
                ['restrict_to_own_orders' => $request->boolean('restrict_to_own_orders')]
            );

            // Kategori dapur harus milik toko yang sama, jangan sampai Owner satu
            // toko bisa menautkan kategori milik toko lain lewat ID tebakan.
            $categoryIds = collect($validated['kitchen_category_ids'] ?? [])
                ->filter(function ($id) use ($storeId) {
                    return DB::table('kitchen_categories')
                        ->where('id', $id)->where('store_id', $storeId)->exists();
                })
                ->values();

            $setting->kitchenCategories()->sync($categoryIds);

            DB::commit();

            return response()->json($setting->load('kitchenCategories'));
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['message' => 'Gagal menyimpan setelan', 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Cakupan antrian efektif untuk user yang sedang login — hasil gabungan dari
     * SEMUA jabatan yang dia pegang (mis. karyawan dengan 2 jabatan "Koki Bakso"
     * dan "Pramusaji" akan melihat gabungan keduanya).
     *
     * Dipakai frontend untuk memfilter papan antrian. Owner/Admin selalu dapat
     * scope 'all' karena tidak pernah dibatasi.
     *
     * Bentuk respons:
     *   { scope: 'all' }
     *   { scope: 'filtered', kitchen_category_ids: [1,2], restrict_to_own_orders: true }
     */
    public function myScope(Request $request)
    {
        $user = $request->user();

        if (in_array($user->role, ['admin', 'owner'])) {
            return response()->json(['scope' => 'all']);
        }

        $positions = is_array($user->positions) ? $user->positions : [];

        if (empty($positions) || !$user->store_id) {
            return response()->json(['scope' => 'all']);
        }

        $settings = PositionQueueSetting::withoutGlobalScope('store')
            ->where('store_id', $user->store_id)
            ->whereIn('position_name', $positions)
            ->with('kitchenCategories:id')
            ->get();

        // Tidak ada satupun jabatannya yang diatur -> default lihat semua (aman).
        if ($settings->isEmpty()) {
            return response()->json(['scope' => 'all']);
        }

        // Gabungkan kategori dari semua jabatan yang dia pegang (union), dan
        // restrict_to_own_orders aktif kalau SALAH SATU jabatannya mengaktifkannya.
        $categoryIds = $settings->flatMap(fn ($s) => $s->kitchenCategories->pluck('id'))
            ->unique()->values();
        $restrictToOwn = $settings->contains('restrict_to_own_orders', true);

        // Jabatan yang memang tidak diatur sama sekali tidak ikut membatasi apa pun,
        // tapi kalau SEMUA jabatannya diatur dan ternyata tidak ada kategori maupun
        // restrict yang aktif, itu artinya sengaja dikosongkan -> tetap 'all'.
        if ($categoryIds->isEmpty() && !$restrictToOwn) {
            return response()->json(['scope' => 'all']);
        }

        return response()->json([
            'scope' => 'filtered',
            'kitchen_category_ids' => $categoryIds,
            'restrict_to_own_orders' => $restrictToOwn,
        ]);
    }

    /**
     * Hapus setelan satu jabatan (kembali ke default: lihat semua pesanan).
     */
    public function destroy(Request $request, $id)
    {
        if (!$request->user()->hasPermission('manage_menu') && $request->user()->role !== 'owner') {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $setting = PositionQueueSetting::withoutGlobalScope('store')->findOrFail($id);

        $user = $request->user();
        if ($user->role !== 'admin' && (int) $user->store_id !== (int) $setting->store_id) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $setting->delete();

        return response()->json(['message' => 'Setelan jabatan dihapus']);
    }
}
