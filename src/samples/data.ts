/**
 * Free samples, from a prospect's yes to their meeting (database: 20261230000100_samples_pipeline.sql).
 * Every project manager sees every open sample; one takes it, makes it, uploads it and holds to send.
 * After a 10-minute undo window the card moves to `built` and the outreach engine replies from the
 * same inbox. Admins hand the meetings that come back to closers.
 */
import { MAX_FILE_BYTES, MAX_FILE_MB, uploadProblem } from '@/lib/fileLimit';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { liveChannel, must, supabase } from '@/lib/supabase';
import type { EmailLead, EmailMessage, QueueRow } from '@/data/emailOutreach';
import type { ChatLine, Clip } from '@/data/clips';
import { syncCountdowns, useTrackedCountdowns } from '@/app/widgets';

// These tables are newer than the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

export type Department = 'books' | 'build' | 'marketing';
export type Offer = 'free_cover' | 'free_read' | 'free_clips' | 'free_prototype';

export interface Sample extends EmailLead {
  department: Department | ''; offer: Offer | ''; source_link: string; niche: string; pain: string; answers: string;
  maker_note: string; yes_at: string | null; due_at: string | null; taken_by: string | null; taken_at: string | null;
  send_after: string | null; sent_at: string | null; share_token: string | null; views: number;
  first_viewed_at: string | null; last_viewed_at: string | null; meeting_time: string | null; meeting_tz: string;
  meeting_quote: string; closer_id: string | null; meeting_id: number | null; updated_at: string;
  /** The maker is waiting for their answers: the clock is stopped. */
  waiting_since: string | null;
}

export const OPEN: Sample['stage'][] = ['yes_1', 'ready_to_build', 'building'];
const TRACKED: Sample['stage'][] = [...OPEN, 'built', 'delivered', 'meeting_requested', 'booked'];

export const DEPT: Record<Department, { label: string; icon: 'book' | 'phone' | 'film'; offer: Offer }> = {
  books: { label: 'Books', icon: 'book', offer: 'free_cover' },
  build: { label: 'Build', icon: 'phone', offer: 'free_prototype' },
  marketing: { label: 'Marketing', icon: 'film', offer: 'free_clips' },
};
export const OFFER: Record<Offer, { label: string; what: string }> = {
  free_cover: { label: 'Free cover', what: 'a free book cover' },
  free_read: { label: 'Free read', what: 'a free editorial read' },
  free_clips: { label: 'Free clips', what: '3 free clips' },
  free_prototype: { label: 'App prototype', what: 'a 3-screen app prototype' },
};
export const deptOf = (s: Pick<Sample, 'department'>): Department => (s.department || 'marketing') as Department;
export const offerOf = (s: Pick<Sample, 'offer' | 'department'>): Offer => (s.offer || DEPT[deptOf(s)].offer) as Offer;
/** Priority 1: they answered our questions (6 hours). Priority 2: a plain yes (24 hours, still made the same day). */
export const priorityOf = (s: Pick<Sample, 'stage' | 'answers'>) => (s.stage === 'ready_to_build' || s.answers.trim() ? 1 : 2);
export const who = (s: Pick<Sample, 'name' | 'business' | 'email'>) => {
  const n = s.name.trim() || s.email.split('@')[0];
  return s.business.trim() && s.business.trim().toLowerCase() !== n.toLowerCase() ? `${n} · ${s.business.trim()}` : n;
};

/** Seconds left until due (negative when late), and the share of the clock still left (0–1). */
export function clockOf(s: Pick<Sample, 'due_at' | 'yes_at' | 'stage_at'>, now = Date.now()) {
  if (!s.due_at) return { left: 0, share: 0, total: 0 };
  const due = Date.parse(s.due_at);
  const start = Date.parse(s.yes_at ?? s.stage_at);
  const total = Math.max(60, (due - start) / 1000);
  const left = (due - now) / 1000;
  return { left, share: Math.max(0, Math.min(1, left / total)), total };
}
/** Green with time to spare, amber after halfway, red in the last 2 hours and when late. */
export const clockColor = (left: number, total: number) =>
  left < 0 ? '#ff453a' : left < 2 * 3600 ? '#ff6b5f' : left < total / 2 ? '#ff9f0a' : '#34d3a0';
