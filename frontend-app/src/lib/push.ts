import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/api';

/**
 * Notifikasi push ke HP/laptop (chat & lonceng) + bunyi di dalam aplikasi.
 * - Android (Chrome/Edge/Samsung Internet): bunyi walau aplikasi ditutup.
 * - iPhone/iPad iOS 16.4+: hanya bila aplikasi dipasang lewat Safari → Bagikan → "Tambah ke Layar Utama".
 */

export type PushStatus =
  | 'loading'
  | 'unsupported'      // browser tidak mendukung
  | 'ios-install'      // iPhone: perlu dipasang ke Layar Utama dulu
  | 'server-off'       // kunci VAPID belum diisi di server
  | 'denied'           // pengguna menolak izin notifikasi
  | 'off'              // belum diaktifkan di perangkat ini
  | 'on';

export const isIOS = () =>
  /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

let configCache: Promise<{ enabled: boolean; public_key: string | null }> | null = null;
const getConfig = () => {
  configCache ??= api.get('/push/config').then((r) => r.data).catch((e) => { configCache = null; throw e; });
  return configCache;
};

function keyToBytes(base64: string): Uint8Array {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ?? null;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? 'Android' : isIOS() ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : 'Perangkat';
  const br = /SamsungBrowser/i.test(ua) ? 'Samsung Internet' : /Edg\//i.test(ua) ? 'Edge' : /Chrome/i.test(ua) ? 'Chrome' : /Firefox/i.test(ua) ? 'Firefox' : /Safari/i.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${br}${isStandalone() ? ' (aplikasi)' : ''}`;
}

export async function getPushStatus(): Promise<PushStatus> {
  if (!supported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
  try {
    const cfg = await getConfig();
    if (!cfg.enabled || !cfg.public_key) return 'server-off';
  } catch {
    return 'server-off';
  }
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Minta izin & daftarkan perangkat ini. Harus dipanggil dari klik pengguna (wajib di iOS). */
export async function enablePush(): Promise<PushStatus> {
  if (!supported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
  const cfg = await getConfig();
  if (!cfg.enabled || !cfg.public_key) return 'server-off';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  // Service worker hanya aktif di build produksi (lihat main.tsx)
  const reg = (await registration()) ?? (import.meta.env.PROD ? await navigator.serviceWorker.register('/sw.js') : null);
  if (!reg) return 'unsupported';
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(cfg.public_key) as BufferSource });
  }
  await api.post('/push/subscribe', { ...sub.toJSON(), device: deviceName() });
  unlockSound();
  return 'on';
}

export async function disablePush(): Promise<void> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/** Setelah login: bila izin sudah pernah diberikan, pastikan perangkat terdaftar ke akun yang sedang login. */
export async function syncPush(): Promise<void> {
  try {
    if (!supported() || Notification.permission !== 'granted') return;
    const cfg = await getConfig();
    if (!cfg.enabled || !cfg.public_key) return;
    const reg = await registration();
    if (!reg) return;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(cfg.public_key) as BufferSource });
    }
    await api.post('/push/subscribe', { ...sub.toJSON(), device: deviceName() });
  } catch {
    /* abaikan: notifikasi push bersifat tambahan */
  }
}

/** Saat logout: lepas perangkat dari akun ini supaya akun lain di HP yang sama tidak menerima notifikasinya. */
export async function detachPush(): Promise<void> {
  try {
    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await api.post('/push/unsubscribe', { endpoint: sub.endpoint });
  } catch {
    /* abaikan */
  }
}

export function usePushStatus() {
  const [status, setStatus] = useState<PushStatus>('loading');
  const refresh = useCallback(() => { getPushStatus().then(setStatus).catch(() => setStatus('unsupported')); }, []);
  useEffect(refresh, [refresh]);
  return { status, setStatus, refresh };
}

/* ---------------- Bunyi "ting" di dalam aplikasi (tanpa file audio) ---------------- */

let ctx: AudioContext | null = null;
let lastPlay = 0;

export function unlockSound() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
  } catch {
    /* abaikan */
  }
}

/** Browser hanya mengizinkan suara setelah pengguna pernah mengetuk layar — buka kuncinya di ketukan pertama. */
if (typeof window !== 'undefined') {
  const once = () => { unlockSound(); window.removeEventListener('pointerdown', once); window.removeEventListener('keydown', once); };
  window.addEventListener('pointerdown', once);
  window.addEventListener('keydown', once);
}

const MUTE_KEY = 'inAppSoundMuted';
export const isSoundMuted = () => { try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } };
export const setSoundMuted = (m: boolean) => { try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch { /* abaikan */ } };

export function playTing(kind: 'chat' | 'alert' = 'chat') {
  if (isSoundMuted() || !ctx || ctx.state !== 'running') return;
  const now = Date.now();
  if (now - lastPlay < 1200) return; // jangan berbunyi beruntun
  lastPlay = now;
  try {
    const notes = kind === 'chat' ? [880, 1320] : [660, 880, 660];
    notes.forEach((freq, i) => {
      const t = ctx!.currentTime + i * 0.13;
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.25);
    });
    navigator.vibrate?.(kind === 'chat' ? 80 : [120, 60, 120]);
  } catch {
    /* abaikan */
  }
}
