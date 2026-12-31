import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { liveChannel, must, rpc, supabase } from '@/lib/supabase';
import type { Notification } from '@/lib/types';
import { useToast } from '@/ui/toast';
import { celebrate } from '@/lib/celebrate';
import { useAuth } from './auth';
import { NOTIFICATIONS_CHANGED, consumeTappedPush, isNativeApp, markPushRead, pushOn, useKeepPushSaved } from './push';

interface Value {
  items: Notification[];
  unread: number;
  markAllRead: () => Promise<void>;
  markRead: (ids: number[]) => Promise<void>;
}
const Ctx = createContext<Value>({ items: [], unread: 0, markAllRead: async () => {}, markRead: async () => {} });
export const useNotifications = () => useContext(Ctx);

/* ------------------------------------------------------------ already shown on screen */
/**
 * A screen that has just shown its own toast for something you did (a deal closed in the pipeline or the dialer)
 * says so here. If the server also sends you a notification for it, that one doesn't banner or celebrate a second
 * time: it is marked read instead. If the server skips telling you about your own action, the note just expires.
 * One note covers one notification; `match` narrows it (e.g. to the deal's id).
 */
const shownHere: { kind: string; match?: Record<string, unknown>; until: number }[] = [];
/** Returns a function that takes the note back (the action failed, so no notification is coming). */
export function shownOnScreen(kind: string, match?: Record<string, unknown>, ms = 90_000) {
  const note = { kind, match, until: Date.now() + ms };
  shownHere.push(note);
  return () => { const i = shownHere.indexOf(note); if (i >= 0) shownHere.splice(i, 1); };
}
function takeShown(n: Notification) {
  const now = Date.now();
  for (let i = shownHere.length - 1; i >= 0; i--) if (shownHere[i].until < now) shownHere.splice(i, 1);
  // Only something created after the screen said so (give or take a clock's drift).
  if (Date.parse(n.created_at) < now - 120_000) return false;
  const data = (n.data && typeof n.data === 'object' && !Array.isArray(n.data) ? n.data : {}) as Record<string, unknown>;
  const i = shownHere.findIndex((s) => s.kind === n.kind && (!s.match || Object.entries(s.match).every(([k, v]) => v == null || String(data[k]) === String(v))));
  if (i < 0) return false;
  shownHere.splice(i, 1);
  return true;
}

/* ----------------------------------------------------------------- the open chat */
/**
 * Is this chat (a notification's data.conv: "p:<project>:<client|team>" or "dm:<thread>") the one on screen?
 * Chats open at /chats/p/<id>/<channel>, /chats/dm/<id>, or on the project's Messages tab (?chat=team for the team).
 */
export function isOpenConversation(conv: string, loc: { pathname: string; search: string }, isClient = false) {
  const path = loc.pathname.replace(/\/+$/, '');
  const p = conv.match(/^p:(\d+):(client|team)$/);
  if (p) {
    const [, id, channel] = p;
    const chat = path.match(/^\/chats\/p\/(\d+)(?:\/([a-z]+))?$/);
    if (chat) return chat[1] === id && (chat[2] === 'team' ? 'team' : 'client') === channel;
    const tab = path.match(/^\/projects\/(\d+)\/messages$/);
    if (tab) return tab[1] === id && (!isClient && new URLSearchParams(loc.search).get('chat') === 'team' ? 'team' : 'client') === channel;
    return false;
  }
  const dm = conv.match(/^dm:(\d+)$/);
  if (dm) {
    const chat = path.match(/^\/chats\/dm\/(\d+)$/);
    return !!chat && chat[1] === dm[1];
  }
  return false;
}

