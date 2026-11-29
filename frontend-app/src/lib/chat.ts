import { create } from 'zustand';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { backendOrigin } from '@/lib/utils';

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
  activeId: number | null;
  activeTitle: string;
  setOpen: (o: boolean) => void;
  toggle: () => void;
  openConversation: (id: number, title: string) => void;
  back: () => void;
}

export const useChatUi = create<ChatUiState>((set) => ({
  open: false,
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
  const qc = useQueryClient();
  const q = useQuery<{ conversations: ChatConversationRow[]; unread_total: number; retention_days: number | null }>({
    queryKey: CHAT_LIST_KEY,
    queryFn: async () => (await api.get('/chat/conversations')).data,
    enabled: !!user,
    refetchInterval: open ? 5_000 : 15_000,
    refetchIntervalInBackground: false,
  });
  return { ...q, refresh: () => qc.invalidateQueries({ queryKey: CHAT_LIST_KEY }) };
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
