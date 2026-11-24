import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Save, Trash2, Users } from 'lucide-react';
import { MainLayout } from '@/components/layout/MainLayout';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';

interface StaffRole {
  id: number;
  name: string;
  description?: string | null;
  permissions: string[];
  users_count?: number;
}

interface PermissionDef {
  key: string;
  label: string;
  group: string;
}

interface RolesResponse {
  roles: StaffRole[];
  available_permissions: PermissionDef[];
  can_manage: boolean;
}

export function useStaffRoles(enabled = true) {
  return useQuery<RolesResponse>({
    queryKey: ['staff-roles'],
    queryFn: async () => (await api.get('/staff-roles')).data,
    enabled,
  });
}

/**
 * Owner mengatur role karyawan (Kasir, Supervisor, Gudang, ...) beserta izinnya.
 * Satu set role dipakai di semua outlet milik owner.
 */
export default function StaffRolesPage() {
  const { isOwner } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading } = useStaffRoles(isOwner());
  const [selectedId, setSelectedId] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState<{ name: string; description: string; permissions: string[] }>({ name: '', description: '', permissions: [] });

  const roles = useMemo(() => data?.roles ?? [], [data]);
  const selected = typeof selectedId === 'number' ? roles.find((r) => r.id === selectedId) : null;

  // Pilih role pertama secara otomatis
  useEffect(() => {
    if (selectedId === null && roles.length > 0) setSelectedId(roles[0].id);
  }, [roles, selectedId]);

  useEffect(() => {
    if (selectedId === 'new') {
      setDraft({ name: '', description: '', permissions: ['view_dashboard', 'manage_orders', 'view_menu'] });
    } else if (selected) {
      setDraft({ name: selected.name, description: selected.description ?? '', permissions: selected.permissions ?? [] });
    }
  }, [selectedId, selected]);

  const groups = useMemo(() => {
    const map = new Map<string, PermissionDef[]>();
    (data?.available_permissions ?? []).forEach((p) => {
      map.set(p.group, [...(map.get(p.group) ?? []), p]);
    });
    return [...map.entries()];
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      if (selectedId === 'new') return (await api.post('/staff-roles', draft)).data;
      return (await api.put(`/staff-roles/${selectedId}`, draft)).data;
    },
    onSuccess: (role: StaffRole) => {
      toast.success('Role disimpan. Karyawan mendapat akses baru saat membuka ulang aplikasi.');
      queryClient.invalidateQueries({ queryKey: ['staff-roles'] });
      setSelectedId(role.id);
    },
    onError: (error: any) => toast.error(error.response?.data?.message || 'Gagal menyimpan role'),
  });

  const remove = useMutation({
    mutationFn: async (id: number) => api.delete(`/staff-roles/${id}`),
    onSuccess: () => {
      toast.success('Role dihapus');
      setSelectedId(null);
      queryClient.invalidateQueries({ queryKey: ['staff-roles'] });
    },
    onError: (error: any) => toast.error(error.response?.data?.message || 'Gagal menghapus role'),
  });

  const toggle = (key: string) => {
    setDraft((d) => ({
      ...d,
      permissions: d.permissions.includes(key) ? d.permissions.filter((p) => p !== key) : [...d.permissions, key],
    }));
  };

  if (!isOwner()) {
    return <MainLayout><div className="p-8 text-center text-muted-foreground">Halaman ini khusus owner.</div></MainLayout>;
  }

  return (
    <MainLayout>
      <div className="p-4 md:p-8 space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">Role & Akses</h1>
            <p className="text-muted-foreground mt-1">
              Atur apa saja yang boleh dilakukan tiap role karyawan. Berlaku di semua outlet Anda.
            </p>
          </div>
          <Button onClick={() => setSelectedId('new')}><Plus className="w-4 h-4 mr-2" />Role Baru</Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
          {/* Daftar role */}
          <div className="space-y-2">
            {isLoading && <p className="text-sm text-muted-foreground">Memuat...</p>}
            {roles.map((role) => (
              <button
                key={role.id}
                type="button"
                onClick={() => setSelectedId(role.id)}
                className={`w-full text-left rounded-lg border-2 p-3 transition-colors ${selectedId === role.id ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium flex items-center gap-2"><KeyRound className="w-4 h-4 text-primary" />{role.name}</span>
                  <Badge variant="secondary" className="text-[11px]"><Users className="w-3 h-3 mr-1" />{role.users_count ?? 0}</Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-1">{role.permissions.length} izin{role.description ? ` · ${role.description}` : ''}</p>
              </button>
            ))}
            {selectedId === 'new' && (
              <div className="rounded-lg border-2 border-dashed border-primary p-3 text-sm text-primary">Role baru (belum disimpan)</div>
            )}
            <p className="text-xs text-muted-foreground pt-2">
              Owner selalu punya semua akses. Karyawan tanpa role memakai akses bawaan sistem.
              Atur role karyawan di halaman <b>Karyawan</b>.
            </p>
          </div>

          {/* Editor */}
          {(selected || selectedId === 'new') ? (
            <div className="rounded-xl border bg-card p-4 md:p-6 space-y-5">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="role-name">Nama Role *</Label>
                  <Input id="role-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Contoh: Kasir Senior" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="role-desc">Keterangan</Label>
                  <Input id="role-desc" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Tugas singkat role ini" />
                </div>
              </div>

              <div className="space-y-4">
                {groups.map(([group, perms]) => (
                  <div key={group}>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">{group}</p>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {perms.map((perm) => {
                        const id = `perm-${perm.key}`;
                        const checked = draft.permissions.includes(perm.key);
                        return (
                          <label
                            key={perm.key}
                            htmlFor={id}
                            className={`flex items-center gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${checked ? 'border-primary/50 bg-primary/5' : 'hover:bg-secondary/40'}`}
                          >
                            <Checkbox id={id} checked={checked} onCheckedChange={() => toggle(perm.key)} />
                            <span className="text-sm">{perm.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2 pt-2 border-t">
                {selected ? (
                  <Button
                    variant="ghost"
                    className="text-destructive"
                    disabled={remove.isPending}
                    onClick={() => {
                      const msg = selected.users_count
                        ? `Hapus role "${selected.name}"? ${selected.users_count} karyawan akan kembali ke akses bawaan.`
                        : `Hapus role "${selected.name}"?`;
                      if (confirm(msg)) remove.mutate(selected.id);
                    }}
                  >
                    <Trash2 className="w-4 h-4 mr-2" />Hapus Role
                  </Button>
                ) : <span />}
                <Button disabled={!draft.name.trim() || save.isPending} onClick={() => save.mutate()}>
                  <Save className="w-4 h-4 mr-2" />{save.isPending ? 'Menyimpan...' : 'Simpan Role'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">Pilih role di kiri untuk mengatur aksesnya.</div>
          )}
        </div>
      </div>
    </MainLayout>
  );
}
