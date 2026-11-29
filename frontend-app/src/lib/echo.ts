import Echo from 'laravel-echo';
import Pusher from 'pusher-js';
import api from '@/lib/api';

/**
 * Koneksi websocket ke Laravel Reverb untuk chat realtime.
 * Bila VITE_REVERB_APP_KEY kosong, realtime dimatikan dan chat memakai polling.
 */

declare global {
  interface Window { Pusher: typeof Pusher }
}

let echo: Echo<'reverb'> | null = null;
let failed = false;

export function realtimeConfigured(): boolean {
  return !!import.meta.env.VITE_REVERB_APP_KEY;
}

export function getEcho(): Echo<'reverb'> | null {
  if (echo || failed || !realtimeConfigured()) return echo;
  const token = localStorage.getItem('token');
  if (!token) return null;
  try {
    window.Pusher = Pusher;
    const scheme = (import.meta.env.VITE_REVERB_SCHEME as string) || 'https';
    const port = Number(import.meta.env.VITE_REVERB_PORT) || (scheme === 'https' ? 443 : 80);
    echo = new Echo({
      broadcaster: 'reverb',
      key: import.meta.env.VITE_REVERB_APP_KEY as string,
      wsHost: (import.meta.env.VITE_REVERB_HOST as string) || window.location.hostname,
      wsPort: port,
      wssPort: port,
      forceTLS: scheme === 'https',
      enabledTransports: ['ws', 'wss'],
      // Otorisasi channel privat lewat API (token Sanctum), bukan cookie
      authorizer: (channel: { name: string }) => ({
        authorize: (socketId: string, callback: (error: Error | null, data: any) => void) => {
          api.post('/broadcasting/auth', { socket_id: socketId, channel_name: channel.name })
            .then((r) => callback(null, r.data))
            .catch((e) => callback(e instanceof Error ? e : new Error('auth gagal'), null));
        },
      }),
    });
    // Sertakan socket id agar pengirim tidak menerima pesannya sendiri dua kali
    api.interceptors.request.use((config) => {
      const id = echo?.socketId();
      if (id) config.headers['X-Socket-ID'] = id;
      return config;
    });
  } catch {
    failed = true;
    echo = null;
  }
  return echo;
}

/** Status koneksi websocket: connected | connecting | unavailable | failed | disconnected */
export function onConnectionChange(cb: (state: string) => void): () => void {
  const e = getEcho();
  const conn = (e?.connector as any)?.pusher?.connection;
  if (!conn) { cb('unavailable'); return () => undefined; }
  const handler = (s: { current: string }) => cb(s.current);
  conn.bind('state_change', handler);
  cb(conn.state);
  return () => conn.unbind('state_change', handler);
}

export function disconnectEcho() {
  echo?.disconnect();
  echo = null;
}