/** A system notification on the computer (or phone) when the CRM isn't the window in front. */
function desktopAlert(n: Notification, open: (n: Notification) => void) {
  if (typeof window === 'undefined' || !('Notification' in window) || window.Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  if (pushOn()) return; // the device's push notification shows it instead
  try {
    const note = new window.Notification(n.title, { body: n.body ?? undefined, tag: `nuuke-${n.id}`, icon: '/icon-192.png', requireInteraction: n.tone === 'danger' });
    note.onclick = () => { window.focus(); open(n); note.close(); };
  } catch { /* some browsers only allow this from a service worker */ }
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session, profile } = useAuth();
  const uid = session?.user.id;
  const isClient = profile?.role === 'client';
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const where = useRef(location);
  where.current = location;
  const seen = useRef<Set<number> | null>(null);
  useKeepPushSaved(!!uid);

  const query = useQuery({
    queryKey: ['notifications', uid],
    enabled: !!uid,
    refetchInterval: 30_000,
    queryFn: async () =>
      must(await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(60)),
  });

  const markRead = useCallback(async (ids: number[]) => {
    await rpc('mark_notifications_read', { p_ids: ids });
    await qc.invalidateQueries({ queryKey: ['notifications', uid] });
  }, [qc, uid]);
  const markAllRead = useCallback(async () => {
    await rpc('mark_notifications_read', {});
    await qc.invalidateQueries({ queryKey: ['notifications', uid] });
  }, [qc, uid]);

  /** Go where a notification points, inside the app (no reload). */
  const go = useCallback((link: string | null | undefined) => {
    if (!link) return;
    if (link.startsWith('/')) navigate(link);
    else if (/^https?:\/\//i.test(link)) window.location.assign(link);
  }, [navigate]);
  /** Tapping a banner or a desktop alert: it's read, and its page opens. */
  const openNote = useCallback((n: Notification) => {
    void markRead([n.id]).catch(() => {});
    go(n.link);
  }, [markRead, go]);

  // Banner anything that arrived after the app opened.
  useEffect(() => {
    if (!query.data) return;
    if (!seen.current) {
      seen.current = new Set(query.data.map((n) => n.id));
      return;
    }
    const fresh = query.data.filter((n) => !seen.current!.has(n.id)).reverse();
    // In the iPhone app with notifications on, iOS already shows its own banner for each push,
    // so a second in-app banner would show the same thing twice.
    const iosBanners = isNativeApp() && pushOn();
    for (const n of fresh) {
      seen.current.add(n.id);
      // Already read somewhere else (another device, or the chat marked it while it loaded): nothing to say.
      if (n.read_at) continue;
      // The screen already said it (your own deal closing): no second banner or confetti.
      if (takeShown(n)) { void markRead([n.id]).catch(() => {}); continue; }
      // A message in the chat you're reading is already in front of you.
      const conv = (n.data as { conv?: unknown } | null)?.conv;
      const reading = typeof conv === 'string' && isOpenConversation(conv, where.current, isClient);
      if (!reading && !iosBanners) toast({ title: n.title, body: n.body, tone: n.tone as never, onTap: () => openNote(n) });
      if (n.tone === 'celebrate') celebrate('big');
      if (!reading || document.visibilityState !== 'visible') desktopAlert(n, openNote);
    }
  }, [query.data, toast, openNote, markRead, isClient]);

  // Live updates where the project has Realtime switched on; polling covers the rest.
  useEffect(() => {
    if (!uid) return;
    const channel = liveChannel(`notifications:${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
        () => qc.invalidateQueries({ queryKey: ['notifications', uid] }))
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [uid, qc]);

  // A push tapped on this device read its notification (iPhone app), or one arrived while you're here (web push).
  useEffect(() => {
    if (!uid) return;
    const refresh = () => void qc.invalidateQueries({ queryKey: ['notifications', uid] });
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, refresh);
  }, [uid, qc]);

  // Web push (public/sw.js): a tapped notification opens here, in the app, and is marked read; a push that came in
  // while this window is in front is the in-app banner's cue to show now rather than at the next poll.
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: unknown; link?: unknown; nid?: unknown } | null;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'nuuke:push-open') {
        e.ports?.[0]?.postMessage('ok'); // "handled": the worker doesn't reload the page
        void markPushRead(d.nid);
        go(typeof d.link === 'string' ? d.link : null);
      } else if (d.type === 'nuuke:push' && uid) {
        void qc.invalidateQueries({ queryKey: ['notifications', uid] });
      }
    };
    sw.addEventListener('message', onMessage);
    try { sw.startMessages(); } catch { /* older browsers start on their own */ }
    return () => sw.removeEventListener('message', onMessage);
  }, [go, qc, uid]);

  // The tap had to load the page (?nid=…, taken off the address in main.tsx): mark it read now we know who you are.
  useEffect(() => {
    if (!uid) return;
    const nid = consumeTappedPush();
    if (nid) void markPushRead(nid);
  }, [uid]);

  const value = useMemo<Value>(() => {
    const items = query.data ?? [];
    return { items, unread: items.filter((n) => !n.read_at).length, markRead, markAllRead };
  }, [query.data, markRead, markAllRead]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
