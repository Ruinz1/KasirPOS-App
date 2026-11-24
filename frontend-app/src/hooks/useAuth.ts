import { useState, useEffect, useCallback } from 'react';
import api from '@/lib/api';

interface User {
    id: number;
    name: string;
    email: string;
    role: 'admin' | 'owner' | 'karyawan';
    permissions: string[];
    positions?: string[];
    salary_type?: 'auto' | 'manual';
    base_salary?: number;
    bonus?: number;
    store_id?: number | null;
    view_all_stores?: boolean;
    store_role_id?: number | null;
    store_role?: { id: number; name: string } | null;
}

const USER_UPDATED_EVENT = 'auth:user-updated';

/** Simpan user ke localStorage & beri tahu semua komponen yang memakai useAuth. */
export function saveUser(user: User) {
    localStorage.setItem('user', JSON.stringify(user));
    window.dispatchEvent(new CustomEvent(USER_UPDATED_EVENT, { detail: user }));
}

let syncStarted = false;

/**
 * Ambil ulang data user dari server sekali per muat halaman, supaya perubahan
 * role/izin dari owner & outlet aktif langsung berlaku tanpa login ulang.
 */
export async function syncUserFromServer(): Promise<void> {
    if (syncStarted || !localStorage.getItem('token')) return;
    syncStarted = true;
    try {
        const { data } = await api.get('/user');
        if (data && data.id) {
            const current = localStorage.getItem('user');
            const next = JSON.stringify(data);
            if (current !== next) saveUser(data);
        }
    } catch {
        // Offline / token kadaluarsa: tetap pakai data tersimpan.
        syncStarted = false;
    }
}

// Jabatan yang boleh menahan/melanjutkan (hold) pesanan di antrian makanan & minuman
export const HOLD_QUEUE_POSITIONS = ['Kitchen Assistant', 'Koki', 'Kasir', 'Manager', 'Supervisor', 'Admin'];

export function useAuth() {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        // ... (effect remains same)
        try {
            const userData = localStorage.getItem('user');
            if (userData) {
                const parsed = JSON.parse(userData);
                setUser(parsed);
            }
        } catch (e) {
            console.error('Failed to parse user data:', e);
            localStorage.removeItem('user');
            localStorage.removeItem('token');
        } finally {
            setLoading(false);
        }

        const onUpdated = (e: Event) => setUser((e as CustomEvent<User>).detail);
        window.addEventListener(USER_UPDATED_EVENT, onUpdated);
        syncUserFromServer();
        return () => window.removeEventListener(USER_UPDATED_EVENT, onUpdated);
    }, []);

    const isOwner = useCallback(() => user?.role === 'owner', [user]);
    const isAdmin = useCallback(() => user?.role === 'admin', [user]);
    const isKaryawan = useCallback(() => user?.role === 'karyawan', [user]);
    const canEdit = useCallback(() => user?.role === 'admin' || user?.role === 'owner', [user]);

    const hasPermission = useCallback((permission: string) => {
        if (!user) return false;
        // Owner default has universal access if needed, checking role
        if (user.role === 'owner') return true;
        // Safety check for permissions array
        return Array.isArray(user.permissions) && user.permissions.includes(permission);
    }, [user]);

    const hasPosition = useCallback((position: string) => {
        return Array.isArray(user?.positions) && user.positions.includes(position);
    }, [user]);

    const hasAnyPosition = useCallback((positions: string[]) => {
        return Array.isArray(user?.positions) && user.positions.some(p => positions.includes(p));
    }, [user]);

    return {
        user,
        loading,
        isOwner,
        isAdmin,
        isKaryawan,
        canEdit,
        hasPermission,
        hasPosition,
        hasAnyPosition,
    };
}
