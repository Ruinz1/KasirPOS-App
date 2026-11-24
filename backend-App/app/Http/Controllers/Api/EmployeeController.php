<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\StoreRole;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;

class EmployeeController extends Controller
{
    /**
     * Display a listing of employees
     *
     * - manage_employees : daftar lengkap termasuk gaji.
     * - view_employees / view_reports : daftar saja (tanpa data gaji).
     */
    public function index(Request $request)
    {
        $actor = $request->user();
        $canManage = $actor->hasPermission('manage_employees');
        if (!$canManage && !$actor->hasPermission('view_employees') && !$actor->hasPermission('view_reports')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $query = User::with(['store:id,name', 'storeRole:id,name'])->orderBy('created_at', 'desc');

        if ($actor->isAdmin()) {
            // Admin: Can filter by store_id or see all
            if ($request->has('store_id') && $request->store_id !== 'all') {
                $query->where('store_id', $request->store_id);
            }
            $query->where('role', $request->input('role', 'karyawan'));
        } else {
            // Owner: outlet aktif, atau semua outlet di mode Semua Outlet.
            // Karyawan: outlet tempat ia bekerja.
            $query->whereIn('store_id', $actor->scopedStoreIds() ?: [0])
                  ->where('role', 'karyawan');
        }

        // Filter by position (e.g. ?position=Kasir)
        if ($request->has('position')) {
            $query->whereJsonContains('positions', $request->position);
        }

        $employees = $query->get();

        $employees->each(function ($employee) use ($canManage) {
            if ($canManage) {
                $employee->monthly_salary = $employee->calculateMonthlySalary();
            } else {
                $employee->makeHidden(['base_salary', 'bonus', 'salary_type', 'permissions']);
            }
        });

        return response()->json($employees);
    }

    /**
     * Store a newly created employee
     */
    public function store(Request $request)
    {
        $actor = $request->user();
        if (!$actor->hasPermission('manage_employees')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'email' => 'required|email|unique:users,email',
            'password' => 'required|string|min:8',
            'role' => 'nullable|in:admin,owner,karyawan',
            'store_role_id' => 'nullable|integer',
            'positions' => 'nullable|array',
            'positions.*' => 'string|max:255',
            'salary_type' => 'required|in:auto,manual',
            'base_salary' => 'required_if:salary_type,manual|nullable|numeric|min:0',
            'bonus' => 'nullable|numeric|min:0',
            'store_id' => 'nullable|exists:stores,id',
        ]);

        $validated = $this->guardEmployeeData($actor, $validated, null);
        $validated['password'] = Hash::make($validated['password']);
        $validated['bonus'] = $validated['bonus'] ?? 0;

        $employee = User::create($validated);

        return response()->json($employee->load(['store:id,name', 'storeRole:id,name']), 201);
    }

