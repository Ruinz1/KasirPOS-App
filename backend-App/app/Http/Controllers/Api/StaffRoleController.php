<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\StoreRole;
use App\Models\User;
use App\Services\AuditLogger;
use App\Support\PermissionCatalog;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Role & hak akses karyawan yang diatur sendiri oleh owner.
 * Satu set role berlaku untuk semua outlet milik owner.
 */
class StaffRoleController extends Controller
{
    /**
     * Daftar role usaha + katalog izin.
     * Owner: kelola. Karyawan dengan manage_employees: hanya melihat
     * (agar bisa tampil di form karyawan), tapi tidak bisa mengubah.
     */
    public function index(Request $request)
    {
        $user = $request->user();
        if (!$user->isOwner() && !$user->hasPermission('manage_employees') && !$user->hasPermission('view_employees')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $ownerId = $user->businessOwnerId();
        if (!$ownerId) {
            return response()->json(['roles' => [], 'available_permissions' => PermissionCatalog::PERMISSIONS, 'can_manage' => false]);
        }

        if ($user->isOwner()) {
            StoreRole::ensureDefaultsFor($ownerId);
        }

        $roles = StoreRole::where('owner_id', $ownerId)
            ->withCount(['users' => fn ($q) => $q->where('role', 'karyawan')])
            ->orderBy('name')
            ->get();

        return response()->json([
            'roles' => $roles,
            'available_permissions' => PermissionCatalog::PERMISSIONS,
            'can_manage' => $user->isOwner(),
        ]);
    }

    /**
     * Akses milik user yang sedang login (halaman "Akses Saya").
     * Semua role boleh melihat aksesnya sendiri.
     */
    public function mine(Request $request)
    {
        $user = $request->user();
        $user->refreshPermissions();

        if ($user->isOwner()) {
            $source = 'owner';
            $roleName = 'Owner (pemilik usaha)';
        } elseif ($user->isAdmin()) {
            $source = 'admin';
            $roleName = 'Admin sistem';
        } elseif ($user->store_role_id && ($role = StoreRole::find($user->store_role_id))) {
            $source = 'store_role';
            $roleName = $role->name;
        } else {
            $source = 'default';
            $roleName = 'Akses bawaan karyawan';
        }

        $store = $user->store_id ? \App\Models\Store::find($user->store_id) : null;

        return response()->json([
            'role_name' => $roleName,
            'role_source' => $source,
            'role_description' => $source === 'store_role' ? ($role->description ?? null) : null,
            'permissions' => $user->permissions,
            'available_permissions' => PermissionCatalog::PERMISSIONS,
            'positions' => $user->positions ?? [],
            'store' => $store ? ['id' => $store->id, 'name' => $store->name, 'business_type_label' => $store->business_type_label] : null,
            'owner_name' => $store?->owner?->name,
        ]);
    }

    public function store(Request $request)
    {
        $owner = $this->ownerOrFail($request);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:60', Rule::unique('store_roles')->where('owner_id', $owner->id)],
            'description' => 'nullable|string|max:255',
            'permissions' => 'present|array',
            'permissions.*' => 'string',
        ]);

        $role = StoreRole::create([
            'owner_id' => $owner->id,
            'name' => $validated['name'],
            'description' => $validated['description'] ?? null,
            'permissions' => PermissionCatalog::sanitize($validated['permissions']),
        ]);

        AuditLogger::log($request, 'role.tambah', "Tambah role \"{$role->name}\"", 'StoreRole', $role->id, null, ['permissions' => $role->permissions]);

        return response()->json($role, 201);
    }

    public function update(Request $request, int $id)
    {
        $owner = $this->ownerOrFail($request);
        $role = StoreRole::where('owner_id', $owner->id)->findOrFail($id);

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'max:60', Rule::unique('store_roles')->where('owner_id', $owner->id)->ignore($role->id)],
            'description' => 'nullable|string|max:255',
            'permissions' => 'sometimes|array',
            'permissions.*' => 'string',
        ]);

        $old = ['name' => $role->name, 'permissions' => $role->permissions];

        if (array_key_exists('permissions', $validated)) {
            $validated['permissions'] = PermissionCatalog::sanitize($validated['permissions']);
        }
        $role->update($validated);

        AuditLogger::log($request, 'role.ubah', "Ubah role \"{$role->name}\"", 'StoreRole', $role->id, $old, ['name' => $role->name, 'permissions' => $role->permissions]);

        return response()->json($role);
    }

    public function destroy(Request $request, int $id)
    {
        $owner = $this->ownerOrFail($request);
        $role = StoreRole::where('owner_id', $owner->id)->findOrFail($id);

        // Karyawan yang memegang role ini kembali ke izin bawaan.
        User::withoutGlobalScope('store')->where('store_role_id', $role->id)->update(['store_role_id' => null]);

        AuditLogger::log($request, 'role.hapus', "Hapus role \"{$role->name}\"", 'StoreRole', $role->id, ['name' => $role->name, 'permissions' => $role->permissions]);

        $role->delete();

        return response()->json(['message' => 'Role dihapus']);
    }

    private function ownerOrFail(Request $request): User
    {
        $user = $request->user();
        abort_unless($user->isOwner(), 403, 'Hanya owner yang dapat mengatur role & akses karyawan.');
        return $user;
    }
}
