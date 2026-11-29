import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { CHAT_LIST_KEY } from '@/lib/chat';
import { syncPush } from '@/lib/push';

/**
 * Jembatan service worker ↔ aplikasi:
 * - push masuk saat aplikasi terbuka → muat ulang chat & lonceng (bunyi/toast dari komponennya)
 * - notifikasi push ditekan → buka halaman tujuannya (chat / lonceng / kasir)
 * - setelah login → daftarkan ulang perangkat ke akun yang sedang login
 */
export function PushBridge() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  useEffect(() => {
    if (user) syncPush();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'push') {
        const kind = d.payload?.data?.kind;
        if (kind === 'chat') qc.invalidateQueries({ queryKey: CHAT_LIST_KEY });
        else qc.invalidateQueries({ queryKey: ['app-notifications'] });
      }
      if (d.type === 'open' && typeof d.url === 'string' && d.url.startsWith('/')) {
        navigate(d.url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, [navigate, qc]);

  return null;
}
