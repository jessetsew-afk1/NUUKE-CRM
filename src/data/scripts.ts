/**
 * Call scripts: which script a lead gets, and its words with the lead's and the rep's details
 * filled in. Admins edit them on the Scripts page; every rep reads them in the dialer.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { must, rpc, supabase } from '@/lib/supabase';
import type { Lead } from '@/lib/types';

export type ScriptScope = 'sheet' | 'platform' | 'service' | 'default';
export interface ScriptSection { key: string; label: string; body: string }
export interface CallScript {
  id: number; scope: ScriptScope; scope_value: string | null; brand: string; title: string;
  sections: ScriptSection[]; active: boolean; updated_by: string | null; updated_at: string;
}

/** The chips across the top of the panel, in this order. Other sections follow. */
export const SECTION_ORDER = ['opener', 'front_desk', 'objections', 'voicemail', 'close'] as const;
export const SECTION_CHIP: Record<string, string> = {
  opener: 'Opener', front_desk: 'Front desk', objections: 'Objections', voicemail: 'Voicemail', close: 'Close',
};
export const chipLabel = (s: ScriptSection) => SECTION_CHIP[s.key] ?? s.label.split(' — ')[0];

/** Every token a script can use, with what it means (shown in the editor). */
export const TOKENS: { token: string; means: string }[] = [
  { token: '{first name}', means: 'First name from the lead\'s name ("Dr." and letters like MD are dropped)' },
  { token: '{last name}', means: 'Last name from the lead\'s name' },
  { token: '{name}', means: 'The "Name" column, or the lead\'s full name' },
  { token: '{practice}', means: 'The "Practice" column' },
  { token: '{topic}', means: 'The "Topic" column' },
  { token: '{video title}', means: 'The "Video title" column' },
  { token: '{video url}', means: 'The "Video URL" column' },
  { token: '{time zone}', means: 'The "Time zone" column' },
  { token: '{my name}', means: 'The rep\'s first name' },
  { token: '{my full name}', means: 'The rep\'s full name' },
  { token: '{my number}', means: 'The rep\'s callback number (My agent page), else (307) 364-4418' },
  { token: '{call opener}', means: 'The Call opener the dialer writes from the lead\'s own query (Message ideas)' },
];
export const DEFAULT_CALLBACK = '(307) 364-4418';

export function useCallScripts() {
  return useQuery({
    queryKey: ['call-scripts'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const rows = must(await supabase.from('call_scripts').select('*').order('scope').order('scope_value').order('id'));
      return rows.map((r) => ({ ...r, sections: normSections(r.sections) })) as CallScript[];
    },
  });
}

export function normSections(v: unknown): ScriptSection[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x, i) => ({ key: String(x.key ?? `section_${i + 1}`), label: String(x.label ?? ''), body: String(x.body ?? '') }));
}

export function useSaveScript() {
  const qc = useQueryClient();
  return {
    save: async (s: Partial<CallScript> & { scope: ScriptScope }) => {
      const row = {
        scope: s.scope, scope_value: s.scope === 'default' ? null : (s.scope_value ?? '').trim() || null, brand: s.brand ?? 'nuuke',
        title: s.title ?? '', sections: (s.sections ?? []) as never, active: s.active ?? true,
      };
      if (s.scope !== 'default' && !row.scope_value) throw new Error('Pick what this script is for');
      const res = s.id
        ? must(await supabase.from('call_scripts').update(row).eq('id', s.id).select().single())
        : must(await supabase.from('call_scripts').insert(row).select().single());
      await qc.invalidateQueries({ queryKey: ['call-scripts'] });
      return res;
    },
    remove: async (id: number) => {
      must(await supabase.from('call_scripts').delete().eq('id', id).select());
      await qc.invalidateQueries({ queryKey: ['call-scripts'] });
    },
  };
}

/* ------------------------------------------------------------------ which script */
const fieldsOf = (lead: Lead) => ((lead.details as { fields?: { label: string; value: string }[] } | null)?.fields ?? []);
export function field(lead: Lead, label: string) {
  const f = fieldsOf(lead).find((x) => x.label.trim().toLowerCase() === label.toLowerCase());
  return f?.value?.trim() ? f.value.trim() : null;
}

/** A lead can carry its own opener: details.call_script, or a column labelled "Opener". */
export function leadOpener(lead: Lead): string | null {
  const d = lead.details as { call_script?: unknown } | null;
  if (typeof d?.call_script === 'string' && d.call_script.trim()) return d.call_script.trim();
  return field(lead, 'Opener');
}

export interface Resolved {
  script: CallScript | null;
  sections: ScriptSection[];
  /** Where the words come from, for the panel's subtitle. */
  source: string;
  openerFromLead: boolean;
}

