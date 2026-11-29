import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, MessageCircle, Paperclip, Search, Shield, Trash2, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChatThread } from '@/components/chat/ChatThread';
import { PushToggle } from '@/components/PushToggle';
import { playTing } from '@/lib/push';
import {
  CHAT_LIST_KEY, type ChatConversationRow, type ChatUser, chatTime, roleTone, useChatConversations, useChatRealtime, useChatUi,
} from '@/lib/chat';

const HIDE_KEY = 'chatBubbleHidden';
const readHidden = () => { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } };

/** Ikon chat dengan jumlah belum dibaca — dipasang di sidebar / top bar. */
export function ChatHeaderButton({ className = '' }: { className?: string }) {
  const { data } = useChatConversations();
  const toggle = useChatUi((s) => s.toggle);
  const unread = data?.unread_total ?? 0;
  return (
    <Button variant="ghost" size="icon" className={`relative h-9 w-9 ${className}`} onClick={toggle} aria-label={`Chat${unread ? `, ${unread} belum dibaca` : ''}`}>
      <MessageCircle className={`h-5 w-5 ${unread ? 'text-primary' : ''}`} />
      {unread > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Button>
  );
}

function Avatar({ name, role, group }: { name: string; role?: string; group?: boolean }) {
  const initials = name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return (
    <span className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-sm font-bold ${group ? 'bg-primary/15 text-primary' : roleTone(role)}`}>
      {group ? <Users className="w-5 h-5" /> : initials}
    </span>
  );
}

/**
 * Bubble chat melayang di semua halaman. Klik untuk membuka panel chat tanpa
 * pindah halaman (kasir tetap di layar Kasir).
 */
export function ChatWidget() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { open, activeId, activeTitle, setOpen, openConversation, back } = useChatUi();
  const { data, refresh } = useChatConversations();
  const [view, setView] = useState<'chats' | 'contacts' | 'admin'>('chats');
  const [hidden, setHidden] = useState(readHidden);
  const prevTotal = useRef<number | null>(null);
  const isAdmin = user?.role === 'admin';

  const convs = data?.conversations ?? [];
  const unread = data?.unread_total ?? 0;
  const live = useChatUi((s) => s.live);
  useChatRealtime(convs.filter((c) => c.type === 'group' && c.store_id).map((c) => c.store_id as number));
  const active = convs.find((c) => c.id === activeId);

  // Toast saat ada pesan baru & chat tertutup (atau sedang di percakapan lain)
  useEffect(() => {
    if (!data) return;
    if (prevTotal.current !== null && unread > prevTotal.current) {
      const c = [...convs].filter((x) => x.unread > 0 && x.id !== (open ? activeId : -1))
        .sort((a, b) => (b.last_message?.id ?? 0) - (a.last_message?.id ?? 0))[0];
      if (c?.last_message && c.last_message.user_id !== user?.id) {
        playTing('chat');
        toast(`💬 ${c.type === 'group' ? `${c.last_message.user_name} · ${c.title}` : c.title}`, {
          description: c.last_message.body || (c.last_message.has_attachment ? '📎 Lampiran' : ''),
          action: { label: 'Buka', onClick: () => openConversation(c.id, c.title) },
          duration: 6000,
        });
      }
    }
    prevTotal.current = unread;
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dibuka dari notifikasi push: /?chat=ID → langsung buka percakapannya
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const cid = Number(params.get('chat'));
    if (!cid) return;
    openConversation(cid, convs.find((c) => c.id === cid)?.title ?? '');
    params.delete('chat');
    const qs = params.toString();
    navigate(`${location.pathname}${qs ? `?${qs}` : ''}`, { replace: true });
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  const hideBubble = (h: boolean) => {
    setHidden(h);
    try { localStorage.setItem(HIDE_KEY, h ? '1' : '0'); } catch { /* abaikan */ }
  };

  if (!user) return null;
  const onPos = location.pathname.startsWith('/pos');

  return (
    <>
      {/* Tombol bubble */}
      {!open && !hidden && (
        <div className={`fixed z-50 right-4 ${onPos ? 'bottom-24 md:bottom-6' : 'bottom-5'} group`}>
          <button onClick={() => setOpen(true)} aria-label={`Buka chat${unread ? `, ${unread} belum dibaca` : ''}`}
            className="relative w-14 h-14 rounded-full bg-primary text-primary-foreground shadow-lg hover:scale-105 transition-transform flex items-center justify-center">
            <MessageCircle className="w-6 h-6" />
            {unread > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[22px] h-[22px] px-1 rounded-full bg-destructive text-destructive-foreground text-xs font-bold flex items-center justify-center ring-2 ring-background">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </button>
          <button onClick={() => hideBubble(true)} title="Sembunyikan bubble (chat tetap bisa dibuka dari ikon 💬 di menu)"
            className="absolute -top-2 -left-2 w-5 h-5 rounded-full bg-card border text-muted-foreground opacity-0 group-hover:opacity-100 flex items-center justify-center" aria-label="Sembunyikan bubble chat">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Panel chat */}
      {open && (
        <div className="fixed z-[60] inset-0 sm:inset-auto sm:right-4 sm:bottom-4 sm:w-[380px] sm:h-[min(600px,calc(100vh-2rem))] bg-card sm:rounded-2xl border shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center gap-2 px-3 h-14 border-b bg-primary text-primary-foreground shrink-0">
            {activeId ? (
              <>
                <button onClick={back} className="p-1 rounded hover:bg-white/15" aria-label="Kembali"><ArrowLeft className="w-5 h-5" /></button>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold truncate leading-tight">{active?.title ?? activeTitle}</p>
                  <p className="text-[11px] opacity-85 truncate">
                    {active?.type === 'group' ? 'Semua akun di outlet ini' : active?.other ? `${active.other.role_label}${active.other.store ? ` · ${active.other.store}` : ''}` : ''}
                  </p>
                </div>
              </>
            ) : (
              <p className="font-semibold flex-1 flex items-center gap-2">
                <MessageCircle className="w-5 h-5" />Chat Toko
                <span title={live ? 'Tersambung realtime' : 'Mode cadangan: pesan dicek tiap beberapa detik'}
                  className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-300' : 'bg-white/40'}`} aria-label={live ? 'Realtime' : 'Polling'} />
              </p>
            )}
            {hidden && !activeId && (
              <button onClick={() => hideBubble(false)} className="text-[11px] underline opacity-90 mr-1">Tampilkan bubble</button>
            )}
            <button onClick={() => setOpen(false)} className="p-1 rounded hover:bg-white/15" aria-label="Tutup chat"><X className="w-5 h-5" /></button>
          </div>

          {activeId ? (
            <ChatThread key={activeId} conversationId={activeId} isGroup={active?.type === 'group'} onActivity={refresh} />
          ) : (
            <>
              <div className="flex border-b text-sm shrink-0">
                {([['chats', 'Chat'], ['contacts', 'Kontak'], ...(isAdmin ? [['admin', 'Kelola']] : [])] as [typeof view, string][]).map(([k, l]) => (
                  <button key={k} onClick={() => setView(k)} className={`flex-1 h-10 font-medium border-b-2 ${view === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground'}`}>{l}</button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto min-h-0">
                {view === 'chats' && <PushToggle variant="banner" />}
                {view === 'chats' && <ConversationList convs={convs} loading={!data} onOpen={(c) => openConversation(c.id, c.title)} onNew={() => setView('contacts')} />}
                {view === 'contacts' && (
                  <ContactList onPick={async (u) => {
                    try {
                      const { data: c } = await api.post('/chat/direct', { user_id: u.id });
                      qc.invalidateQueries({ queryKey: CHAT_LIST_KEY });
                      setView('chats');
                      openConversation(c.id, c.title);
                    } catch (e: any) {
                      toast.error(e.response?.data?.message || 'Tidak bisa membuka chat');
                    }
                  }} />
                )}
                {view === 'admin' && isAdmin && <AdminChatTools onChanged={refresh} />}
              </div>
              <div className="shrink-0"><PushToggle /></div>
              <p className="text-[11px] text-muted-foreground text-center px-3 py-1.5 border-t shrink-0">
                {data?.retention_days == null ? 'Chat Anda tidak dihapus otomatis (admin).' : `Chat yang Anda kirim otomatis terhapus setelah ${data.retention_days} hari.`}
              </p>
            </>
          )}
        </div>
      )}
    </>
  );
}

