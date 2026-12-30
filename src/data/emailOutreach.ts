/**
 * The Outreach department: NUUKE's cold email, run by Sellbird on the server.
 * The server copies every email and reply into email_leads / email_messages every 10 minutes,
 * and carries out the approvals written to email_actions. email_queue says where each lead came
 * from (our own CRM or the nightly research) with its department, niche and hook.
 * Admins only (row level security).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { must, supabase } from '@/lib/supabase';
import type { Tone } from '@/ui/kit';

// These tables are newer than the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

export type Stage =
  | 'sent' | 'replied_no' | 'question' | 'yes_1' | 'ready_to_build' | 'building' | 'built'
  | 'delivered' | 'meeting_requested' | 'booked' | 'won' | 'lost' | 'nurture';

export interface EmailLead {
  id: number; email: string; pod: string; name: string; business: string; inbox: string;
  stage: Stage; stage_at: string; first_sent_at: string | null; last_message_at: string | null;
  last_reply_at: string | null; last_reply: string; deliverable_url: string; deadline: string | null;
  notes: string; created_at: string;
}
export interface QueueRow {
  email: string; pod: string; department: string; niche: string; source: 'crm' | 'research';
  status: 'queued' | 'loaded' | 'skipped'; business: string; name: string; website: string; country: string;
  hook_url: string; hook_text: string; start_with: string; found_on: string | null; loaded_at: string | null;
}
export interface EmailMessage {
  id: number; ext_id: string; pod: string; inbox: string; direction: 'in' | 'out'; kind: string;
  counterpart: string; subject: string; intent: string; at: string; email_lead_id: number | null; body?: string;
}

export const PODS: Record<string, { label: string; color: string; quota: number }> = {
  'expert-clips': { label: 'Expert clips', color: '#7C5CFF', quota: 40 },
  'social-growth': { label: 'Social growth', color: '#2FB98C', quota: 40 },
  'apps-product': { label: 'Apps, websites & software', color: '#0A84FF', quota: 32 },
  'ai-automation': { label: 'AI automation', color: '#F08A4B', quota: 23 },
  '3d-motion': { label: '3D, animation & film', color: '#E5508F', quota: 15 },
  partners: { label: 'Partners', color: '#8E8AA0', quota: 15 },
};
export const podLabel = (p: string) => PODS[p]?.label ?? p;
export const DAILY_QUOTA = Object.values(PODS).reduce((s, p) => s + p.quota, 0);

export const STAGE: Record<Stage, { label: string; tone: Tone; order: number }> = {
  sent: { label: 'Emailed', tone: 'neutral', order: 0 },
  replied_no: { label: 'Said no', tone: 'bad', order: 1 },
  question: { label: 'Asked a question', tone: 'info', order: 2 },
  yes_1: { label: 'Said yes · questions sent', tone: 'iris', order: 3 },
  ready_to_build: { label: 'Answered · approve deadline', tone: 'warn', order: 4 },
  building: { label: 'Building', tone: 'warn', order: 5 },
  built: { label: 'Built · deliver it', tone: 'good', order: 6 },
  delivered: { label: 'Delivered', tone: 'good', order: 7 },
  meeting_requested: { label: 'Wants a meeting · give to a closer', tone: 'iris', order: 8 },
  booked: { label: 'Call booked', tone: 'great', order: 9 },
  won: { label: 'Won', tone: 'great', order: 10 },
  lost: { label: 'Lost', tone: 'bad', order: 11 },
  nurture: { label: 'Nurture', tone: 'neutral', order: 12 },
};
/** Stages that mean the person said yes to the free item at some point. */
export const YES_STAGES: Stage[] = ['yes_1', 'ready_to_build', 'building', 'built', 'delivered', 'meeting_requested', 'booked', 'won'];
/** Stages at or past a step of the free-item path (a card that said no or went quiet never reached it). */
const PATH: Stage[] = ['yes_1', 'ready_to_build', 'building', 'built', 'delivered', 'meeting_requested', 'booked', 'won'];
export const reached = (s: Stage, at: Stage) => PATH.includes(s) && PATH.indexOf(s) >= PATH.indexOf(at);

