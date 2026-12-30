/**
 * Chats: project chats (client + team, in project_messages) and staff DMs (dm_messages).
 * Reads go through RLS; writes that need rules (edit, delete, react, pin, read markers,
 * settings, starting a DM) go through the chat_* database functions. Typing and "who's here"
 * ride private Realtime topics that the database authorises with the same rules.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import { useProjects } from '@/data/projects';
import { call, liveChannel, must, supabase } from '@/lib/supabase';
import type { Profile, Role } from '@/lib/types';

const db = supabase as unknown as SupabaseClient<any>;

/* ===================================================================== vocabulary */
export type ChatKind = 'p' | 'dm';
export type Channel = 'client' | 'team';
/** A chat: a project's client or team chat, or a DM thread. */
export interface ChatRef { kind: ChatKind; id: number; channel: Channel | null }

export const refKey = (r: ChatRef) => (r.kind === 'p' ? `p:${r.id}:${r.channel}` : `dm:${r.id}`);
export const topicOf = (r: ChatRef) => `chat:${refKey(r)}`;
export const chatPath = (r: ChatRef) => (r.kind === 'p' ? `/chats/p/${r.id}/${r.channel}` : `/chats/dm/${r.id}`);
const table = (k: ChatKind) => (k === 'p' ? 'project_messages' : 'dm_messages');
/** Where a chat's files live in the "chat" bucket. */
export const folderOf = (r: ChatRef) => (r.kind === 'p' ? `p/${r.id}/${r.channel}/` : `dm/${r.id}/`);

export type AttachmentKind = 'image' | 'video' | 'file' | 'voice';
export interface Attachment {
  path: string; name: string; size: number; mime: string; kind: AttachmentKind;
  duration?: number; waveform?: number[]; width?: number; height?: number;
}
export interface Reaction { id: number; user_id: string; emoji: string }

/** A file waiting to go up with a message sent from this device. */
export interface LocalFile {
  key: string; file: Blob; name: string; kind: AttachmentKind; preview?: string; progress: number;
  duration?: number; waveform?: number[]; width?: number; height?: number; done?: Attachment;
}

export interface ChatMessage {
  id: number;
  author_id: string;
  body: string;
  created_at: string;
  reply_to: number | null;
  quote_of: number | null;
  attachments: Attachment[];
  mentions: string[];
  edited_at: string | null;
  deleted_at: string | null;
  deleted_by: string | null;
  nonce: string | null;
  chat_reactions: Reaction[];
  /** Only while this device is still sending it. */
  pending?: { state: 'sending' | 'failed'; files: LocalFile[]; error?: string };
}

export interface SummaryRow {
  kind: ChatKind; id: number; channel: Channel | null;
  title: string | null; color: string | null; client_name: string | null; client_timezone: string | null; members: string[] | null;
  last_id: number | null; last_author: string | null; last_preview: string | null; last_at: string | null; last_deleted: boolean;
  unread: number; mentions: number;
  pinned_at: string | null; muted_until: string | null; notify: 'all' | 'mentions' | 'none'; archived_at: string | null; unread_mark: boolean;
  others_read_id: number | null; others_delivered_id: number | null;
}

export interface Receipt { user_id: string; read_id: number; read_at: string | null; delivered_id: number }
export interface Pin { id: number; pinned_at: string; expires_at: string | null; pinned_by: string | null; message: Pick<ChatMessage, 'id' | 'author_id' | 'body' | 'attachments' | 'deleted_at'> }

export const isMuted = (r: Pick<SummaryRow, 'muted_until' | 'notify'>) =>
  r.notify === 'none' || (!!r.muted_until && Date.parse(r.muted_until) > Date.now()) || r.muted_until === 'infinity';

export const uuid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

/* ======================================================================= the list */
const SUMMARY = ['chat', 'summary'] as const;

