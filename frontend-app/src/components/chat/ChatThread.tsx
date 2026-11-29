import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckCheck, Check, Download, FileText, Loader2, Paperclip, Send, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import {
  type ChatMessageRow, MAX_FILE_MB, chatDay, chatTime, fileUrl, fmtSize, onChatEvent, roleTone, useChatUi,
} from '@/lib/chat';

/**
 * Isi satu percakapan: bubble chat, kirim teks / gambar / file.
 * Pesan baru diambil tiap 3 detik (hanya pesan setelah id terakhir).
 */
export function ChatThread({ conversationId, isGroup, onActivity }: { conversationId: number; isGroup: boolean; onActivity: () => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const panelOpen = useChatUi((s) => s.open);
  const live = useChatUi((s) => s.live);
  const [messages, setMessages] = useState<ChatMessageRow[]>([]);
  const [otherRead, setOtherRead] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const stickBottom = useRef(true);
  const lastId = useRef(0);
  const readSent = useRef(0);
  // onActivity dari parent bisa berubah tiap render; simpan di ref agar efek tidak terulang
  const activity = useRef(onActivity);
  activity.current = onActivity;

  const scrollToBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const merge = (incoming: ChatMessageRow[]) => {
    if (!incoming.length) return;
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const next = [...prev.filter((m) => !m.pending), ...incoming.filter((m) => !seen.has(m.id))];
      next.sort((a, b) => a.id - b.id);
      return [...next, ...prev.filter((m) => m.pending)];
    });
    lastId.current = Math.max(lastId.current, ...incoming.map((m) => m.id));
  };

  const markRead = useCallback(() => {
    if (!lastId.current || lastId.current <= readSent.current || document.hidden) return;
    readSent.current = lastId.current;
    api.post(`/chat/conversations/${conversationId}/read`, { message_id: lastId.current }).then(() => activity.current()).catch(() => undefined);
  }, [conversationId]);

  // Muat awal
  useEffect(() => {
    let alive = true;
    setLoading(true); setMessages([]); lastId.current = 0; readSent.current = 0; stickBottom.current = true;
    api.get(`/chat/conversations/${conversationId}/messages`).then(({ data }) => {
      if (!alive) return;
      setMessages(data.messages);
      setOtherRead(data.other_read_id ?? 0);
      setHasOlder(data.messages.length >= 50);
      lastId.current = data.messages.length ? data.messages[data.messages.length - 1].id : 0;
      markRead();
    }).catch((e) => toast.error(e.response?.data?.message || 'Gagal memuat chat'))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [conversationId, markRead]);

  // Realtime: pesan baru / dihapus / dibaca langsung dari websocket
  useEffect(() => onChatEvent((e) => {
    if (e.conversation_id !== conversationId) return;
    if (e.kind === 'message' && e.message) {
      if (lastId.current) merge([e.message]);
      if (useChatUi.getState().open) markRead();
    } else if (e.kind === 'deleted' && e.message_id) {
      setMessages((p) => p.filter((m) => m.id !== e.message_id));
    } else if (e.kind === 'purged' && e.user_id) {
      setMessages((p) => p.filter((m) => m.user_id !== e.user_id));
    } else if (e.kind === 'read' && e.message_id && e.user_id !== user?.id) {
      setOtherRead((r) => Math.max(r, e.message_id!));
    }
  }), [conversationId, markRead, user?.id]);

  // Polling pesan baru (cadangan bila websocket tidak tersambung)
  useEffect(() => {
    if (!panelOpen) return;
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const { data } = await api.get(`/chat/conversations/${conversationId}/messages`, { params: { after_id: lastId.current || undefined } });
        if (lastId.current) merge(data.messages);
        setOtherRead(data.other_read_id ?? 0);
        if (data.messages.length) markRead();
      } catch { /* abaikan, coba lagi */ }
    }, live ? 30_000 : 3000);
    return () => clearInterval(t);
  }, [conversationId, panelOpen, markRead, live]);

  useLayoutEffect(() => {
    if (stickBottom.current) scrollToBottom();
  }, [messages, loading]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const loadOlder = async () => {
    if (!messages.length) return;
    setLoadingOlder(true);
    const el = scroller.current;
    const prevHeight = el?.scrollHeight ?? 0;
    try {
      const { data } = await api.get(`/chat/conversations/${conversationId}/messages`, { params: { before_id: messages[0].id } });
      setHasOlder(data.messages.length >= 50);
      stickBottom.current = false;
      setMessages((prev) => [...data.messages, ...prev]);
      requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - prevHeight; });
    } finally {
      setLoadingOlder(false);
    }
  };

  const pickFile = (f: File | null | undefined) => {
    if (!f) return;
    if (f.size > MAX_FILE_MB * 1024 * 1024) {
      toast.error(`File maksimal ${MAX_FILE_MB} MB`);
      return;
    }
    setFile(f);
    setPreview(f.type.startsWith('image/') ? URL.createObjectURL(f) : null);
  };

  const clearFile = () => {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null); setPreview(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  const send = async () => {
    const body = text.trim();
    if ((!body && !file) || sending || !user) return;
    const tempId = Date.now() * 1000;
    const temp: ChatMessageRow = {
      id: tempId, conversation_id: conversationId, user_id: user.id, user: { id: user.id, name: user.name, role: user.role },
      body: body || null, attachment_name: file?.name, attachment_size: file?.size, is_image: !!file?.type.startsWith('image/'),
      attachment_url: preview, created_at: new Date().toISOString(), pending: true,
    };
    stickBottom.current = true;
    setMessages((p) => [...p, temp]);
    const form = new FormData();
    if (body) form.append('body', body);
    if (file) form.append('file', file);
    setText(''); setSending(true);
    const sentFile = file;
    setFile(null); setPreview(null);
    if (fileInput.current) fileInput.current.value = '';
    try {
      const { data } = await api.post(`/chat/conversations/${conversationId}/messages`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setMessages((p) => p.filter((m) => m.id !== tempId));
      merge([data]);
      readSent.current = data.id;
      activity.current();
    } catch (e: any) {
      setMessages((p) => p.filter((m) => m.id !== tempId));
      setText(body);
      if (sentFile) pickFile(sentFile);
      const err = e.response?.data;
      toast.error(err?.errors?.file?.[0] || err?.message || 'Pesan gagal dikirim');
    } finally {
      setSending(false);
    }
  };

  const remove = async (m: ChatMessageRow) => {
    if (!confirm('Hapus pesan ini untuk semua orang?')) return;
    try {
      await api.delete(`/chat/messages/${m.id}`);
      setMessages((p) => p.filter((x) => x.id !== m.id));
      activity.current();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menghapus');
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div ref={scroller} onScroll={onScroll} className="flex-1 overflow-y-auto px-3 py-2 space-y-1 bg-secondary/20">
        {loading ? (
          <div className="h-full flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        ) : messages.length === 0 ? (
          <p className="h-full flex items-center justify-center text-sm text-muted-foreground text-center px-6">Belum ada pesan. Mulai obrolan 👋</p>
        ) : (
          <>
            {hasOlder && (
              <div className="flex justify-center py-1">
                <button onClick={loadOlder} className="text-xs text-primary hover:underline" disabled={loadingOlder}>
                  {loadingOlder ? 'Memuat…' : 'Muat pesan sebelumnya'}
                </button>
              </div>
            )}
            {messages.map((m, i) => {
              const mine = m.user_id === user?.id;
              const prev = messages[i - 1];
              const newDay = !prev || chatDay(prev.created_at) !== chatDay(m.created_at);
              const sameSender = prev && !newDay && prev.user_id === m.user_id
                && new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < 5 * 60_000;
              const url = m.pending ? m.attachment_url ?? '' : fileUrl(m.attachment_url);
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="flex justify-center py-2">
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-card border text-muted-foreground">{chatDay(m.created_at)}</span>
                    </div>
                  )}
                  <div className={`group flex ${mine ? 'justify-end' : 'justify-start'} ${sameSender ? '' : 'pt-1.5'}`}>
                    <div className={`max-w-[82%] ${mine ? 'items-end' : 'items-start'} flex flex-col`}>
                      {!mine && !sameSender && (
                        <div className="flex items-center gap-1.5 mb-0.5 px-1">
                          <span className="text-xs font-semibold">{m.user?.name ?? 'Akun dihapus'}</span>
                          <span className={`text-[10px] px-1.5 py-px rounded-full font-medium ${roleTone(m.user?.role)}`}>{m.sender_role || 'Karyawan'}</span>
                        </div>
                      )}
                      <div className={`relative rounded-2xl px-3 py-1.5 text-sm shadow-sm ${mine ? 'bg-primary text-primary-foreground rounded-br-md' : 'bg-card border rounded-bl-md'} ${m.pending ? 'opacity-70' : ''}`}>
                        {m.attachment_name && (m.is_image && url ? (
                          <button onClick={() => setZoom(url)} className="block -mx-1 mt-0.5 mb-1">
                            <img src={url} alt={m.attachment_name} className="rounded-lg max-h-56 max-w-full object-cover" loading="lazy" />
                          </button>
                        ) : (
                          <a href={url || undefined} target="_blank" rel="noreferrer" download={m.attachment_name}
                            className={`flex items-center gap-2 rounded-lg p-2 my-0.5 ${mine ? 'bg-primary-foreground/15' : 'bg-secondary'}`}>
                            <FileText className="w-5 h-5 shrink-0" />
                            <span className="min-w-0">
                              <span className="block truncate max-w-[180px] font-medium">{m.attachment_name}</span>
                              <span className="block text-[11px] opacity-75">{fmtSize(m.attachment_size)}</span>
                            </span>
                            <Download className="w-4 h-4 shrink-0" />
                          </a>
                        ))}
                        {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                        <span className={`flex items-center justify-end gap-1 text-[10px] mt-0.5 ${mine ? 'text-primary-foreground/75' : 'text-muted-foreground'}`}>
                          {chatTime(m.created_at)}
                          {mine && !isGroup && (m.pending ? <Loader2 className="w-3 h-3 animate-spin" /> : m.id <= otherRead ? <CheckCheck className="w-3.5 h-3.5" aria-label="Dibaca" /> : <Check className="w-3.5 h-3.5" aria-label="Terkirim" />)}
                        </span>
                        {!m.pending && (mine || isAdmin) && (
                          <button onClick={() => remove(m)} aria-label="Hapus pesan"
                            className={`absolute top-1 ${mine ? '-left-7' : '-right-7'} p-1 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10 opacity-0 group-hover:opacity-100 focus:opacity-100`}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </Fragment>
              );
            })}
          </>
        )}
      </div>

      {/* Lampiran terpilih */}
      {file && (
        <div className="flex items-center gap-2 px-3 py-2 border-t bg-card">
          {preview ? <img src={preview} alt="" className="w-12 h-12 rounded object-cover" /> : <FileText className="w-8 h-8 text-primary" />}
          <div className="flex-1 min-w-0 text-xs">
            <p className="font-medium truncate">{file.name}</p>
            <p className="text-muted-foreground">{fmtSize(file.size)}</p>
          </div>
          <button onClick={clearFile} className="p-1 rounded hover:bg-secondary" aria-label="Batal lampiran"><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="flex items-end gap-1.5 p-2 border-t bg-card">
        <input ref={fileInput} type="file" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])}
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.zip,.rar,.mp3,.m4a,.mp4,.mov" />
        <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => fileInput.current?.click()} aria-label="Lampirkan gambar / file">
          <Paperclip className="w-5 h-5" />
        </Button>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          onPaste={(e) => { const f = Array.from(e.clipboardData.files)[0]; if (f) { e.preventDefault(); pickFile(f); } }}
          rows={1}
          placeholder="Tulis pesan…"
          className="flex-1 resize-none max-h-28 min-h-[36px] rounded-xl border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          aria-label="Tulis pesan"
        />
        <Button size="icon" className="h-9 w-9 shrink-0 rounded-full" onClick={send} disabled={sending || (!text.trim() && !file)} aria-label="Kirim">
          <Send className="w-4 h-4" />
        </Button>
      </div>

      {zoom && (
        <div className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4" onClick={() => setZoom(null)}>
          <img src={zoom} alt="" className="max-w-full max-h-full rounded-lg" />
          <a href={zoom} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="absolute top-4 right-16 p-2 rounded-full bg-white/15 text-white" aria-label="Buka gambar"><Download className="w-5 h-5" /></a>
          <button className="absolute top-4 right-4 p-2 rounded-full bg-white/15 text-white" aria-label="Tutup"><X className="w-5 h-5" /></button>
        </div>
      )}
    </div>
  );
}