/** Reads every row of a query, 1000 at a time (the API's page size). */
async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, cap = 50_000) {
  const out: T[] = [];
  for (let from = 0; from < cap; from += 1000) {
    const page = must(await build(from, from + 999)) as T[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

const LIVE = { refetchInterval: 60_000, staleTime: 30_000 };

export function useEmailLeads() {
  return useQuery({
    queryKey: ['email', 'leads'], ...LIVE,
    queryFn: () => all<EmailLead>((a, b) => db.from('email_leads').select('*').order('id').range(a, b)),
  });
}

/** Every email in and out (without bodies), newest first. */
export function useEmailMessages() {
  return useQuery({
    queryKey: ['email', 'messages'], ...LIVE,
    queryFn: () => all<EmailMessage>((a, b) => db.from('email_messages')
      .select('id,ext_id,pod,inbox,direction,kind,counterpart,subject,intent,at,email_lead_id')
      .order('at', { ascending: false }).range(a, b)),
  });
}

/** The whole queue, for where leads came from and what is left. */
export function useEmailQueue() {
  return useQuery({
    queryKey: ['email', 'queue'], refetchInterval: 5 * 60_000, staleTime: 120_000,
    queryFn: () => all<QueueRow>((a, b) => db.from('email_queue')
      .select('email,pod,department,niche,source,status,business,name,website,country,hook_url,hook_text,start_with,found_on,loaded_at')
      .order('id').range(a, b)),
  });
}

/** Drafts waiting for a person, with any approval already queued. */
export function useDrafts() {
  return useQuery({
    queryKey: ['email', 'drafts'], ...LIVE,
    queryFn: async () => {
      const drafts = must(await db.from('email_messages').select('*').like('ext_id', 'draft:%').order('at')) as EmailMessage[];
      const actions = must(await db.from('email_actions').select('pod,outbox_id,action,done_at,result,created_at')
        .order('created_at', { ascending: false }).limit(500)) as { pod: string; outbox_id: string; action: string; done_at: string | null; result: string | null }[];
      return drafts.map((d) => ({ ...d, action: actions.find((a) => a.pod === d.pod && `draft:${a.outbox_id}` === d.ext_id) ?? null }));
    },
  });
}

export function useThread(leadId: number | null) {
  return useQuery({
    queryKey: ['email', 'thread', leadId],
    enabled: leadId != null,
    queryFn: async () => must(await db.from('email_messages').select('*').eq('email_lead_id', leadId!).order('at')) as EmailMessage[],
  });
}

export function useEmailMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['email'] });
  return {
    /** Moves a card (Ashar's "built", "delivered", "booked"...) or saves its notes. */
    async update(id: number, patch: Partial<Pick<EmailLead, 'stage' | 'deliverable_url' | 'deadline' | 'notes'>>) {
      const row: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
      if (patch.stage) row.stage_at = new Date().toISOString();
      must(await db.from('email_leads').update(row).eq('id', id).select('id'));
      await refresh();
    },
    /** Approve, edit or reject a draft; the server sends it within 10 minutes. */
    async act(d: EmailMessage, action: 'approve' | 'edit' | 'reject', body?: string, by?: string) {
      must(await db.from('email_actions').insert({
        pod: d.pod, outbox_id: d.ext_id.replace(/^draft:/, ''), action,
        // The column can't be empty-valued (null): approve and reject send '' and the server uses the draft as written.
        body: action === 'edit' ? body ?? '' : '', requested_by: by ?? 'crm',
      }).select('id'));
      await refresh();
    },
  };
}

/** The Drive folder link the reply desk writes into a card's notes ("Drive: <url>"). */
export const driveLink = (notes: string) => notes.match(/Drive:\s*(https?:\/\/\S+)/)?.[1] ?? null;

/** YYYY-MM-DD in Pakistan time. */
export const pkDay = (iso: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date(iso));