/** First match wins: the lead's own opener, then sheet → platform → service → default. */
export function resolveScript(lead: Lead, scripts: CallScript[], sheetName?: string | null): Resolved {
  const brand = (lead as { brand?: string | null }).brand ?? 'nuuke';
  const live = scripts.filter((s) => s.active && (s.brand ?? 'nuuke') === brand);
  const eq = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  const pick = (lead.sheet_id != null ? live.find((s) => s.scope === 'sheet' && s.scope_value === String(lead.sheet_id)) : undefined)
    ?? live.find((s) => s.scope === 'platform' && eq(s.scope_value, lead.platform))
    ?? live.find((s) => s.scope === 'service' && eq(s.scope_value, lead.service))
    ?? live.find((s) => s.scope === 'default')
    ?? null;
  // Nothing at all (or no opener in it): the dialer's own Call opener, so no card is ever empty.
  let sections = pick?.sections.filter((s) => s.body.trim()) ?? [];
  if (!sections.some((s) => s.key === 'opener')) sections = [{ key: 'opener', label: 'Opener', body: '{call opener}' }, ...sections];
  const own = leadOpener(lead);
  if (own) sections = sections.map((s) => (s.key === 'opener' ? { ...s, label: 'Opener (written for this lead)', body: own } : s));
  sections = [...sections].sort((a, b) => rank(a.key) - rank(b.key));
  const source = !pick ? 'Call opener'
    : pick.scope === 'sheet' ? `${pick.title || 'Script'} · ${sheetName ?? 'this sheet'}`
    : pick.scope === 'default' ? (pick.title || 'Default script')
    : `${pick.title || 'Script'} · ${pick.scope_value}`;
  return { script: pick, sections, source, openerFromLead: !!own };
}
const rank = (k: string) => { const i = (SECTION_ORDER as readonly string[]).indexOf(k); return i < 0 ? 99 : i; };

/* ------------------------------------------------------------------------- tokens */
const HONORIFIC = /^(dr|doctor|mr|mrs|ms|miss|mx|prof|professor)\.?$/i;
const LETTERS = /^(md|do|phd|nd|dc|np|pa|pa-c|rn|bsn|msn|dnp|dds|dmd|od|dpt|pt|pharmd|lac|l\.ac\.?|ms|ma|mph|mba|rd|rdn|lcsw|lmft|lpc|psyd|facog|faap|jr\.?|sr\.?|ii|iii|iv)$/i;
/** "Dr. Anna M. Garrett, PharmD" → Anna / Garrett. */
export function splitName(full: string | null | undefined) {
  const main = (full ?? '').split(',')[0].replace(/\s+/g, ' ').trim();
  let words = main.split(' ').filter(Boolean);
  while (words.length && HONORIFIC.test(words[0])) words = words.slice(1);
  while (words.length > 1 && LETTERS.test(words[words.length - 1].replace(/[.,]$/, ''))) words = words.slice(0, -1);
  return { first: words[0] ?? null, last: words.length > 1 ? words[words.length - 1] : null };
}

export interface TokenCtx { lead: Lead; repName: string | null | undefined; repNumber: string | null | undefined; callOpener: string }
export type Piece = { text: string } | { missing: string };

export function tokenValues(c: TokenCtx): Record<string, string | null> {
  const { first, last } = splitName(c.lead.name);
  return {
    'first name': first, 'last name': last,
    name: field(c.lead, 'Name') ?? (c.lead.name?.trim() || null),
    practice: field(c.lead, 'Practice'), topic: field(c.lead, 'Topic'),
    'video title': field(c.lead, 'Video title'), 'video url': field(c.lead, 'Video URL'), 'time zone': field(c.lead, 'Time zone'),
    'my name': c.repName?.trim().split(/\s+/)[0] || null, 'my full name': c.repName?.trim() || null,
    'my number': c.repNumber?.trim() || DEFAULT_CALLBACK,
    'call opener': c.callOpener || null,
  };
}

/** The words split into plain text and gaps ({topic} with no topic), so gaps can be shown in red. */
export function fill(body: string, values: Record<string, string | null>): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of body.matchAll(/\{([a-z][a-z ]*?)\}/gi)) {
    const key = m[1].trim().toLowerCase();
    if (!(key in values)) continue; // not a token we know: leave the braces as written
    if (m.index! > last) out.push({ text: body.slice(last, m.index) });
    const v = values[key];
    out.push(v ? { text: v } : { missing: key });
    last = m.index! + m[0].length;
  }
  if (last < body.length) out.push({ text: body.slice(last) });
  return out;
}

/* ----------------------------------------------------------------- their local time */
const ZONES: Record<string, string> = {
  eastern: 'America/New_York', et: 'America/New_York', est: 'America/New_York', edt: 'America/New_York',
  central: 'America/Chicago', ct: 'America/Chicago', cst: 'America/Chicago', cdt: 'America/Chicago',
  mountain: 'America/Denver', mt: 'America/Denver', mst: 'America/Denver', mdt: 'America/Denver',
  arizona: 'America/Phoenix', pacific: 'America/Los_Angeles', pt: 'America/Los_Angeles', pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles',
  alaska: 'America/Anchorage', hawaii: 'Pacific/Honolulu',
};
/** "2:14 PM Eastern", and whether it's office hours (9 to 5) there. */
export function leadLocalTime(lead: Lead, now = new Date()) {
  const raw = field(lead, 'Time zone');
  if (!raw) return null;
  const word = raw.toLowerCase().replace(/\(.*\)/, '').replace(/time|zone|standard|daylight/g, '').trim();
  const tz = ZONES[word] ?? ZONES[word.split(/\s+/)[0]] ?? (/^[A-Za-z]+\/[A-Za-z_]+$/.test(raw.trim()) ? raw.trim() : null);
  if (!tz) return null;
  try {
    const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(now);
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(now));
    const day = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now);
    return { time, label: raw.trim(), open: hour >= 9 && hour < 17 && day !== 'Sat' && day !== 'Sun' };
  } catch { return null; }
}

/* --------------------------------------------------------------------- the email */
export const EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
export const captureLeadEmail = (leadId: number, email: string) =>
  rpc<Lead>('capture_lead_email', { p_lead: leadId, p_email: email.trim() });
