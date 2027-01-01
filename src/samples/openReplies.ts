/**
 * Replies that aren't a yes and aren't a plain no (database: 20270102000000_open_replies.sql).
 * sales: a salesperson takes over. away: back on a date, and the first email goes again that morning.
 * care: angry or legal, admins only. The server sorts them, sends the answers and does the resends.
 */
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { liveChannel, must, supabase } from '@/lib/supabase';
import type { EmailMessage } from '@/data/emailOutreach';
import type { Sample } from './data';

// Newer than the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

export type ReplyStatus = 'new' | 'mine' | 'sending' | 'answered' | 'later' | 'done' | 'waiting' | 'no_date' | 'sent' | 'skipped';
export type Outcome = 'sample' | 'meeting' | 'no' | 'later' | 'by_hand';
export interface OpenReply {
  id: number; email_lead_id: number; kind: 'sales' | 'away' | 'care'; why: string; said: string; said_at: string; status: ReplyStatus;
  owner_id: string | null; taken_at: string | null; back_on: string | null; follow_on: string | null; answer: string; answered_at: string | null;
  problem: string; outcome: '' | Outcome; can_send: boolean; created_at: string; updated_at: string;
  lead: Pick<Sample, 'id' | 'name' | 'email' | 'business' | 'department' | 'offer' | 'inbox' | 'pod' | 'stage' | 'niche' | 'source_link'>;
}
const COLS = '*, lead:email_leads!inner(id,name,email,business,department,offer,inbox,pod,stage,niche,source_link)';

/** Still somebody's job. */
export const isOpen = (r: Pick<OpenReply, 'kind' | 'status'>) => (r.kind === 'sales' && ['new', 'mine', 'sending'].includes(r.status)) || (r.kind === 'care' && r.status === 'new');

export function useOpenReplies(enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const ch = liveChannel('open-replies')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'open_replies' }, () => void qc.invalidateQueries({ queryKey: ['open-replies'] })).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [qc, enabled]);
  return useQuery({
    queryKey: ['open-replies', 'list'], enabled, refetchInterval: 60_000,
    queryFn: async () => must(await db.from('open_replies').select(COLS).order('said_at', { ascending: false }).limit(500)) as OpenReply[],
  });
}

/** The red number: mine and nobody's for a salesperson, every open one for an admin. */
export function useReplyBadge(enabled: boolean, me: string | undefined, admin: boolean) {
  return useQuery({
    queryKey: ['open-replies', 'badge', me, admin], enabled: enabled && !!me, refetchInterval: 60_000, retry: false,
    queryFn: async () => {
      const rows = must(await db.from('open_replies').select('kind,status,owner_id').in('status', ['new', 'mine', 'sending'])) as Pick<OpenReply, 'kind' | 'status' | 'owner_id'>[];
      return rows.filter((r) => isOpen(r) && r.status !== 'sending' && (admin || !r.owner_id || r.owner_id === me)).length;
    },
  });
}

export function useOpenReply(id: number | null) {
  return useQuery({
    queryKey: ['open-replies', 'one', id], enabled: id != null, refetchInterval: 20_000,
    queryFn: async () => {
      const reply = (must(await db.from('open_replies').select(COLS).eq('id', id!).limit(1)) as OpenReply[])[0];
      if (!reply) return null;
      const thread = must(await db.from('email_messages').select('*').eq('email_lead_id', reply.email_lead_id).order('at', { ascending: true }).limit(60)) as EmailMessage[];
      const drafts = thread.filter((m) => m.ext_id.startsWith('draft:'));
      return { reply, thread: thread.filter((m) => !m.ext_id.startsWith('draft:')), draft: drafts[drafts.length - 1]?.body ?? '' };
    },
  });
}

export function useReplyActions() {
  const qc = useQueryClient();
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { error } = await db.rpc(fn, args);
    if (error) throw new Error(error.message);
    await Promise.all([qc.invalidateQueries({ queryKey: ['open-replies'] }), qc.invalidateQueries({ queryKey: ['samples'] }), qc.invalidateQueries({ queryKey: ['admin-today'] })]);
  };
  return {
    take: (id: number) => call('take_open_reply', { p_id: id }),
    give: (id: number, user: string) => call('give_open_reply', { p_id: id, p_user: user }),
    answer: (id: number, body: string) => call('answer_open_reply', { p_id: id, p_body: body }),
    finish: (id: number, outcome: Outcome, day?: string) => call('finish_open_reply', { p_id: id, p_outcome: outcome, p_day: day ?? null }),
    /** The day we write again; null = never. */
    backOn: (id: number, day: string | null) => call('set_back_on', { p_id: id, p_day: day }),
    /** Move anyone: to a salesperson, the sample makers, meetings, a day, or closed. */
    place: (lead: number, to: 'sales' | 'sample' | 'meeting' | 'no' | 'away', user?: string | null, day?: string | null) => call('place_person', { p_lead: lead, p_to: to, p_user: user ?? null, p_day: day ?? null }),
  };
}

/* ------------------------------------------------- everyone who wrote back (20270102180000_everyone_replied.sql) */
export type Place = 'nobody' | 'sales' | 'sample' | 'sent' | 'meeting' | 'answered' | 'away' | 'auto' | 'no';
export interface Person {
  lead_id: number; name: string; email: string; department: string; pod: string; inbox: string; stage: string; said: string; said_at: string | null; ours_at: string | null;
  place: Place; why: string; owner_id: string | null; next_on: string | null; reply_id: number | null; problem: string; stopped: boolean;
}
export interface MailboxCheck { address: string; ok: boolean; problem: string; checked_at: string }

export function useEveryone(enabled: boolean) {
  return useQuery({
    queryKey: ['open-replies', 'everyone'], enabled, refetchInterval: 60_000,
    queryFn: async () => {
      const [people, boxes] = await Promise.all([db.rpc('everyone_replied'), db.from('mailbox_checks').select('address,ok,problem,checked_at').order('address')]);
      return { people: must(people) as Person[], boxes: must(boxes) as MailboxCheck[] };
    },
  });
}