    /**
     * Display the specified employee
     */
    public function show(Request $request, User $user)
    {
        if (!$request->user()->hasPermission('manage_employees')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $user->monthly_salary = $user->calculateMonthlySalary();

        return response()->json($user);
    }

    /**
     * Update the specified employee
     */
    public function update(Request $request, User $user)
    {
        $actor = $request->user();
        if (!$actor->hasPermission('manage_employees')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }
        if (!$actor->isAdmin() && $user->role !== 'karyawan') {
            return response()->json(['message' => 'Hanya data karyawan yang dapat diubah di sini.'], 403);
        }

        $validated = $request->validate([
            'name' => 'sometimes|string|max:255',
            'email' => 'sometimes|email|unique:users,email,' . $user->id,
            'password' => 'sometimes|string|min:8',
            'role' => 'sometimes|in:admin,owner,karyawan',
            'store_role_id' => 'nullable|integer',
            'positions' => 'nullable|array',
            'positions.*' => 'string|max:255',
            'salary_type' => 'sometimes|in:auto,manual',
            'base_salary' => 'nullable|numeric|min:0',
            'bonus' => 'nullable|numeric|min:0',
            'store_id' => 'nullable|exists:stores,id',
        ]);

        $validated = $this->guardEmployeeData($actor, $validated, $user);

        if (isset($validated['password'])) {
            $validated['password'] = Hash::make($validated['password']);
        }

        $user->update($validated);

        return response()->json($user->load(['store:id,name', 'storeRole:id,name']));
    }

    /**
     * Remove the specified employee
     */
    public function destroy(Request $request, User $user)
    {
        $actor = $request->user();
        if (!$actor->hasPermission('manage_employees')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        // Prevent deleting yourself
        if ($user->id === $actor->id) {
            return response()->json(['message' => 'Cannot delete yourself'], 400);
        }

        // Selain admin sistem, hanya akun karyawan yang boleh dihapus (bukan owner/admin).
        if (!$actor->isAdmin() && $user->role !== 'karyawan') {
            return response()->json(['message' => 'Akun ini tidak dapat dihapus.'], 403);
        }

        $user->delete();

        return response()->json(['message' => 'Employee deleted successfully']);
    }

    /**
     * Batasi data karyawan sesuai siapa yang mengubah:
     *  - Admin sistem : bebas.
     *  - Owner        : role selalu 'karyawan', outlet harus miliknya,
     *                   role usaha harus role miliknya.
     *  - Karyawan (manage_employees): role 'karyawan', outlet sendiri,
     *                   tidak boleh mengubah role usaha (cegah naik hak akses).
     */
    private function guardEmployeeData(User $actor, array $data, ?User $target): array
    {
        if ($actor->isAdmin()) {
            $data['role'] = $data['role'] ?? ($target?->role ?? 'karyawan');
            if (!empty($data['store_role_id'])) {
                $data['store_role_id'] = StoreRole::whereKey($data['store_role_id'])->value('id');
            }
            if (!isset($data['store_id']) && !$target && $actor->store_id) {
                $data['store_id'] = $actor->store_id;
            }
            return $data;
        }

        $data['role'] = 'karyawan';

        if ($actor->isOwner()) {
            $allowedStores = $actor->accessibleStoreIds();
            if (isset($data['store_id'])) {
                abort_unless(in_array((int) $data['store_id'], $allowedStores, true), 422, 'Outlet tidak valid.');
            } elseif (!$target) {
                abort_if($actor->isAllStoresMode() || !$actor->store_id, 422, 'Pilih outlet untuk karyawan ini.');
                $data['store_id'] = $actor->store_id;
            }

            if (!empty($data['store_role_id'])) {
                $owned = StoreRole::where('owner_id', $actor->id)->whereKey($data['store_role_id'])->exists();
                abort_unless($owned, 422, 'Role tidak valid.');
            }
            return $data;
        }

        // Karyawan dengan izin kelola karyawan
        unset($data['store_role_id']);
        if (!$target) {
            $data['store_id'] = $actor->store_id;
        } else {
            unset($data['store_id']);
        }
        return $data;
    }

    /**
     * Calculate salary for an employee
     */
    public function calculateSalary(Request $request, User $user)
    {
        if (!$request->user()->hasPermission('manage_employees')) {
            return response()->json(['message' => 'Unauthorized'], 403);
        }

        $month = $request->input('month', now()->month);
        $year = $request->input('year', now()->year);

        $salary = $user->calculateMonthlySalary($month, $year);

        return response()->json([
            'employee' => $user->name,
            'month' => $month,
            'year' => $year,
            'salary_type' => $user->salary_type,
            'base_salary' => $user->salary_type === 'manual' ? $user->base_salary : null,
            'auto_calculation' => $user->salary_type === 'auto' ? (cal_days_in_month(CAL_GREGORIAN, $month, $year) * 50000) : null,
            'bonus' => $user->bonus,
            'total_salary' => $salary,
        ]);
    }
}
