/**
 * Search across what the signed-in person can see: leads, clients, projects and files.
 * Every query runs as them, so row-level security decides what comes back; the scopes
 * offered only cover the pages their role has.
 */
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { Lead, Role } from '@/lib/types';
import { ago, dayShort } from '@/lib/format';

// Untyped like the other email_leads readers: that table isn't in the generated types.
const db = supabase as unknown as SupabaseClient<any>;

export type Scope = 'leads' | 'clients' | 'projects' | 'files';
export const SCOPE_LABEL: Record<Scope, string> = { leads: 'Leads', clients: 'Clients', projects: 'Projects', files: 'Files' };
export type Tint = 'iris' | 'amber' | 'mint' | 'grey' | 'red';

export interface Hit {
  key: string;
  scope: Scope;
  title: string;
  sub: string;
  tag?: { label: string; tint: Tint };
  /** Where tapping it goes: an existing page of the app. */
  to: string;
  /** Circles for people, rounded squares for businesses, projects and files. */
  round: boolean;
  rank: number;
}

export interface SearchWho { id: string; role: Role; outreachCloser: boolean }

/** The scopes a role has a page for, in the order of the chips. */
export function scopesFor(role: Role): Scope[] {
  switch (role) {
    case 'admin': case 'sales': return ['leads', 'clients', 'projects', 'files'];
    case 'production': return ['clients', 'projects', 'files'];
    case 'setter': return ['leads'];
    default: return [];
  }
}