/** Every chat this person can read, kept fresh by live inserts and a slow poll. */
export function useChatSummary(enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let t: number | undefined;
    const bump = () => { window.clearTimeout(t); t = window.setTimeout(() => void qc.invalidateQueries({ queryKey: SUMMARY }), 350); };
    const ch = liveChannel('chat-summary')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'project_messages' }, bump)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dm_messages' }, bump)
      .subscribe();
    return () => { window.clearTimeout(t); void supabase.removeChannel(ch); };
  }, [enabled, qc]);
  return useQuery({
    queryKey: SUMMARY,
    enabled,
    refetchInterval: 30_000,
    queryFn: () => call<SummaryRow[]>('chat_summary'),
  });
}

/** The tab bar's number: unread messages in chats that aren't muted (mentions always count).
 *  Being mounted for the whole session, it also shows staff as online (green dots) while the app is open. */
export function useChatBadge() {
  const { profile } = useAuth();
  const summary = useChatSummary(!!profile);
  useOnline();
  return useMemo(() => (summary.data ?? []).reduce((n, r) => {
    if (r.archived_at && !r.mentions) return n;
    if (isMuted(r)) return n + r.mentions;
    return n + (r.unread || (r.unread_mark ? 1 : 0));
  }, 0), [summary.data]);
}

export async function setChatState(ref: ChatRef, patch: { pinned?: boolean; muted_until?: string | null; notify?: SummaryRow['notify']; archived?: boolean; unread?: boolean }, qc: QueryClient) {
  await call('chat_set_state', { p_kind: ref.kind, p_id: ref.id, p_channel: ref.channel, p_patch: patch });
  await qc.invalidateQueries({ queryKey: SUMMARY });
}

export async function markChatRead(ref: ChatRef, qc: QueryClient) {
  await call('chat_mark_read', { p_kind: ref.kind, p_id: ref.id, p_channel: ref.channel, p_upto: null });
  await qc.invalidateQueries({ queryKey: SUMMARY });
  void qc.invalidateQueries({ queryKey: ['project-unread'] });
}

export async function startDm(users: string[], title?: string) {
  return call<number>('start_dm', { p_users: users, p_title: title ?? null });
}

/* ===================================================================== a thread */
const PAGE = 60;
const SELECT = '*, chat_reactions(id, user_id, emoji)';
export const threadKey = (r: ChatRef) => ['chat', 'thread', refKey(r)] as const;
interface ThreadData { messages: ChatMessage[]; complete: boolean }

function normalise(row: Record<string, unknown>): ChatMessage {
  return {
    ...(row as unknown as ChatMessage),
    quote_of: (row.quote_of as number | null | undefined) ?? null,
    attachments: Array.isArray(row.attachments) ? (row.attachments as Attachment[]) : [],
    mentions: (row.mentions as string[] | null) ?? [],
    chat_reactions: (row.chat_reactions as Reaction[] | undefined) ?? [],
  };
}

function scoped(ref: ChatRef) {
  const q = db.from(table(ref.kind)).select(SELECT);
  return ref.kind === 'p' ? q.eq('project_id', ref.id).eq('channel', ref.channel) : q.eq('thread_id', ref.id);
}

async function fetchPage(ref: ChatRef, before?: number) {
  let q = scoped(ref).order('id', { ascending: false }).limit(PAGE);
  if (before) q = q.lt('id', before);
  return (must(await q) as Record<string, unknown>[]).reverse().map(normalise);
}

const byId = (a: ChatMessage, b: ChatMessage) => (a.pending ? 1 : 0) - (b.pending ? 1 : 0) || a.id - b.id;

function patchThread(qc: QueryClient, ref: ChatRef, fn: (ms: ChatMessage[]) => ChatMessage[]) {
  qc.setQueryData<ThreadData>(threadKey(ref), (d) => (d ? { ...d, messages: fn(d.messages) } : d));
}

/** Put a server row in place: over its optimistic copy (same nonce) or an older copy of itself. */
function upsert(qc: QueryClient, ref: ChatRef, m: ChatMessage) {
  patchThread(qc, ref, (ms) => {
    const rest = ms.filter((x) => x.id !== m.id && !(x.pending && m.nonce && x.nonce === m.nonce));
    return [...rest, m].sort(byId);
  });
}

async function refreshOne(qc: QueryClient, ref: ChatRef, id: number) {
  const { data } = await db.from(table(ref.kind)).select(SELECT).eq('id', id).maybeSingle();
  if (data) upsert(qc, ref, normalise(data));
}

