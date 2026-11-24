<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\RolePermission;
use App\Support\PermissionCatalog;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class RoleController extends Controller
{
    // Role bawaan sistem. Izin 'karyawan' di sini dipakai sebagai default untuk
    // karyawan yang belum diberi role usaha oleh owner-nya (lihat StaffRoleController).
    // Owner selalu punya semua izin sehingga tidak perlu diatur.
    private $roles = ['admin', 'karyawan'];

    private array $permissions = PermissionCatalog::PERMISSIONS;

    /**
     * Get all roles with their current permissions
     */
    public function index(Request $request)
    {
        if (!$request->user()->canEdit()) {
             return response()->json(['message' => 'Unauthorized'], 403);
        }

        // Get all active permissions from DB
        $rolePermissions = RolePermission::all()->groupBy('role');

        $result = [];
        foreach ($this->roles as $role) {
            $activePermissions = isset($rolePermissions[$role]) 
                ? $rolePermissions[$role]->pluck('permission')->toArray() 
                : [];

            // If owner, by default give all if DB is empty or ensure they have all
            // Ideally owner always has all. But let's allow config for flexibility, 
            // except maybe 'manage_roles' which is implicit for owner.
            
            $result[] = [
                'name' => $role,
                'permissions' => $activePermissions
            ];
        }

        return response()->json([
            'roles' => $result,
            'available_permissions' => $this->permissions
        ]);
    }

    /**
     * Update permissions for a specific role
     */
    public function update(Request $request, string $role)
    {
        if (!$request->user()->canEdit()) {
             return response()->json(['message' => 'Unauthorized'], 403);
        }

        if (!in_array($role, $this->roles)) {
            return response()->json(['message' => 'Invalid role'], 400);
        }

        $formattedPermissions = $request->validate([
            'permissions' => 'present|array',
            'permissions.*' => 'string'
        ]);

        DB::transaction(function () use ($role, $formattedPermissions) {
            // Remove all existing permissions for this role
            RolePermission::where('role', $role)->delete();

            // Add new permissions
            $toInsert = [];
            foreach ($formattedPermissions['permissions'] as $permission) {
                // Verify permission exists in our defined list
                $validPermission = false;
                foreach ($this->permissions as $p) {
                    if ($p['key'] === $permission) {
                        $validPermission = true;
                        break;
                    }
                }

                if ($validPermission) {
                    $toInsert[] = [
                        'role' => $role,
                        'permission' => $permission,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                }
            }

            if (!empty($toInsert)) {
                RolePermission::insert($toInsert);
            }
        });

        return response()->json(['message' => 'Permissions updated successfully']);
    }
}
