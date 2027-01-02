/**
 * Clip studio: free clips for prospects who said yes to the cold email (one card per email_leads row).
 * Ashar uploads the clips, Isaiah swipes through them, and the card's chat logs every step.
 * The database sends the alerts (new yes, clips to review, changes asked, ready to send, messages).
 * Admins and sales leads only (row level security: public.sees_team()).
 */
import { MAX_FILE_BYTES, MAX_FILE_MB, uploadProblem } from '@/lib/fileLimit';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { must, supabase } from '@/lib/supabase';
import type { EmailLead, QueueRow, Stage } from './emailOutreach';

// These tables are newer than the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

export type ClipStatus = 'review' | 'approved' | 'rejected' | 'changes';
export interface Clip {
  id: number; email_lead_id: number; storage_path: string; file_name: string; size_bytes: number | null;
  status: ClipStatus; note: string; replaces: number | null; uploaded_by: string | null;
  reviewed_by: string | null; reviewed_at: string | null; created_at: string;
}
export interface ChatLine {
  id: number; email_lead_id: number; author_id: string | null; kind: 'message' | 'ask' | 'event' | 'nudge';
  body: string; resolved_at: string | null; created_at: string;
}

/** Stages a prospect is in while their free clips are being made, sent and followed up. */
export const CLIP_STAGES: Stage[] = ['yes_1', 'ready_to_build', 'building', 'built', 'delivered', 'booked'];
export const MAX_BYTES = MAX_FILE_BYTES;

export interface Board {
  leads: EmailLead[];
  /** Every clip of those leads, newest version only (a clip that was replaced drops out). */
  clips: Clip[];
  asks: ChatLine[];
  /** When Isaiah last chased each lead (nudge), to count days waiting from. */
  nudged: Map<number, string>;
}

export function useClipBoard() {
  return useQuery({
    queryKey: ['clips', 'board'],
    refetchInterval: 30_000,
    queryFn: async (): Promise<Board> => {
      const leads = must(await db.from('email_leads').select('*').in('stage', CLIP_STAGES).order('stage_at', { ascending: false })) as EmailLead[];
      const ids = leads.map((l) => l.id);
      if (!ids.length) return { leads, clips: [], asks: [], nudged: new Map() };
      const all = must(await db.from('clips').select('*').in('email_lead_id', ids).order('created_at')) as Clip[];
      const replaced = new Set(all.map((c) => c.replaces).filter(Boolean));
      const chat = must(await db.from('lead_chat').select('*').in('email_lead_id', ids).in('kind', ['ask', 'nudge'])
        .order('created_at')) as ChatLine[];
      const nudged = new Map<number, string>();
      for (const c of chat) if (c.kind === 'nudge') nudged.set(c.email_lead_id, c.created_at);
      return { leads, clips: all.filter((c) => !replaced.has(c.id)), asks: chat.filter((c) => c.kind === 'ask' && !c.resolved_at), nudged };
    },
  });
}

export function useLeadChat(leadId: number | null) {
  return useQuery({
    queryKey: ['clips', 'chat', leadId],
    enabled: leadId != null,
    refetchInterval: 15_000,
    queryFn: async () => must(await db.from('lead_chat').select('*').eq('email_lead_id', leadId!).order('created_at').order('id')) as ChatLine[],
  });
}

/** Where the lead came from: website, what to start with, the post they wrote. */
export function useLeadSource(email: string | null) {
  return useQuery({
    queryKey: ['clips', 'source', email],
    enabled: !!email,
    staleTime: 10 * 60_000,
    queryFn: async () => ((must(await db.from('email_queue')
      .select('email,pod,department,niche,source,status,business,name,website,country,hook_url,hook_text,start_with,found_on,loaded_at')
      .ilike('email', email!).limit(1)) as QueueRow[])[0] ?? null),
  });
}

/** Playable links for clips, valid for an hour, fetched in one go. */
export function useClipUrls(paths: string[]) {
  const key = [...paths].sort().join('|');
  return useQuery({
    queryKey: ['clips', 'urls', key],
    enabled: paths.length > 0,
    staleTime: 45 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('clips').createSignedUrls(paths, 3600);
      if (error) throw error;
      return new Map((data ?? []).map((d) => [d.path ?? '', d.signedUrl]));
    },
  });
}

export function useClipBadge(enabled: boolean) {
  return useQuery({ queryKey: ['clips', 'badge'], enabled, refetchInterval: 60_000, queryFn: async () => { const { data, error } = await db.rpc('clip_badge'); if (error) throw error; return Number(data) || 0; } });
}

const safeName = (n: string) => n.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(-80) || 'clip';

export function useClipActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['clips'] });
  return {
    /** Uploads one clip for a lead (optionally a new version of a clip that needed changes). */
    async upload(leadId: number, file: File, replaces?: number) {
      if (file.size > MAX_BYTES) throw new Error(`${file.name} is ${(file.size / 1048576).toFixed(0)} MB. The limit is ${MAX_FILE_MB} MB: export it smaller (1080p, H.264).`);
      const path = `${leadId}/${Date.now()}-${safeName(file.name)}`;
      const { error } = await supabase.storage.from('clips').upload(path, file, { contentType: file.type || (/\.(mp4|m4v)$/i.test(file.name) ? 'video/mp4' : 'application/octet-stream'), upsert: false });
      if (error) throw new Error(uploadProblem(error.message));
      must(await db.from('clips').insert({ email_lead_id: leadId, storage_path: path, file_name: file.name, size_bytes: file.size, replaces: replaces ?? null }).select('id'));
    },
    async review(clip: Clip, status: ClipStatus, note = '', by?: string) {
      must(await db.from('clips').update({ status, note: note.trim(), reviewed_by: by ?? null, reviewed_at: new Date().toISOString() }).eq('id', clip.id).select('id'));
    },
    async remove(clip: Clip) {
      await supabase.storage.from('clips').remove([clip.storage_path]);
      must(await db.from('clips').delete().eq('id', clip.id).select('id'));
      await refresh();
    },
    async say(leadId: number, body: string, kind: ChatLine['kind'] = 'message') {
      must(await db.from('lead_chat').insert({ email_lead_id: leadId, body: body.trim(), kind }).select('id'));
      await refresh();
    },
    async resolve(line: ChatLine) {
      must(await db.from('lead_chat').update({ resolved_at: new Date().toISOString() }).eq('id', line.id).select('id'));
      await refresh();
    },
    async stage(leadId: number, stage: Stage) {
      must(await db.from('email_leads').update({ stage, stage_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', leadId).select('id'));
      await refresh();
      await qc.invalidateQueries({ queryKey: ['email'] });
    },
    async deadline(leadId: number, date: string | null) {
      must(await db.from('email_leads').update({ deadline: date, updated_at: new Date().toISOString() }).eq('id', leadId).select('id'));
      await refresh();
    },
    refresh,
  };
}