export function hm(sec: number) {
  const a = Math.abs(sec); const h = Math.floor(a / 3600); const m = Math.floor((a % 3600) / 60);
  if (h >= 48) return `${Math.floor(h / 24)}d`;
  return h ? `${h}h ${m}m` : `${m}m`;
}
export function hms(sec: number) {
  const a = Math.max(0, Math.floor(Math.abs(sec))); const h = Math.floor(a / 3600); const m = Math.floor((a % 3600) / 60); const x = a % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`;
}

/** Re-renders every second while something on screen is counting down. */
export function useTick(on = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [on]);
  return now;
}

/** Live: any change to a card refreshes the lists within a second. */
function useLive() {
  const qc = useQueryClient();
  useEffect(() => {
    const ch = liveChannel('samples')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'email_leads' }, () => void qc.invalidateQueries({ queryKey: ['samples'] }))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clips' }, () => void qc.invalidateQueries({ queryKey: ['samples'] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [qc]);
}

export interface Board { samples: Sample[]; clips: Map<number, Clip[]> }

export function useSamples(enabled = true) {
  useLive();
  return useQuery({
    queryKey: ['samples', 'board'], enabled, refetchInterval: 60_000,
    queryFn: async (): Promise<Board> => {
      const since = new Date(Date.now() - 14 * 86400_000).toISOString();
      const open = must(await db.from('email_leads').select('*').in('stage', OPEN).order('due_at', { ascending: true, nullsFirst: false })) as Sample[];
      const after = must(await db.from('email_leads').select('*').in('stage', TRACKED.filter((s) => !OPEN.includes(s)))
        .gte('stage_at', since).order('stage_at', { ascending: false }).limit(200)) as Sample[];
      const samples = [...open, ...after];
      const ids = samples.map((s) => s.id);
      const clips = new Map<number, Clip[]>();
      if (ids.length) {
        const all = must(await db.from('clips').select('*').in('email_lead_id', ids).order('created_at')) as Clip[];
        const replaced = new Set(all.map((c) => c.replaces).filter(Boolean));
        for (const c of all) if (!replaced.has(c.id)) clips.set(c.email_lead_id, [...(clips.get(c.email_lead_id) ?? []), c]);
      }
      return { samples, clips };
    },
  });
}

/** Open samples nobody has taken, plus mine: the count on the Samples tab. */
export function useSampleBadge(enabled: boolean, me: string | undefined) {
  return useQuery({
    queryKey: ['samples', 'badge', me], enabled, refetchInterval: 60_000,
    queryFn: async () => {
      const rows = must(await db.from('email_leads').select('id,taken_by,send_after,waiting_since').in('stage', OPEN)) as Pick<Sample, 'id' | 'taken_by' | 'send_after' | 'waiting_since'>[];
      return rows.filter((r) => !r.send_after && !r.waiting_since && (!r.taken_by || r.taken_by === me)).length;
    },
  });
}

export interface SampleDetail { sample: Sample; clips: Clip[]; chat: ChatLine[]; thread: EmailMessage[]; source: QueueRow | null }

export function useSample(id: number | null) {
  useLive();
  return useQuery({
    queryKey: ['samples', 'one', id], enabled: id != null, refetchInterval: 30_000,
    queryFn: async (): Promise<SampleDetail | null> => {
      const sample = (must(await db.from('email_leads').select('*').eq('id', id!).limit(1)) as Sample[])[0];
      if (!sample) return null;
      const [all, chat, thread, source] = await Promise.all([
        db.from('clips').select('*').eq('email_lead_id', id!).order('created_at'),
        db.from('lead_chat').select('*').eq('email_lead_id', id!).order('created_at').order('id'),
        db.from('email_messages').select('*').eq('email_lead_id', id!).order('at'),
        db.from('email_queue').select('email,pod,department,niche,source,status,business,name,website,country,hook_url,hook_text,start_with,found_on,loaded_at')
          .ilike('email', sample.email).limit(1),
      ]);
      const clips = must(all) as Clip[];
      const replaced = new Set(clips.map((c) => c.replaces).filter(Boolean));
      return {
        sample, clips: clips.filter((c) => !replaced.has(c.id)), chat: must(chat) as ChatLine[],
        thread: must(thread) as EmailMessage[], source: ((source.data ?? []) as QueueRow[])[0] ?? null,
      };
    },
  });
}

/**
 * iPhone app: the maker's Lock Screen countdowns follow their cards from anywhere in the app, so a sample sent,
 * lost or handed to someone else while they're on another screen doesn't leave a stale countdown behind.
 * Runs only while this phone shows a countdown, and only reads those cards.
 */
export function useCountdownWatch(me: string | undefined) {
  const tracked = useTrackedCountdowns();
  const ids = tracked ? tracked.split(',').map(Number) : [];
  const q = useQuery({
    queryKey: ['samples', 'countdowns', tracked], enabled: !!me && ids.length > 0, refetchInterval: 60_000,
    queryFn: async () => must(await db.from('email_leads').select('id,stage,taken_by,send_after,due_at').in('id', ids)) as Pick<Sample, 'id' | 'stage' | 'taken_by' | 'send_after' | 'due_at'>[],
  });
  // Asked for by id, so a tracked card that didn't come back is gone.
  useEffect(() => { if (q.data) syncCountdowns(q.data, me, true); }, [q.data, me]);
}

/** Signed links for sample files, valid for an hour. */
export function useFileUrls(paths: string[]) {
  const key = [...paths].sort().join('|');
  return useQuery({
    queryKey: ['samples', 'urls', key], enabled: paths.length > 0, staleTime: 45 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('clips').createSignedUrls(paths, 3600);
      if (error) throw error;
      return new Map((data ?? []).filter((d) => d.signedUrl).map((d) => [d.path ?? '', d.signedUrl as string]));
    },
  });
}

export const MAX_BYTES = MAX_FILE_BYTES;
const safeName = (n: string) => n.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(-80) || 'sample';
const guessType = (f: File) => f.type || (/\.(png)$/i.test(f.name) ? 'image/png' : /\.(jpe?g)$/i.test(f.name) ? 'image/jpeg' : /\.pdf$/i.test(f.name) ? 'application/pdf' : /\.(mp4|m4v)$/i.test(f.name) ? 'video/mp4' : 'application/octet-stream');

export function useSampleActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['samples'] });
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(error.message);
    await refresh();
    return data;
  };
  return {
    refresh,
    take: (id: number) => call('take_sample', { p_lead: id }),
    /** Hold-to-send: goes to the engine in 2 minutes unless undone. */
    finish: async (id: number, note: string) => (await call('finish_sample', { p_lead: id, p_note: note })) as string,
    undo: (id: number) => call('undo_sample_send', { p_lead: id }),
    /** true: wait for their answers (the clock stops). false: there's enough, make it now. */
    wait: (id: number, on: boolean) => call('wait_for_answers', { p_lead: id, p_wait: on }),
    /** Ask for their answers again, in the same email thread. */
    askAgain: (id: number, body: string) => call('ask_again', { p_lead: id, p_body: body }),
    async upload(id: number, file: File, onProgress?: (share: number) => void) {
      if (file.size > MAX_BYTES) throw new Error(`${file.name} is ${(file.size / 1048576).toFixed(0)} MB. The limit is ${MAX_FILE_MB} MB: export it smaller (1080p, H.264).`);
      onProgress?.(0.05);
      const path = `${id}/${Date.now()}-${safeName(file.name)}`;
      const { error } = await supabase.storage.from('clips').upload(path, file, { contentType: guessType(file), upsert: false });
      if (error) throw new Error(uploadProblem(error.message));
      onProgress?.(0.9);
      must(await db.from('clips').insert({ email_lead_id: id, storage_path: path, file_name: file.name, size_bytes: file.size }).select('id'));
      onProgress?.(1);
      await refresh();
    },
    async removeFile(c: Clip) {
      await supabase.storage.from('clips').remove([c.storage_path]);
      must(await db.from('clips').delete().eq('id', c.id).select('id'));
      await refresh();
    },
    async note(id: number, body: string) {
      must(await db.from('lead_chat').insert({ email_lead_id: id, body: body.trim(), kind: 'message' }).select('id'));
      await refresh();
    },
    /** The brief: what to make it from. */
    async brief(id: number, patch: Partial<Pick<Sample, 'offer' | 'source_link' | 'niche' | 'pain' | 'answers' | 'department'>>) {
      must(await db.from('email_leads').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('id'));
      await refresh();
    },
    async lost(id: number) {
      must(await db.from('email_leads').update({ stage: 'lost', stage_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).select('id'));
      await refresh();
    },
    /** Admins: give a meeting to a closer. Makes their meeting and tells the engine to confirm it. */
    assign: (id: number, closer: string, startsISO: string, tz: string, minutes = 30) =>
      call('assign_meeting', { p_lead: id, p_closer: closer, p_starts: startsISO, p_tz: tz, p_minutes: minutes }) as Promise<number>,
    /**
     * Admins: take a meeting back within seconds of giving it out (the toast's Undo), before the invite and the
     * confirmation email go. Needs 20261231001100_samples_unassign_meeting.sql.
     */
    unassign: (id: number) => call('unassign_meeting', { p_lead: id }),
  };
}

/** Prospects a closer has been given (their meetings from outreach). */
export function useMyProspects(me: string | undefined) {
  return useQuery({
    queryKey: ['samples', 'mine', me], enabled: !!me, refetchInterval: 60_000,
    queryFn: async () => must(await db.from('email_leads').select('*').eq('closer_id', me!).order('meeting_time', { ascending: true })) as Sample[],
  });
}

/** The site link the prospect's page lives at, once it's switched on. */
export const shareLink = (s: Pick<Sample, 'share_token'>) => (s.share_token ? `https://nuuke.space/s/${s.share_token}` : null);

/**
 * Has the email with the finished sample really left? The server only moves a card on from "built" once it has.
 * Until then it is on its way, and after 10 minutes something is holding it up.
 */
export function sampleEmail(s: Pick<Sample, 'stage' | 'sent_at'>, now = Date.now()): 'sent' | 'sending' | 'stuck' | 'no' {
  if (s.stage !== 'built') return s.sent_at ? 'sent' : 'no';
  if (!s.sent_at) return 'no';
  return now - Date.parse(s.sent_at) > 10 * 60_000 ? 'stuck' : 'sending';
}

export interface Nudge { id: number; body: string; asked_by: string | null; status: 'sending' | 'sent' | 'failed'; problem: string; sent_at: string | null; created_at: string }
/** Times we asked this prospect for their answers again, newest first. */
export function useNudges(leadId: number) {
  return useQuery({
    queryKey: ['samples', 'nudges', leadId], refetchInterval: 30_000, retry: false,
    queryFn: async () => must(await db.from('sample_nudges').select('*').eq('email_lead_id', leadId).order('created_at', { ascending: false })) as Nudge[],
  });
}
/** Said yes, hasn't answered our questions, and it isn't on its way yet. */
export const noAnswers = (s: Pick<Sample, 'answers' | 'send_after'>) => !s.answers.trim() && !s.send_after;