/** Safe inside a (quoted) PostgREST or() filter: no commas, brackets, quotes or % and * wildcards of the person's own. */
export const cleanTerm = (q: string) => q.replace(/[%*,()"'\\:]/g, ' ').replace(/\s+/g, ' ').trim();
const digitsOf = (q: string) => q.replace(/\D/g, '');

const PER = 8;

/** Best first: the name starts with it, then a word in it does, then it's anywhere. */
function rankOf(term: string, ...fields: (string | null | undefined)[]) {
  const t = term.toLowerCase();
  let best = 0;
  for (const f of fields) {
    const v = (f ?? '').toLowerCase();
    if (!v) continue;
    if (v.startsWith(t)) best = Math.max(best, 3);
    else if (v.split(/[\s@._-]+/).some((w) => w.startsWith(t))) best = Math.max(best, 2);
    else if (v.includes(t)) best = Math.max(best, 1);
  }
  return best;
}

const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/* ----------------------------------------------------------------- the sources */
type Source = (term: string, who: SearchWho) => Promise<Hit[]>;
const must = <T>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data ?? ([] as unknown as T); };

interface LeadRow { id: number; name: string; phone: string | null; personal_email: string | null; work_email: string | null; service: string | null; stage: string; status: string; attempts: number }
/** The dialer's leads: a salesperson's own, or all of them for an admin. */
const dialerLeads: Source = async (term, who) => {
  const like = `"%${term}%"`;
  const digits = digitsOf(term);
  const ors = [`name.ilike.${like}`, `phone.ilike.${like}`, `personal_email.ilike.${like}`, `work_email.ilike.${like}`];
  if (digits.length >= 3) ors.push(`phone_key.ilike."%${digits}%"`);
  const rows = must(await db.from('leads').select('id,name,phone,personal_email,work_email,service,stage,status,attempts')
    .or(ors.join(',')).order('id', { ascending: false }).limit(PER)) as LeadRow[];
  return rows.map((l) => ({
    key: `lead-${l.id}`, scope: 'leads', round: true,
    title: l.name || l.phone || l.personal_email || 'Lead', sub: join(l.service, l.phone ?? l.work_email ?? l.personal_email) || 'Lead',
    tag: l.stage === 'closed' ? { label: 'Closed', tint: 'grey' } : l.status === 'busy_callback' ? { label: 'Callback', tint: 'amber' }
      : l.stage === 'pipeline' ? { label: 'Pipeline', tint: 'mint' } : l.attempts === 0 ? { label: 'New', tint: 'iris' } : { label: `Call ${l.attempts + 1}`, tint: 'grey' },
    to: who.role === 'admin' ? `/admin/leads?lead=${l.id}` : `/sales/leads?lead=${l.id}`,
    rank: rankOf(term, l.name, l.personal_email, l.work_email, l.phone) || (digits && digitsOf(l.phone ?? '').includes(digits) ? 2 : 0),
  }) satisfies Hit);
};

interface SampleRow { id: number; name: string; business: string; email: string; stage: string; closer_id: string | null; department: string | null }
const SAMPLE_TAG: Record<string, [string, Tint]> = {
  sent: ['Emailed', 'grey'], replied_no: ['No', 'grey'], question: ['Question', 'amber'], yes_1: ['Said yes', 'iris'], ready_to_build: ['To make', 'iris'],
  building: ['Making', 'amber'], built: ['Ready', 'amber'], delivered: ['Sample sent', 'iris'], meeting_requested: ['Meeting?', 'amber'], booked: ['Booked', 'mint'],
  won: ['Won', 'mint'], lost: ['Lost', 'grey'], nurture: ['Nurture', 'grey'],
};
/** Outreach & samples leads (the email side). */
const sampleLeads: Source = async (term, who) => {
  const like = `"%${term}%"`;
  const rows = must(await db.from('email_leads').select('id,name,business,email,stage,closer_id,department')
    .or(`name.ilike.${like},business.ilike.${like},email.ilike.${like}`).order('stage_at', { ascending: false }).limit(PER)) as SampleRow[];
  return rows.map((s) => {
    const [label, tint] = SAMPLE_TAG[s.stage] ?? [nice(s.stage), 'grey' as Tint];
    return {
      key: `sample-${s.id}`, scope: 'leads', round: !s.business,
      title: s.name || s.business || s.email, sub: join(s.name && s.business, 'Samples', s.email) || 'Samples',
      tag: { label, tint },
      to: who.role === 'sales' && s.closer_id === who.id ? `/samples/prospect/${s.id}` : `/samples/card/${s.id}`,
      rank: rankOf(term, s.name, s.business, s.email),
    } satisfies Hit;
  });
};

interface ProspectRow { id: number; name: string; full_name: string | null; instagram: string | null; practice: string | null; status: string }
const PROSPECT_TAG: Record<string, [string, Tint]> = {
  not_sent: ['To message', 'grey'], sent: ['Messaged', 'iris'], replied: ['Replied', 'iris'], info: ['Info', 'amber'], booked: ['Booked', 'mint'],
  held: ['Held', 'mint'], no_show: ['No-show', 'red'], no: ['No', 'grey'], no_reply: ['No reply', 'grey'], no_ig: ['No Instagram', 'grey'],
};
/** The appointment setters' Instagram prospects. */
const prospects: Source = async (term, who) => {
  const like = `"%${term}%"`;
  const rows = must(await db.from('outreach_prospects').select('id,name,full_name,instagram,practice,status')
    .or(`name.ilike.${like},full_name.ilike.${like},instagram.ilike.${like},practice.ilike.${like}`).order('position').limit(PER)) as ProspectRow[];
  return rows.map((p) => {
    const [label, tint] = PROSPECT_TAG[p.status] ?? [nice(p.status), 'grey' as Tint];
    return {
      key: `prospect-${p.id}`, scope: 'leads', round: true,
      title: p.full_name || p.name, sub: join(p.full_name ? p.name : p.practice, p.instagram && `@${p.instagram.replace(/^@/, '')}`) || 'Prospect',
      tag: { label, tint },
      to: who.role === 'setter' ? `/outreach/list?p=${p.id}` : `/outreach?p=${p.id}`,
      rank: rankOf(term, p.full_name, p.name, p.instagram, p.practice),
    } satisfies Hit;
  });
};

interface ClientRow { id: string; full_name: string; email: string; phone: string | null; project_members: { project_id: number; projects: { id: number; name: string; archived_at: string | null } | null }[] }
/** Clients are people with the client role, opened on a project of theirs that you can see. */
const clients: Source = async (term) => {
  const like = `"%${term}%"`;
  const rows = must(await db.from('profiles').select('id,full_name,email,phone,project_members!inner(project_id,projects(id,name,archived_at))')
    .eq('role', 'client').or(`full_name.ilike.${like},email.ilike.${like},phone.ilike.${like}`).limit(PER)) as unknown as ClientRow[];
  return rows.flatMap((c) => {
    const projects = c.project_members.map((m) => m.projects).filter((p): p is NonNullable<typeof p> => !!p);
    const open = projects.find((p) => !p.archived_at) ?? projects[0];
    if (!open) return [];
    return [{
      key: `client-${c.id}`, scope: 'clients', round: true,
      title: c.full_name || c.email, sub: join(open.name, projects.length > 1 && `+${projects.length - 1} more`, c.email),
      tag: { label: open.archived_at ? 'Past client' : 'Client', tint: open.archived_at ? 'grey' : 'mint' },
      to: `/projects/${open.id}`, rank: rankOf(term, c.full_name, c.email),
    } satisfies Hit];
  });
};

interface ProjectRow { id: number; name: string; client_name: string | null; service: string | null; status: string; archived_at: string | null; due_on: string | null }
const PROJECT_TAG: Record<string, [string, Tint]> = { planning: ['Planning', 'iris'], active: ['Active', 'mint'], on_hold: ['On hold', 'amber'], done: ['Done', 'grey'] };
const projectsSource: Source = async (term) => {
  const like = `"%${term}%"`;
  const rows = must(await db.from('projects').select('id,name,client_name,service,status,archived_at,due_on')
    .or(`name.ilike.${like},client_name.ilike.${like},service.ilike.${like}`).order('updated_at', { ascending: false }).limit(PER)) as ProjectRow[];
  return rows.map((p) => {
    const [label, tint] = p.archived_at ? ['Archived', 'grey' as Tint] : PROJECT_TAG[p.status] ?? [nice(p.status), 'grey' as Tint];
    return {
      key: `project-${p.id}`, scope: 'projects', round: false,
      title: p.name, sub: join(p.client_name, p.service, p.due_on && !p.archived_at && `due ${dayShort(p.due_on)}`) || 'Project',
      tag: { label, tint }, to: `/projects/${p.id}`,
      // Archived projects sink below live ones that match as well.
      rank: rankOf(term, p.name, p.client_name, p.service) - (p.archived_at ? 0.5 : 0),
    } satisfies Hit;
  });
};

interface FileRow { id: number; project_id: number; title: string; kind: string; version: number; group_id: number | null; review_status: string; created_at: string; projects: { name: string } | null }
const FILE_TAG: Record<string, [string, Tint]> = { pending: ['In review', 'amber'], approved: ['Approved', 'mint'], changes_requested: ['Changes', 'red'] };
const files: Source = async (term) => {
  const rows = must(await db.from('project_files').select('id,project_id,title,kind,version,group_id,review_status,created_at,projects(name)')
    .ilike('title', `%${term}%`).order('created_at', { ascending: false }).limit(PER * 2)) as unknown as FileRow[];
  // One row per file: its newest version.
  const seen = new Set<string>();
  const latest = rows.filter((f) => { const g = `${f.project_id}:${f.group_id ?? f.id}`; if (seen.has(g)) return false; seen.add(g); return true; }).slice(0, PER);
  return latest.map((f) => {
    const [label, tint] = FILE_TAG[f.review_status] ?? [nice(f.kind), 'grey' as Tint];
    return {
      key: `file-${f.id}`, scope: 'files', round: false,
      title: f.title, sub: join(f.projects?.name, f.version > 1 && `v${f.version}`, ago(f.created_at)),
      tag: { label, tint }, to: `/projects/${f.project_id}/files/${f.id}`, rank: rankOf(term, f.title),
    } satisfies Hit;
  });
};

function sourcesFor(who: SearchWho): Partial<Record<Scope, Source[]>> {
  switch (who.role) {
    case 'admin': return { leads: [dialerLeads, sampleLeads, prospects], clients: [clients], projects: [projectsSource], files: [files] };
    case 'sales': return { leads: [dialerLeads, sampleLeads, ...(who.outreachCloser ? [prospects] : [])], clients: [clients], projects: [projectsSource], files: [files] };
    case 'production': return { clients: [clients], projects: [projectsSource], files: [files] };
    case 'setter': return { leads: [prospects] };
    default: return {};
  }
}

export interface SearchResult { hits: Hit[]; byScope: Partial<Record<Scope, number>>; failed: number }

/** Every scope at once (the chips then filter locally), up to 8 a scope, best matches first. */
export async function searchAll(raw: string, who: SearchWho): Promise<SearchResult> {
  const term = cleanTerm(raw);
  const sources = sourcesFor(who);
  const scopes = scopesFor(who.role).filter((s) => sources[s]);
  let failed = 0;
  const per = await Promise.all(scopes.map(async (scope) => {
    const lists = await Promise.all(sources[scope]!.map((src) => src(term, who).catch(() => { failed += 1; return [] as Hit[]; })));
    return lists.flat().sort((a, b) => b.rank - a.rank).slice(0, PER);
  }));
  const byScope: Partial<Record<Scope, number>> = {};
  scopes.forEach((s, i) => { byScope[s] = per[i].length; });
  if (failed && per.every((l) => !l.length)) throw new Error('Search didn\u2019t work just now. Check your connection and try again.');
  return { hits: per.flat(), byScope, failed };
}

export function useSearch(term: string, who: SearchWho | null) {
  const clean = cleanTerm(term);
  return useQuery({
    queryKey: ['search', who?.id, who?.role, who?.outreachCloser, clean.toLowerCase()],
    queryFn: () => searchAll(clean, who!),
    enabled: !!who && clean.length >= 2,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

/**
 * A search result's way into a lead: `?lead=<id>` on the leads pages opens that lead's card once,
 * then drops the parameter. Row-level security still decides whether it comes back.
 */
export function useOpenLeadFromLink(open: (lead: Lead) => void) {
  const [params, setParams] = useSearchParams();
  const id = Number(params.get('lead')) || null;
  const ref = useRef(open);
  ref.current = open;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!id) return;
    const next = new URLSearchParams(params);
    next.delete('lead');
    setParams(next, { replace: true });
    void supabase.from('leads').select('*').eq('id', id).maybeSingle().then(({ data }) => {
      if (mounted.current && data) ref.current(data as Lead);
    });
  }, [id]);
}