/** A chat's messages: the newest page, older pages on demand, live inserts and changes. */
export function useThread(ref: ChatRef, onArrive?: (m: ChatMessage) => void) {
  const qc = useQueryClient();
  const key = threadKey(ref);
  const arrive = useRef(onArrive);
  arrive.current = onArrive;

  const query = useQuery({
    queryKey: key,
    staleTime: 20_000,
    queryFn: async (): Promise<ThreadData> => {
      const fresh = await fetchPage(ref);
      const prev = qc.getQueryData<ThreadData>(key);
      const min = fresh[0]?.id ?? Number.POSITIVE_INFINITY;
      const older = (prev?.messages ?? []).filter((m) => !m.pending && m.id < min);
      const pending = (prev?.messages ?? []).filter((m) => m.pending && !fresh.some((f) => f.nonce && f.nonce === m.nonce));
      return { messages: [...older, ...fresh, ...pending], complete: fresh.length < PAGE || !!prev?.complete };
    },
  });

  useEffect(() => {
    const filter = ref.kind === 'p' ? `project_id=eq.${ref.id}` : `thread_id=eq.${ref.id}`;
    const mine = (row: Record<string, unknown>) => ref.kind === 'dm' || row.channel === ref.channel;
    const ch = liveChannel(`chat-thread:${refKey(ref)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: table(ref.kind), filter }, (p) => {
        const row = p.new as Record<string, unknown>;
        if (!mine(row)) return;
        const m = normalise(row);
        upsert(qc, ref, m);
        arrive.current?.(m);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: table(ref.kind), filter }, (p) => {
        const row = p.new as Record<string, unknown>;
        if (mine(row)) void refreshOne(qc, ref, Number(row.id));
      })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [ref.kind, ref.id, ref.channel, qc]);

  const loadingOlder = useRef(false);
  const loadOlder = useCallback(async () => {
    const cur = qc.getQueryData<ThreadData>(key);
    const min = cur?.messages.find((m) => !m.pending)?.id;
    if (!cur || cur.complete || !min || loadingOlder.current) return false;
    loadingOlder.current = true;
    try {
      const page = await fetchPage(ref, min);
      qc.setQueryData<ThreadData>(key, (d) => d && ({
        messages: [...page.filter((p) => !d.messages.some((m) => m.id === p.id)), ...d.messages],
        complete: page.length < PAGE,
      }));
      return page.length > 0;
    } finally {
      loadingOlder.current = false;
    }
  }, [qc, ref.kind, ref.id, ref.channel]);

  return { ...query, messages: query.data?.messages ?? [], complete: !!query.data?.complete, loadOlder };
}

/** Messages that match a search in this chat, newest first (ids only; the thread loads around them). */
export async function searchThread(ref: ChatRef, text: string) {
  const q = text.trim().replace(/[%_,()]/g, ' ');
  if (q.length < 2) return [];
  let s = db.from(table(ref.kind)).select('id').is('deleted_at', null).ilike('body', `%${q}%`).order('id', { ascending: false }).limit(100);
  s = ref.kind === 'p' ? s.eq('project_id', ref.id).eq('channel', ref.channel) : s.eq('thread_id', ref.id);
  return (must(await s) as { id: number }[]).map((r) => r.id);
}

/** Fetch single messages by id (for quotes and replies outside the loaded pages). */
export function useMessagesById(kind: ChatKind, ids: number[]) {
  const sorted = [...new Set(ids)].filter((x) => x > 0).sort((a, b) => a - b);
  return useQuery({
    queryKey: ['chat', 'byid', kind, sorted.join(',')],
    enabled: sorted.length > 0,
    staleTime: 60_000,
    queryFn: async () => (must(await db.from(table(kind)).select('id, author_id, body, attachments, deleted_at, created_at').in('id', sorted)) as Record<string, unknown>[]).map(normalise),
  });
}

/** The latest messages with files or links, for the info sheet's Media / Links / Files tabs. */
export function useChatMedia(ref: ChatRef, enabled: boolean) {
  return useQuery({
    queryKey: ['chat', 'media', refKey(ref)],
    enabled,
    queryFn: async () => {
      let q = db.from(table(ref.kind)).select('id, author_id, body, attachments, created_at').is('deleted_at', null).order('id', { ascending: false }).limit(500);
      q = ref.kind === 'p' ? q.eq('project_id', ref.id).eq('channel', ref.channel) : q.eq('thread_id', ref.id);
      return (must(await q) as Record<string, unknown>[]).map(normalise);
    },
  });
}

export function useReceipts(ref: ChatRef) {
  return useQuery({
    queryKey: ['chat', 'receipts', refKey(ref)],
    refetchInterval: 15_000,
    queryFn: () => call<Receipt[]>('chat_receipts', { p_kind: ref.kind, p_id: ref.id, p_channel: ref.channel }),
  });
}

export function usePins(ref: ChatRef) {
  return useQuery({
    queryKey: ['chat', 'pins', refKey(ref)],
    queryFn: async () => {
      const msg = ref.kind === 'p' ? 'project_messages' : 'dm_messages';
      let q = db.from('chat_pins').select(`id, pinned_at, expires_at, pinned_by, ${msg}!inner(id, author_id, body, attachments, deleted_at)`)
        .order('pinned_at', { ascending: false });
      q = ref.kind === 'p' ? q.eq(`${msg}.project_id`, ref.id).eq(`${msg}.channel`, ref.channel) : q.eq(`${msg}.thread_id`, ref.id);
      const rows = must(await q) as (Omit<Pin, 'message'> & Record<string, unknown>)[];
      const now = Date.now();
      return rows
        .filter((r) => !r.expires_at || Date.parse(r.expires_at) > now)
        .map((r) => ({ id: r.id, pinned_at: r.pinned_at, expires_at: r.expires_at, pinned_by: r.pinned_by, message: normalise(r[msg] as Record<string, unknown>) })) as Pin[];
    },
  });
}

/* ================================================================== files */
const urls = new Map<string, { url: string; until: number }>();
/** A short-lived link to a chat file. */
export function useChatUrl(path: string | null | undefined) {
  return useQuery({
    queryKey: ['chat-url', path],
    enabled: !!path,
    staleTime: 40 * 60_000,
    queryFn: async () => {
      const hit = urls.get(path!);
      if (hit && hit.until > Date.now()) return hit.url;
      const { data, error } = await db.storage.from('chat').createSignedUrl(path!, 3600);
      if (error) throw new Error(error.message);
      urls.set(path!, { url: data.signedUrl, until: Date.now() + 45 * 60_000 });
      return data.signedUrl as string;
    },
  });
}

export async function chatDownloadUrl(path: string, name: string) {
  const { data, error } = await db.storage.from('chat').createSignedUrl(path, 600, { download: name });
  if (error) throw new Error(error.message);
  return data.signedUrl as string;
}

const safeName = (n: string) => (n.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/\.{2,}/g, '.').replace(/^[-.]+/, '').slice(-80) || 'file');

/** Upload with progress (a signed upload URL, so the bucket's rules are checked when it is made). */
async function uploadFile(ref: ChatRef, f: LocalFile, onProgress: (p: number) => void, signal: AbortSignal): Promise<Attachment> {
  const path = `${folderOf(ref)}${uuid()}/${safeName(f.name)}`;
  const { data, error } = await db.storage.from('chat').createSignedUploadUrl(path);
  if (error) throw new Error(/exceeded|too large/i.test(error.message) ? 'That file is over 25 MB' : error.message);
  const headers = (db.storage as unknown as { headers?: Record<string, string> }).headers ?? {};
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', data.signedUrl);
    if (headers.apikey) xhr.setRequestHeader('apikey', headers.apikey);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = `Upload failed (${xhr.status})`;
      try { msg = JSON.parse(xhr.responseText).message ?? msg; } catch { /* not JSON */ }
      reject(new Error(xhr.status === 413 ? 'That file is over 25 MB' : msg));
    };
    xhr.onerror = () => reject(new Error('Upload failed. Check your internet and try again.'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', f.file, safeName(f.name));
    xhr.send(body);
  });
  const mime = f.file.type || 'application/octet-stream';
  return {
    path, name: f.name, size: f.file.size, mime, kind: f.kind,
    ...(f.duration ? { duration: Math.round(f.duration * 10) / 10 } : {}),
    ...(f.waveform ? { waveform: f.waveform } : {}),
    ...(f.width ? { width: f.width, height: f.height } : {}),
  };
}

const uploads = new Map<string, AbortController>();
/** Stop a file that is still going up (its message then shows Retry). */
export const cancelUpload = (key: string) => uploads.get(key)?.abort();

/* ================================================================ actions */
export interface Outgoing { body: string; files: LocalFile[]; reply_to: number | null; quote_of: number | null; mentions: string[] }

export function useChatActions(ref: ChatRef) {
  const qc = useQueryClient();
  const { profile } = useAuth();
  const me = profile?.id ?? '';

  const patchPending = useCallback((nonce: string, fn: (m: ChatMessage) => ChatMessage) =>
    patchThread(qc, ref, (ms) => ms.map((m) => (m.pending && m.nonce === nonce ? fn(m) : m))), [qc, ref]);

  const deliver = useCallback(async (m: ChatMessage) => {
    const nonce = m.nonce!;
    const out = m.pending!;
    patchPending(nonce, (x) => ({ ...x, pending: { ...x.pending!, state: 'sending', error: undefined } }));
    try {
      const atts: Attachment[] = [];
      for (const f of out.files) {
        let done = f.done;
        if (!done) {
          const ctl = new AbortController();
          uploads.set(f.key, ctl);
          try {
            done = await uploadFile(ref, f, (p) => patchPending(nonce, (x) => ({
              ...x, pending: { ...x.pending!, files: x.pending!.files.map((y) => (y.key === f.key ? { ...y, progress: p } : y)) },
            })), ctl.signal);
          } finally {
            uploads.delete(f.key);
          }
          const saved = done;
          patchPending(nonce, (x) => ({ ...x, pending: { ...x.pending!, files: x.pending!.files.map((y) => (y.key === f.key ? { ...y, progress: 1, done: saved } : y)) } }));
        }
        atts.push(done);
      }
      const row: Record<string, unknown> = {
        author_id: me, body: m.body, reply_to: m.reply_to, mentions: m.mentions, nonce, attachments: atts,
        ...(ref.kind === 'p' ? { project_id: ref.id, channel: ref.channel, quote_of: m.quote_of } : { thread_id: ref.id }),
      };
      const data = must(await db.from(table(ref.kind)).insert(row).select(SELECT).single()) as Record<string, unknown>;
      upsert(qc, ref, normalise(data));
      void qc.invalidateQueries({ queryKey: SUMMARY });
    } catch (e) {
      patchPending(nonce, (x) => ({ ...x, pending: { ...x.pending!, state: 'failed', error: (e as Error).message } }));
    }
  }, [me, patchPending, qc, ref]);

  const send = useCallback((o: Outgoing) => {
    const m: ChatMessage = {
      id: -Date.now() - Math.random(), author_id: me, body: o.body, created_at: new Date().toISOString(),
      reply_to: o.reply_to, quote_of: o.quote_of, attachments: [], mentions: o.mentions,
      edited_at: null, deleted_at: null, deleted_by: null, nonce: uuid(), chat_reactions: [],
      pending: { state: 'sending', files: o.files },
    };
    patchThread(qc, ref, (ms) => [...ms, m]);
    void deliver(m);
    return m;
  }, [deliver, me, qc, ref]);

  const retry = useCallback((m: ChatMessage) => { void deliver(m); }, [deliver]);
  const discard = useCallback((m: ChatMessage) => {
    m.pending?.files.forEach((f) => cancelUpload(f.key));
    patchThread(qc, ref, (ms) => ms.filter((x) => x !== m && !(x.pending && x.nonce === m.nonce)));
  }, [qc, ref]);

  const edit = useCallback(async (m: ChatMessage, body: string, mentions: string[]) => {
    await call('chat_edit', { p_kind: ref.kind, p_message: m.id, p_body: body, p_mentions: mentions });
    patchThread(qc, ref, (ms) => ms.map((x) => (x.id === m.id ? { ...x, body, mentions, edited_at: new Date().toISOString() } : x)));
  }, [qc, ref]);

  const remove = useCallback(async (m: ChatMessage) => {
    const files = await call<Attachment[] | null>('chat_delete', { p_kind: ref.kind, p_message: m.id });
    patchThread(qc, ref, (ms) => ms.map((x) => (x.id === m.id
      ? { ...x, body: '', attachments: [], mentions: [], quote_of: null, chat_reactions: [], deleted_at: new Date().toISOString(), deleted_by: me } : x)));
    const paths = (files ?? []).map((f) => f.path).filter(Boolean);
    if (paths.length) void db.storage.from('chat').remove(paths);
    void qc.invalidateQueries({ queryKey: ['chat', 'pins', refKey(ref)] });
    void qc.invalidateQueries({ queryKey: SUMMARY });
  }, [me, qc, ref]);

  const react = useCallback(async (m: ChatMessage, emoji: string) => {
    const had = m.chat_reactions.some((r) => r.user_id === me && r.emoji === emoji);
    const toggle = (x: ChatMessage) => ({
      ...x,
      chat_reactions: had ? x.chat_reactions.filter((r) => !(r.user_id === me && r.emoji === emoji)) : [...x.chat_reactions, { id: -Date.now(), user_id: me, emoji }],
    });
    patchThread(qc, ref, (ms) => ms.map((x) => (x.id === m.id ? toggle(x) : x)));
    try {
      await call('chat_react', { p_kind: ref.kind, p_message: m.id, p_emoji: emoji });
    } catch (e) {
      void refreshOne(qc, ref, m.id);
      throw e;
    }
  }, [me, qc, ref]);

  const pin = useCallback(async (m: Pick<ChatMessage, 'id'>, on: boolean, days = 7) => {
    await call('chat_pin', { p_kind: ref.kind, p_message: m.id, p_on: on, p_days: days });
    await qc.invalidateQueries({ queryKey: ['chat', 'pins', refKey(ref)] });
  }, [qc, ref]);

  const markRead = useCallback(async (upto?: number) => {
    await call('chat_mark_read', { p_kind: ref.kind, p_id: ref.id, p_channel: ref.channel, p_upto: upto ?? null });
    void qc.invalidateQueries({ queryKey: SUMMARY });
    void qc.invalidateQueries({ queryKey: ['project-unread'] });
  }, [qc, ref]);

  return useMemo(() => ({ send, retry, discard, edit, remove, react, pin, markRead }), [send, retry, discard, edit, remove, react, pin, markRead]);
}

/* ======================================================== typing and presence */
type Listener = (event: string, payload: Record<string, unknown>) => void;
interface Topic {
  ch: RealtimeChannel; refs: number; joined: boolean; trackers: number;
  events: Set<Listener>; presence: Set<(ids: string[]) => void>; ids: string[];
}
const topics = new Map<string, Topic>();

function acquire(name: string, me: string) {
  let t = topics.get(name);
  if (!t) {
    const ch = supabase.channel(name, { config: { private: true, broadcast: { self: false }, presence: { key: me } } });
    const entry: Topic = { ch, refs: 0, joined: false, trackers: 0, events: new Set(), presence: new Set(), ids: [] };
    ch.on('broadcast', { event: '*' }, (msg) => entry.events.forEach((l) => l(msg.event, (msg.payload ?? {}) as Record<string, unknown>)));
    ch.on('presence', { event: 'sync' }, () => {
      entry.ids = Object.keys(ch.presenceState());
      entry.presence.forEach((l) => l(entry.ids));
    });
    ch.subscribe((status) => {
      entry.joined = status === 'SUBSCRIBED';
      if (entry.joined && entry.trackers > 0) void ch.track({ at: Date.now() });
    });
    topics.set(name, entry);
    t = entry;
  }
  t.refs += 1;
  return t;
}

function release(name: string) {
  const t = topics.get(name);
  if (!t) return;
  t.refs -= 1;
  if (t.refs <= 0) {
    topics.delete(name);
    void supabase.removeChannel(t.ch);
  }
}

/** Join a private chat topic (shared by every part of the screen that asks for it). */
function useTopic(name: string | null, me: string, opts: { track?: boolean; onEvent?: Listener; onPresence?: (ids: string[]) => void }) {
  const onEvent = useRef(opts.onEvent);
  const onPresence = useRef(opts.onPresence);
  onEvent.current = opts.onEvent;
  onPresence.current = opts.onPresence;
  const track = !!opts.track;
  useEffect(() => {
    if (!name || !me) return;
    const t = acquire(name, me);
    const ev: Listener = (e, p) => onEvent.current?.(e, p);
    const pr = (ids: string[]) => onPresence.current?.(ids);
    t.events.add(ev);
    t.presence.add(pr);
    if (t.ids.length) pr(t.ids);
    if (track) {
      t.trackers += 1;
      if (t.joined) void t.ch.track({ at: Date.now() });
    }
    return () => {
      t.events.delete(ev);
      t.presence.delete(pr);
      if (track) {
        t.trackers -= 1;
        if (t.trackers === 0 && t.joined) void t.ch.untrack();
      }
      release(name);
    };
  }, [name, me, track]);
  return useCallback((event: string, payload: Record<string, unknown>) => {
    const t = name ? topics.get(name) : undefined;
    if (t?.joined) void t.ch.send({ type: 'broadcast', event, payload });
  }, [name]);
}

const TYPING_FOR = 4500;

/** Who is typing and who is here in one chat; ping() while you type. */
export function useChatLive(ref: ChatRef, onRead?: () => void) {
  const { profile } = useAuth();
  const me = profile?.id ?? '';
  const [typers, setTypers] = useState<Record<string, number>>({});
  const [here, setHere] = useState<string[]>([]);
  const topic = topicOf(ref);
  useEffect(() => { setTypers({}); setHere([]); }, [topic]);
  const send = useTopic(topic, me, {
    track: true,
    onPresence: (ids) => setHere(ids.filter((x) => x !== me)),
    onEvent: (event, p) => {
      const u = String(p.u ?? '');
      if (!u || u === me) return;
      if (event === 'typing') setTypers((t) => ({ ...t, [u]: Date.now() }));
      else if (event === 'stop') setTypers((t) => { const n = { ...t }; delete n[u]; return n; });
      else if (event === 'read') onRead?.();
    },
  });
  useEffect(() => {
    const t = window.setInterval(() => setTypers((cur) => {
      const now = Date.now();
      const keep = Object.entries(cur).filter(([, at]) => now - at < TYPING_FOR);
      return keep.length === Object.keys(cur).length ? cur : Object.fromEntries(keep);
    }), 1000);
    return () => window.clearInterval(t);
  }, []);
  const last = useRef(0);
  const ping = useCallback(() => {
    if (Date.now() - last.current < 2500) return;
    last.current = Date.now();
    send('typing', { u: me });
  }, [me, send]);
  const stop = useCallback(() => { last.current = 0; send('stop', { u: me }); }, [me, send]);
  const read = useCallback(() => send('read', { u: me }), [me, send]);
  return { typing: Object.keys(typers), here, ping, stop, read };
}

/** Typing in many chats at once, for the list. */
export function useTypingIn(names: string[]) {
  const { profile } = useAuth();
  const me = profile?.id ?? '';
  const [typing, setTyping] = useState<Record<string, Record<string, number>>>({});
  const key = names.join('|');
  useEffect(() => {
    if (!me || !key) return;
    const list = key.split('|');
    const cleanups = list.map((name) => {
      const t = acquire(name, me);
      const ev: Listener = (event, p) => {
        const u = String(p.u ?? '');
        if (!u || u === me) return;
        setTyping((cur) => {
          const row = { ...(cur[name] ?? {}) };
          if (event === 'typing') row[u] = Date.now();
          else if (event === 'stop') delete row[u];
          else return cur;
          return { ...cur, [name]: row };
        });
      };
      t.events.add(ev);
      return () => { t.events.delete(ev); release(name); };
    });
    return () => cleanups.forEach((c) => c());
  }, [key, me]);
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1500); return () => window.clearInterval(t); }, []);
  const now = Date.now();
  return (name: string) => Object.entries(typing[name] ?? {}).filter(([, at]) => now - at < TYPING_FOR).map(([u]) => u);
}

/** Staff who have the app open (green dots). Clients don't join. */
export function useOnline() {
  const { profile, isStaff } = useAuth();
  const [ids, setIds] = useState<string[]>([]);
  useTopic(isStaff ? 'chat:online' : null, profile?.id ?? '', { track: true, onPresence: setIds });
  return useMemo(() => new Set(ids), [ids]);
}

/* =========================================================== drafts, hand-offs */
/** Unsent text per person per chat on this device ("<user>:<chat>"). */
const DRAFT = 'nuuke-chat-draft:';
export function readDraft(key: string) {
  try { return localStorage.getItem(DRAFT + key) ?? ''; } catch { return ''; }
}
export function writeDraft(key: string, text: string) {
  try {
    if (text.trim()) localStorage.setItem(DRAFT + key, text);
    else localStorage.removeItem(DRAFT + key);
  } catch { /* private mode */ }
  window.dispatchEvent(new Event('nuuke-chat-drafts'));
}
export function useDrafts() {
  const read = () => {
    const out: Record<string, string> = {};
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k?.startsWith(DRAFT)) out[k.slice(DRAFT.length)] = localStorage.getItem(k) ?? '';
      }
    } catch { /* private mode */ }
    return out;
  };
  const [drafts, setDrafts] = useState(read);
  useEffect(() => {
    const on = () => setDrafts(read());
    window.addEventListener('nuuke-chat-drafts', on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener('nuuke-chat-drafts', on); window.removeEventListener('storage', on); };
  }, []);
  return drafts;
}

/** "Discuss in Team": the client message the team chat should open quoting. */
const discuss = new Map<string, number>();
export const handOffQuote = (team: ChatRef, messageId: number) => discuss.set(refKey(team), messageId);
export const takeQuote = (ref: ChatRef) => { const id = discuss.get(refKey(ref)); discuss.delete(refKey(ref)); return id ?? null; };

/* ================================================================== people */
export interface ChatMember { id: string; name: string; role: Role; badge: string; profile: Profile; member: boolean }

export function roleBadge(p: Pick<Profile, 'role' | 'is_project_manager' | 'title'>) {
  if (p.role === 'client') return 'Client';
  if (p.role === 'admin') return 'Admin';
  if (p.is_project_manager) return 'Project manager';
  if (p.role === 'sales') return 'Closer';
  if (p.role === 'setter') return 'Setter';
  return p.title?.trim() || 'Team';
}

/** Everyone who can read a chat: the project's people (no clients in a team chat) plus admins and
 *  project managers, or a DM's members. `member` marks the ones actually on the project. */
export function useChatMembers(ref: ChatRef, dmMembers?: string[] | null) {
  const people = usePeople();
  const projects = useProjects(ref.kind === 'p');
  return useMemo(() => {
    const all = (people.data ?? []) as Profile[];
    const byId = new Map(all.map((p) => [p.id, p]));
    const out = new Map<string, ChatMember>();
    const add = (p: Profile | undefined, member: boolean) => {
      if (!p || !p.is_active || out.has(p.id)) return;
      out.set(p.id, { id: p.id, name: p.full_name, role: p.role, badge: roleBadge(p), profile: p, member });
    };
    if (ref.kind === 'dm') {
      (dmMembers ?? []).forEach((id) => add(byId.get(id), true));
    } else {
      const project = projects.data?.find((p) => p.id === ref.id);
      (project?.members ?? []).forEach((m) => {
        const p = byId.get(m.profile_id);
        if (p && (ref.channel === 'client' || p.role !== 'client')) add(p, true);
      });
      all.filter((p) => p.role === 'admin' || (p.is_project_manager && p.role !== 'client')).forEach((p) => add(p, false));
    }
    const rank = (m: ChatMember) => (m.member ? 0 : 1) * 10 + (m.role === 'client' ? 0 : 1);
    return [...out.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [people.data, projects.data, ref.kind, ref.id, ref.channel, dmMembers]);
}
