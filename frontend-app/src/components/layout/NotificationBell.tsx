import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, CheckCheck, Loader2, LockOpen, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { PushToggle } from '@/components/PushToggle';
import { playTing } from '@/lib/push';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAuth } from '@/hooks/useAuth';
import { SHIFT_QUERY_KEY } from '@/lib/shift';

interface AppNotification {
  id: number;
  type: 'shift_discrepancy' | 'shift_open_request' | 'shift_open_granted' | string;
  title: string;
  body?: string | null;
  data?: Record<string, any> | null;
  read_at?: string | null;
  created_at: string;
  store?: { id: number; name: string } | null;
}

const QK = ['app-notifications'];

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
};

const ICON: Record<string, { icon: typeof Bell; cls: string }> = {
  shift_discrepancy: { icon: AlertTriangle, cls: 'text-destructive bg-destructive/10' },
  shift_open_request: { icon: LockOpen, cls: 'text-warning bg-warning/10' },
  shift_open_granted: { icon: ShieldCheck, cls: 'text-success bg-success/10' },
};

/**
 * Lonceng notifikasi (dipoll tiap 30 detik). Notifikasi baru juga muncul
 * sebagai toast supaya owner/kasir langsung tahu.
 */
export function NotificationBell({ className = '' }: { className?: string }) {
  const { user, isOwner, hasPermission } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [granting, setGranting] = useState<number | null>(null);
  const seen = useRef<number | null>(null);
  const canGrant = isOwner() || hasPermission('manage_store');

  const { data } = useQuery<{ items: AppNotification[]; unread: number }>({
    queryKey: QK,
    queryFn: async () => (await api.get('/notifications')).data,
    enabled: !!user && user.role !== 'admin',
    refetchInterval: 60_000,
    // Jangan polling notifikasi di tab yang tidak terlihat (default react-query
    // tetap jalan di background). Saat tab dibuka lagi react-query otomatis
    // refetch, jadi notifikasi tidak tertinggal.
    refetchIntervalInBackground: false,
  });
  const items = data?.items ?? [];
  const unread = data?.unread ?? 0;

  // Toast untuk notifikasi yang baru masuk sejak polling sebelumnya
  useEffect(() => {
    if (!items.length) return;
    const maxId = Math.max(...items.map((n) => n.id));
    if (seen.current !== null) {
      if (items.some((n) => n.id > seen.current! && !n.read_at)) playTing('alert');
      items.filter((n) => n.id > seen.current! && !n.read_at).slice(0, 3).forEach((n) => {
        const fn = n.type === 'shift_discrepancy' ? toast.error : n.type === 'shift_open_granted' ? toast.success : toast.warning;
        fn(n.title, { description: n.body ?? undefined, duration: 10000 });
      });
      if (items.some((n) => n.id > seen.current! && n.type === 'shift_open_granted')) {
        qc.invalidateQueries({ queryKey: SHIFT_QUERY_KEY });
      }
    }
    seen.current = maxId;
  }, [items, qc]);

  const refresh = () => qc.invalidateQueries({ queryKey: QK });

  // Dibuka dari notifikasi push: /?notif=1 → buka lonceng (hanya lonceng yang sedang terlihat)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('notif') !== '1' || !user) return;
    const t = setTimeout(() => {
      if (!triggerRef.current || triggerRef.current.offsetParent === null) return;
      refresh();
      setOpen(true);
      params.delete('notif');
      const qs = params.toString();
      navigate(`${location.pathname}${qs ? `?${qs}` : ''}`, { replace: true });
    }, 50);
    return () => clearTimeout(t);
  }, [location.search, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const markRead = async (n: AppNotification) => {
    if (!n.read_at) {
      await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
      refresh();
    }
  };

  const readAll = async () => {
    await api.post('/notifications/read-all').catch(() => undefined);
    refresh();
  };

  const grant = async (n: AppNotification) => {
    setGranting(n.id);
    try {
      const { data: res } = await api.post('/cashier-shifts/grant-open', { user_id: n.data?.requester_id });
      toast.success(res.message);
      refresh();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal memberi izin');
    } finally {
      setGranting(null);
    }
  };

  const openItem = (n: AppNotification) => {
    markRead(n);
    if (n.type === 'shift_discrepancy') { setOpen(false); navigate('/pos?shift=riwayat'); }
    if (n.type === 'shift_open_granted') { setOpen(false); navigate('/pos'); }
  };

  if (!user || user.role === 'admin') return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button ref={triggerRef} variant="ghost" size="icon" className={`relative h-9 w-9 ${className}`} aria-label={`Notifikasi${unread ? `, ${unread} belum dibaca` : ''}`}>
          <Bell className={`h-5 w-5 ${unread ? 'text-primary' : ''}`} />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(92vw,380px)] p-0">
        <div className="flex items-center justify-between px-3 py-2 border-b">
          <p className="font-semibold text-sm">Notifikasi</p>
          {unread > 0 && (
            <button onClick={readAll} className="text-xs text-primary hover:underline flex items-center gap-1"><CheckCheck className="w-3.5 h-3.5" />Tandai semua dibaca</button>
          )}
        </div>
        <div className="max-h-[60vh] overflow-y-auto divide-y">
          {items.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Belum ada notifikasi.</p>
          ) : items.map((n) => {
            const meta = ICON[n.type] ?? { icon: Bell, cls: 'text-primary bg-primary/10' };
            const Icon = meta.icon;
            const isRequest = n.type === 'shift_open_request';
            return (
              <div key={n.id} className={`flex gap-3 px-3 py-2.5 ${n.read_at ? '' : 'bg-primary/5'}`}>
                <span className={`mt-0.5 w-8 h-8 shrink-0 rounded-full flex items-center justify-center ${meta.cls}`}><Icon className="w-4 h-4" /></span>
                <div className="flex-1 min-w-0 space-y-1">
                  <button onClick={() => openItem(n)} className="text-left w-full">
                    <p className={`text-sm leading-snug ${n.read_at ? '' : 'font-semibold'}`}>{n.title}</p>
                    {n.body && <p className="text-xs text-muted-foreground leading-snug">{n.body}</p>}
                    <p className="text-[11px] text-muted-foreground mt-0.5">{n.store?.name ? `${n.store.name} · ` : ''}{ago(n.created_at)}</p>
                  </button>
                  {isRequest && canGrant && (
                    n.data?.granted ? (
                      <p className="text-xs text-success font-medium">✓ Sudah diizinkan{n.data?.granted_by_name ? ` oleh ${n.data.granted_by_name}` : ''}</p>
                    ) : Date.now() - new Date(n.created_at).getTime() < 2 * 3600_000 ? (
                      <Button size="sm" className="h-7" disabled={granting === n.id} onClick={() => grant(n)}>
                        {granting === n.id && <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />}Izinkan buka shift (30 menit)
                      </Button>
                    ) : null
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <PushToggle />
      </PopoverContent>
    </Popover>
  );
}