function ConversationList({ convs, loading, onOpen, onNew }: { convs: ChatConversationRow[]; loading: boolean; onOpen: (c: ChatConversationRow) => void; onNew: () => void }) {
  const { user } = useAuth();
  if (loading) return <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  return (
    <div className="divide-y">
      {convs.map((c) => {
        const lm = c.last_message;
        const preview = lm ? `${lm.user_id === user?.id ? 'Anda: ' : c.type === 'group' ? `${lm.user_name}: ` : ''}${lm.body || ''}` : 'Belum ada pesan';
        return (
          <button key={c.id} onClick={() => onOpen(c)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/60">
            <Avatar name={c.title} role={c.other?.role} group={c.type === 'group'} />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-1.5">
                <span className={`truncate text-sm ${c.unread ? 'font-bold' : 'font-medium'}`}>{c.title}</span>
                {c.other && <span className={`text-[10px] px-1.5 py-px rounded-full shrink-0 ${roleTone(c.other.role)}`}>{c.other.role_label}</span>}
              </span>
              <span className={`flex items-center gap-1 text-xs truncate ${c.unread ? 'text-foreground' : 'text-muted-foreground'}`}>
                {lm?.has_attachment && <Paperclip className="w-3 h-3 shrink-0" />}
                <span className="truncate">{preview || (lm?.has_attachment ? 'Lampiran' : '')}</span>
              </span>
            </span>
            <span className="flex flex-col items-end gap-1 shrink-0">
              {lm && <span className="text-[10px] text-muted-foreground">{chatTime(lm.created_at)}</span>}
              {c.unread > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[11px] font-bold flex items-center justify-center">{c.unread}</span>}
            </span>
          </button>
        );
      })}
      <div className="p-3">
        <Button variant="outline" className="w-full" onClick={onNew}>+ Chat pribadi baru</Button>
      </div>
    </div>
  );
}

function ContactList({ onPick }: { onPick: (u: ChatUser) => void }) {
  const [q, setQ] = useState('');
  const { data = [], isLoading } = useQuery<ChatUser[]>({
    queryKey: ['chat', 'contacts'],
    queryFn: async () => (await api.get('/chat/contacts')).data,
    staleTime: 60_000,
  });
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? data.filter((u) => `${u.name} ${u.role_label} ${u.store ?? ''}`.toLowerCase().includes(s)) : data;
  }, [data, q]);
  return (
    <div>
      <div className="p-2 sticky top-0 bg-card border-b">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama / role…" className="pl-8 h-9" />
        </div>
      </div>
      {isLoading ? (
        <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
      ) : list.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">Tidak ada akun lain di toko ini.</p>
      ) : (
        <div className="divide-y">
          {list.map((u) => (
            <button key={u.id} onClick={() => onPick(u)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/60">
              <Avatar name={u.name} role={u.role} />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium truncate">{u.name}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className={`px-1.5 py-px rounded-full text-[10px] ${roleTone(u.role)}`}>{u.role_label}</span>
                  {u.store && <span className="truncate">{u.store}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Admin: hapus chat milik akun tertentu. */
function AdminChatTools({ onChanged }: { onChanged: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<number | null>(null);
  const { data = [], isLoading } = useQuery<(ChatUser & { messages: number; last_at: string })[]>({
    queryKey: ['chat', 'admin-users'],
    queryFn: async () => (await api.get('/chat/admin/users')).data,
  });
  const purge = async (u: ChatUser & { messages: number }) => {
    if (!confirm(`Hapus semua ${u.messages} chat yang dikirim ${u.name}? Tindakan ini tidak bisa dibatalkan.`)) return;
    setBusy(u.id);
    try {
      const { data: res } = await api.delete(`/chat/admin/users/${u.id}/messages`);
      toast.success(res.message);
      qc.invalidateQueries({ queryKey: ['chat', 'admin-users'] });
      onChanged();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menghapus');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground p-3 border-b">
        <Shield className="w-4 h-4 shrink-0 text-violet-500" />
        Pembersihan otomatis: chat karyawan 7 hari, owner 30 hari. Di sini admin bisa menghapus semua chat dari akun tertentu kapan saja.
      </p>
      {isLoading ? (
        <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
      ) : data.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">Belum ada chat tersimpan.</p>
      ) : (
        <div className="divide-y">
          {data.map((u) => (
            <div key={u.id} className="flex items-center gap-3 px-3 py-2.5">
              <Avatar name={u.name} role={u.role} />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium truncate">{u.name}</span>
                <span className="text-xs text-muted-foreground">{u.role_label}{u.store ? ` · ${u.store}` : ''} · {u.messages} chat</span>
              </span>
              <Button variant="outline" size="sm" className="text-destructive" disabled={busy === u.id} onClick={() => purge(u)}>
                {busy === u.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
