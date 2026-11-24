import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, Check, ChevronsUpDown, Layers, Plus, Settings2 } from 'lucide-react';
import api from '@/lib/api';
import { saveUser, useAuth } from '@/hooks/useAuth';
import { BUSINESS_TYPE_ICON, BusinessType } from '@/lib/business';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';

export interface OutletSummary {
  id: number;
  name: string;
  location?: string | null;
  business_type: BusinessType;
  business_type_label: string;
  users_count?: number;
  today_orders?: number;
  today_revenue?: number;
}

export function useOutlets(enabled = true) {
  return useQuery({
    queryKey: ['outlets'],
    queryFn: async () => (await api.get('/outlets')).data as {
      outlets: OutletSummary[];
      active_store_id: number | null;
      view_all_stores: boolean;
    },
    enabled,
    staleTime: 1000 * 60,
  });
}

/**
 * Pindah outlet aktif atau ke mode "Semua Outlet", lalu muat ulang halaman
 * agar seluruh data (pesanan, stok, laporan) mengikuti outlet baru.
 */
export async function switchOutlet(target: number | 'all') {
  const { data } = await api.post('/outlets/switch', target === 'all' ? { all: true } : { store_id: target });
  saveUser(data.user);
  window.location.reload();
}

export function OutletSwitcher({ collapsed = false }: { collapsed?: boolean }) {
  const { user, isOwner } = useAuth();
  const navigate = useNavigate();
  const [switching, setSwitching] = useState(false);
  const { data } = useOutlets(isOwner());

  if (!isOwner() || !data) return null;

  const allMode = !!user?.view_all_stores;
  const active = data.outlets.find((o) => o.id === data.active_store_id);
  const label = allMode ? 'Semua Outlet' : active?.name ?? 'Pilih outlet';

  const handleSwitch = async (target: number | 'all') => {
    setSwitching(true);
    try {
      await switchOutlet(target);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Gagal pindah outlet');
      setSwitching(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={collapsed ? 'icon' : 'sm'}
          className={collapsed ? 'h-9 w-9' : 'w-full justify-between h-9'}
          disabled={switching}
          aria-label={`Outlet aktif: ${label}`}
        >
          {collapsed ? (
            allMode ? <Layers className="w-4 h-4" /> : <Building2 className="w-4 h-4" />
          ) : (
            <>
              <span className="flex items-center gap-2 min-w-0">
                {allMode ? <Layers className="w-4 h-4 shrink-0 text-primary" /> : <Building2 className="w-4 h-4 shrink-0 text-primary" />}
                <span className="truncate text-xs font-medium">{label}</span>
              </span>
              <ChevronsUpDown className="w-3.5 h-3.5 shrink-0 opacity-60" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Outlet Anda ({data.outlets.length})</DropdownMenuLabel>
        {data.outlets.length > 1 && (
          <DropdownMenuItem onClick={() => !allMode && handleSwitch('all')}>
            <Layers className="w-4 h-4 mr-2" />
            <span className="flex-1">Semua Outlet (gabungan)</span>
            {allMode && <Check className="w-4 h-4 text-primary" />}
          </DropdownMenuItem>
        )}
        {data.outlets.map((outlet) => {
          const isActive = !allMode && outlet.id === data.active_store_id;
          return (
            <DropdownMenuItem key={outlet.id} onClick={() => !isActive && handleSwitch(outlet.id)}>
              <span className="mr-2" aria-hidden>{BUSINESS_TYPE_ICON[outlet.business_type] ?? '🏪'}</span>
              <span className="flex-1 min-w-0">
                <span className="block truncate">{outlet.name}</span>
                <span className="block text-[11px] text-muted-foreground truncate">{outlet.business_type_label}</span>
              </span>
              {isActive && <Check className="w-4 h-4 text-primary" />}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate('/outlets?new=1')}>
          <Plus className="w-4 h-4 mr-2" /> Buka Outlet Baru
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate('/outlets')}>
          <Settings2 className="w-4 h-4 mr-2" /> Kelola Outlet
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
