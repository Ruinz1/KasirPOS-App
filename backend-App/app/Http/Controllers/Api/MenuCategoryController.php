<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MenuCategory;
use App\Models\MenuItem;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

/**
 * Urutan & gambar kategori menu serta urutan & foto menu di kasir.
 */
class MenuCategoryController extends Controller
{
    /**
     * Kategori menu outlet, terurut, beserta jumlah menunya.
     */
    public function index(Request $request)
    {
        $storeId = $this->storeId($request);
        if (!$storeId) {
            return response()->json([]);
        }
        MenuCategory::syncForStore($storeId);

        $counts = MenuItem::withoutGlobalScope('store')->where('store_id', $storeId)
            ->groupBy('category')->select('category', DB::raw('COUNT(*) as total'))
            ->pluck('total', 'category');

        $categories = MenuCategory::withoutGlobalScope('store')->where('store_id', $storeId)
            ->orderBy('sort_order')->orderBy('name')->get()
            ->map(fn (MenuCategory $c) => $c->toArray() + ['items_count' => (int) ($counts[$c->name] ?? 0)]);

        return response()->json($categories);
    }

    /** Body: { ids: [3, 1, 2] } — urutan baru kategori. */
    public function reorder(Request $request)
    {
        $this->authorizeManage($request);
        $storeId = $this->storeId($request);
        $ids = $request->validate(['ids' => 'required|array', 'ids.*' => 'integer'])['ids'];

        DB::transaction(function () use ($ids, $storeId) {
            foreach (array_values($ids) as $position => $id) {
                MenuCategory::withoutGlobalScope('store')->where('store_id', $storeId)->whereKey($id)
                    ->update(['sort_order' => $position]);
            }
        });

        return $this->index($request);
    }

    /**
     * Ganti nama kategori (menu di kategori tsb ikut pindah).
     */
    public function update(Request $request, int $id)
    {
        $this->authorizeManage($request);
        $storeId = $this->storeId($request);
        $category = MenuCategory::withoutGlobalScope('store')->where('store_id', $storeId)->findOrFail($id);

        $name = trim($request->validate([
            'name' => ['required', 'string', 'max:100', Rule::unique('menu_categories', 'name')->where('store_id', $storeId)->ignore($category->id)],
        ])['name']);

        DB::transaction(function () use ($category, $name, $storeId) {
            MenuItem::withoutGlobalScope('store')->where('store_id', $storeId)->where('category', $category->name)
                ->update(['category' => $name]);
            $category->update(['name' => $name]);
        });

        return response()->json($category->fresh());
    }

    /** Upload gambar kategori (multipart: image). */
    public function uploadImage(Request $request, int $id)
    {
        $this->authorizeManage($request);
        $category = MenuCategory::withoutGlobalScope('store')->where('store_id', $this->storeId($request))->findOrFail($id);
        $request->validate(['image' => 'required|image|max:2048']);

        if ($category->image) {
            Storage::disk('public')->delete($category->image);
        }
        $category->update(['image' => $request->file('image')->store('menu-categories', 'public')]);

        return response()->json($category);
    }

    public function deleteImage(Request $request, int $id)
    {
        $this->authorizeManage($request);
        $category = MenuCategory::withoutGlobalScope('store')->where('store_id', $this->storeId($request))->findOrFail($id);
        if ($category->image) {
            Storage::disk('public')->delete($category->image);
        }
        $category->update(['image' => null]);

        return response()->json($category);
    }

    // ── Menu ────────────────────────────────────────────────────────────────

    /** Body: { ids: [...] } — urutan baru menu di dalam satu kategori. */
    public function reorderItems(Request $request)
    {
        $this->authorizeManage($request);
        $ids = $request->validate(['ids' => 'required|array', 'ids.*' => 'integer'])['ids'];

        DB::transaction(function () use ($ids) {
            foreach (array_values($ids) as $position => $id) {
                // Global scope outlet memastikan hanya menu milik outlet ini yang terubah.
                MenuItem::whereKey($id)->update(['sort_order' => $position]);
            }
        });

        return response()->json(['message' => 'Urutan menu disimpan']);
    }

    /** Upload foto menu (multipart: image). */
    public function uploadItemImage(Request $request, MenuItem $menuItem)
    {
        $this->authorizeManage($request);
        $request->validate(['image' => 'required|image|max:2048']);

        $this->deleteStoredImage($menuItem->image);
        $menuItem->update(['image' => $request->file('image')->store('menu', 'public')]);

        return response()->json(['id' => $menuItem->id, 'image' => $menuItem->image]);
    }

    public function deleteItemImage(Request $request, MenuItem $menuItem)
    {
        $this->authorizeManage($request);
        $this->deleteStoredImage($menuItem->image);
        $menuItem->update(['image' => null]);

        return response()->json(['id' => $menuItem->id, 'image' => null]);
    }

    private function deleteStoredImage(?string $path): void
    {
        // Hanya hapus file yang memang disimpan aplikasi (bukan URL / data lama).
        if ($path && !str_starts_with($path, 'http') && !str_starts_with($path, 'data:')) {
            Storage::disk('public')->delete($path);
        }
    }

    private function storeId(Request $request): ?int
    {
        $user = $request->user();
        if ($user->isAdmin()) {
            return $request->filled('store_id') ? (int) $request->input('store_id') : null;
        }
        return $user->store_id ? (int) $user->store_id : null;
    }

    private function authorizeManage(Request $request): void
    {
        $user = $request->user();
        abort_unless($user->hasPermission('manage_menu') || $user->isAdmin(), 403, 'Tidak punya akses mengatur menu.');
        abort_if($user->isAllStoresMode(), 422, 'Pilih salah satu outlet untuk mengatur urutan menu.');
    }
}
