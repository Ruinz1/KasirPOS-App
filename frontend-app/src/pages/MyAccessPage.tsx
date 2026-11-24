import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Check, KeyRound, Lock, Store, UserRound } from 'lucide-react';
import { MainLayout } from '@/components/layout/MainLayout';
import { ALL_MENU_ITEMS, useNavGroups } from '@/components/layout/navConfig';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface MyAccess {
  role_name: string;
  role_source: 'owner' | 'admin' | 'store_role' | 'default';
  role_description?: string | null;
  permissions: string[];
  available_permissions: Array<{ key: string; label: string; group: string }>;
  positions: string[];
  store: { id: number; name: string; business_type_label: string } | null;
  owner_name?: string | null;
}

const SOURCE_LABEL: Record<MyAccess['role_source'], string> = {
  owner: 'Semua akses',
  admin: 'Admin sistem',
  store_role: 'Role dari owner',
  default: 'Akses bawaan',
};

/**
 * Akses Saya: setiap pengguna bisa melihat role-nya, izin yang dimiliki /
 * tidak dimiliki, dan menu yang bisa dibuka — supaya jelas tanpa bertanya.
 */
export default function MyAccessPage() {
  const { user } = useAuth();
  const navGroups = useNavGroups();
  const { data, isLoading } = useQuery<MyAccess>({
    queryKey: ['my-access', user?.id, user?.store_role_id],
    queryFn: async () => (await api.get('/my-access')).data,
  });

  const isOwner = data?.role_source === 'owner';
  const granted = new Set(data?.permissions ?? []);

  // Izin -> menu yang dibukanya (untuk penjelasan)
  const menusByPermission = useMemo(() => {
    const map: Record<string, string[]> = {};
    ALL_MENU_ITEMS.forEach((m) => { (map[m.permission] ??= []).push(m.label); });
    return map;
  }, []);

  const permissionGroups = useMemo(() => {
    const groups = new Map<string, MyAccess['available_permissions']>();
    (data?.available_permissions ?? []).forEach((p) => groups.set(p.group, [...(groups.get(p.group) ?? []), p]));
    return [...groups.entries()];
  }, [data]);

  const grantedCount = isOwner ? data?.available_permissions.length ?? 0 : (data?.available_permissions ?? []).filter((p) => granted.has(p.key)).length;

  return (
    <MainLayout>
      <div className="p-4 md:p-8 space-y-6 max-w-5xl mx-auto">
        <div>
          <h1 className="text-3xl font-display font-bold">Akses Saya</h1>
          <p className="text-muted-foreground mt-1">Fitur yang bisa Anda gunakan di aplikasi ini.</p>
        </div>

        {isLoading || !data ? (
          <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-64" /></div>
        ) : (
          <>
            {/* Ringkasan akun */}
            <div className="card-elevated p-5 grid sm:grid-cols-3 gap-4">
              <div className="flex items-start gap-3">
                <span className="p-2.5 rounded-xl bg-primary/10 text-primary"><KeyRound className="w-5 h-5" /></span>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Role</p>
                  <p className="font-semibold">{data.role_name}</p>
                  <Badge variant="secondary" className="mt-1 text-[11px]">{SOURCE_LABEL[data.role_source]}</Badge>
                  {data.role_description && <p className="text-xs text-muted-foreground mt-1">{data.role_description}</p>}
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="p-2.5 rounded-xl bg-primary/10 text-primary"><Store className="w-5 h-5" /></span>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Outlet</p>
                  <p className="font-semibold truncate">{data.store?.name ?? '-'}</p>
                  {data.store && <p className="text-xs text-muted-foreground">{data.store.business_type_label}</p>}
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="p-2.5 rounded-xl bg-primary/10 text-primary"><UserRound className="w-5 h-5" /></span>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Jabatan</p>
                  <p className="font-semibold">{data.positions.length ? data.positions.join(', ') : '-'}</p>
                </div>
              </div>
            </div>

            {isOwner ? (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                Sebagai owner Anda memiliki <b>semua akses</b>. Atur akses karyawan di{' '}
                <Link to="/staff-roles" className="text-primary underline">Role & Akses</Link>.
              </div>
            ) : (
              <div className="rounded-lg border bg-secondary/30 p-3 text-sm">
                Anda memiliki <b>{grantedCount}</b> dari {data.available_permissions.length} izin.
                Butuh akses tambahan? Hubungi owner{data.owner_name ? ` (${data.owner_name})` : ''}.
              </div>
            )}

            {/* Menu yang bisa dibuka */}
            <section className="card-elevated p-5 space-y-4">
              <h2 className="font-display font-semibold text-lg">Menu yang bisa Anda buka</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {navGroups.filter((g) => g.key !== 'akun').map((group) => {
                  const Icon = group.icon;
                  return (
                    <div key={group.key} className="rounded-xl border p-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5 mb-2">
                        <Icon className="w-3.5 h-3.5" />{group.label}
                      </p>
                      <ul className="space-y-1">
                        {group.items.map((item) => {
                          const ItemIcon = item.icon;
                          return (
                            <li key={item.path}>
                              <Link to={item.path} className="flex items-center gap-2 text-sm rounded-md px-2 py-1 hover:bg-secondary">
                                <ItemIcon className="w-4 h-4 text-primary" />{item.label}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Daftar izin */}
            <section className="card-elevated p-5 space-y-4">
              <h2 className="font-display font-semibold text-lg flex items-center gap-2"><BadgeCheck className="w-5 h-5 text-primary" />Rincian izin</h2>
              <div className="space-y-4">
                {permissionGroups.map(([group, perms]) => (
                  <div key={group}>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{group}</p>
                    <ul className="grid sm:grid-cols-2 gap-2">
                      {perms.map((perm) => {
                        const has = isOwner || granted.has(perm.key);
                        const opens = menusByPermission[perm.key];
                        return (
                          <li key={perm.key} className={`flex items-start gap-3 rounded-lg border p-3 ${has ? 'border-success/30 bg-success/5' : 'opacity-70'}`}>
                            {has ? (
                              <Check className="w-4 h-4 mt-0.5 text-success shrink-0" aria-label="Dimiliki" />
                            ) : (
                              <Lock className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" aria-label="Tidak dimiliki" />
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-medium">{perm.label}</p>
                              <p className="text-xs text-muted-foreground">
                                {has ? 'Dimiliki' : 'Tidak dimiliki'}
                                {opens?.length ? ` · membuka: ${opens.join(', ')}` : ''}
                              </p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </MainLayout>
  );
}
