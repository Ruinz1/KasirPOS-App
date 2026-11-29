import { useEffect } from 'react';
import { create } from 'zustand';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { backendOrigin } from '@/lib/utils';
import { getEcho, onConnectionChange } from '@/lib/echo';

/** Chat internal toko — dipakai widget bubble & ikon chat di header. */

export interface ChatUser {
  id: number;
  name: string;
  role: 'admin' | 'owner' | 'karyawan' | string;
  role_label: string;
  store?: string | null;
}

export interface ChatConversationRow {
  id: number;
  type: 'group' | 'direct';
  title: string;
  store_id?: number | null;
  other?: ChatUser | null;
  unread: number;
  last_message: null | { id: number; body?: string | null; has_attachment: boolean; user_id: number; user_name?: string; created_at: string };
  last_message_at?: string | null;
}

export interface ChatMessageRow {
  id: number;
  conversation_id: number;
  user_id: number;
  user?: { id: number; name: string; role: string } | null;
  sender_role?: string | null;
  body?: string | null;
  attachment_name?: string | null;
  attachment_mime?: string | null;
  attachment_size?: number | null;
  attachment_url?: string | null;
  is_image: boolean;
  expires_at?: string | null;
  created_at: string;
  /** hanya di klien: pesan sedang dikirim */
  pending?: boolean;
}

interface ChatUiState {
  open: boolean;
  /** websocket Reverb tersambung -> polling diperlambat */
  live: boolean;
  setLive: (l: boolean) => void;
  activeId: number | null;
  activeTitle: string;
  setOpen: (o: boolean) => void;
  toggle: () => void;
  openConversation: (id: number, title: string) => void;
  back: () => void;
}

export const useChatUi = create<ChatUiState>((set) => ({
  open: false,
  live: false,
  setLive: (live) => set({ live }),
  activeId: null,
  activeTitle: '',
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
  openConversation: (activeId, activeTitle) => set({ open: true, activeId, activeTitle }),
  back: () => set({ activeId: null, activeTitle: '' }),
}));

export const CHAT_LIST_KEY = ['chat', 'conversations'];

/** Daftar percakapan + total belum dibaca (lebih sering dipoll saat chat terbuka). */
export function useChatConversations() {
  const { user } = useAuth();
  const open = useChatUi((s) => s.open);
  const live = useChatUi((s) => s.live);
  const qc = useQueryClient();
  const q = useQuery<{ conversations: ChatConversationRow[]; unread_total: number; retention_days: number | null }>({
    queryKey: CHAT_LIST_KEY,
    queryFn: async () => (await api.get('/chat/conversations')).data,
    enabled: !!user,
    // Realtime aktif: polling hanya cadangan (60 dtk). Tanpa realtime: 5 dtk saat terbuka, 15 dtk saat tertutup.
    refetchInterval: live ? 60_000 : open ? 5_000 : 15_000,
    refetchIntervalInBackground: false,
  });
  return { ...q, refresh: () => qc.invalidateQueries({ queryKey: CHAT_LIST_KEY }) };
}

/** Event realtime dari server (lihat App\\Events\\ChatEvent). */
export interface ChatRealtimeEvent {
  kind: 'message' | 'deleted' | 'read' | 'purged';
  conversation_id: number;
  message?: ChatMessageRow;
  message_id?: number;
  user_id?: number;
}

const BUS = 'chat:realtime';

export function onChatEvent(cb: (e: ChatRealtimeEvent) => void): () => void {
  const h = (ev: Event) => cb((ev as CustomEvent<ChatRealtimeEvent>).detail);
  window.addEventListener(BUS, h);
  return () => window.removeEventListener(BUS, h);
}

/**
 * Berlangganan channel chat milik user (chat pribadi) + grup outlet-nya.
 * Dipanggil sekali di widget chat.
 */
export function useChatRealtime(storeIds: number[]) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const setLive = useChatUi((s) => s.setLive);
  const key = storeIds.slice().sort((a, b) => a - b).join(',');

  useEffect(() => {
    const echo = user ? getEcho() : null;
    if (!echo || !user) { setLive(false); return; }
    const stopConn = onConnectionChange((state) => setLive(state === 'connected'));
    const handler = (e: ChatRealtimeEvent) => {
      window.dispatchEvent(new CustomEvent(BUS, { detail: e }));
      qc.invalidateQueries({ queryKey: CHAT_LIST_KEY });
    };
    const names = [`chat.user.${user.id}`, ...key.split(',').filter(Boolean).map((id) => `chat.store.${id}`)];
    names.forEach((n) => echo.private(n).listen('.chat', handler));
    return () => {
      names.forEach((n) => echo.leave(n));
      stopConn();
    };
  }, [user?.id, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

export const fileUrl = (u?: string | null) => (u ? (u.startsWith('http') ? u : `${backendOrigin()}${u}`) : '');

export const fmtSize = (n?: number | null) => {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

export const chatTime = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

export const chatDay = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Hari ini';
  if (d.toDateString() === y.toDateString()) return 'Kemarin';
  return d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short' });
};

export const roleTone = (role?: string) =>
  role === 'admin' ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
    : role === 'owner' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
      : 'bg-sky-500/15 text-sky-700 dark:text-sky-300';

export const MAX_FILE_MB = 10;
