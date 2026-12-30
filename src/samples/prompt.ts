/**
 * The Claude prompt for a sample: the house rules that apply to it, then its template filled in
 * from the card (who they are, what they said, the link to make it from).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { must, supabase } from '@/lib/supabase';
import { DEFAULT_RULES, type RuleSection } from './rules';
import { deptOf, offerOf, type Sample } from './data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

export interface Rule extends RuleSection { edited: { at: string; by: string | null } | null }

/** Every section, with the project managers' edits in place of the first version. */
export function useRules() {
  return useQuery({
    queryKey: ['samples', 'rules'], staleTime: 5 * 60_000,
    queryFn: async (): Promise<Rule[]> => {
      const rows = must(await db.from('sample_rules').select('key,body,updated_at,updated_by')) as { key: string; body: string; updated_at: string; updated_by: string | null }[];
      const by = new Map(rows.map((r) => [r.key, r]));
      return DEFAULT_RULES.map((d) => {
        const r = by.get(d.key);
        return r ? { ...d, body: r.body, edited: { at: r.updated_at, by: r.updated_by } } : { ...d, edited: null };
      });
    },
  });
}

export function useSaveRule() {
  const qc = useQueryClient();
  return {
    async save(key: string, body: string) {
      const d = DEFAULT_RULES.find((x) => x.key === key);
      must(await db.from('sample_rules').upsert({ key, title: d?.title ?? key, body }).select('key'));
      await qc.invalidateQueries({ queryKey: ['samples', 'rules'] });
    },
    /** Back to the first version. */
    async reset(key: string) {
      must(await db.from('sample_rules').delete().eq('key', key).select('key'));
      await qc.invalidateQueries({ queryKey: ['samples', 'rules'] });
    },
  };
}

export type Look = 'A' | 'B' | 'C';
export const LOOKS: Record<Look, { name: string; for: string }> = {
  A: { name: 'Bold & Punchy', for: 'Coaches, agents, younger audiences' },
  B: { name: 'Podcast Split + Karaoke', for: 'Podcasts and interviews' },
  C: { name: 'Calm Premium', for: 'Health, luxury real estate, therapists' },
};

/** The niche add-on a card needs, from what we know about them. */
export function nicheOf(s: Pick<Sample, 'niche' | 'business' | 'pod' | 'source_link'>): 'realestate' | 'podcast' | 'health' | null {
  const t = `${s.niche} ${s.business} ${s.source_link}`.toLowerCase();
  if (/real ?estate|realt|propert|homes?\b|listing|broker|mortgage/.test(t)) return 'realestate';
  if (/physio|chiro|dent|therap|clinic|health|doctor|medical|wellness|rehab|ortho/.test(t)) return 'health';
  if (/podcast|youtube|youtu\.be|episode|\bshow\b|interview/.test(t)) return 'podcast';
  return null;
}

export const defaultLook = (s: Pick<Sample, 'niche' | 'business' | 'pod' | 'source_link'>): Look => {
  const n = nicheOf(s);
  return n === 'health' ? 'C' : n === 'podcast' ? 'B' : 'A';
};

const strip = (t: string) => t.replace(/\s*\[S\d+\](\[S\d+\])*/g, '');

export function buildPrompt(s: Sample, rules: Rule[], look: Look = defaultLook(s)) {
  const get = (k: string) => strip(rules.find((r) => r.key === k)?.body ?? '');
  const offer = offerOf(s);
  const niche = nicheOf(s);
  const name = s.name.trim() || s.email.split('@')[0];
  const business = s.business.trim() || name;
  const nicheText = s.niche.trim() || (niche === 'realestate' ? 'real estate' : niche === 'health' ? 'health practice' : niche === 'podcast' ? 'podcast' : deptOf(s));
  const fill = (tpl: string) => tpl
    .replace(/\{prospect_name\}/g, name)
    .replace(/\{business_name\}|\{business\}/g, business)
    .replace(/\{niche\}/g, nicheText)
    .replace(/\{source_link\}/g, s.source_link.trim() || '(not given yet: find their best public video/post from their website)')
    .replace(/\{timestamps\|"find the best"\}/g, 'find the best')
    .replace(/\{pain\}/g, s.pain.trim() || '(not given: infer it from their reply below)')
    .replace(/\{answers\}/g, s.answers.trim() || '(they did not answer our questions yet)')
    .replace(/\{A\|B\|C\}/g, look)
    .replace(/\{element\}/g, 'nothing')
    .replace(/\{hex\}/g, 'their brand colour (take it from their website/logo)')
    .replace(/\{logo_link\|none\}|\{link\}/g, 'their logo from their website')
    .replace(/\{Reels\|TikTok\|Shorts\}/g, 'Reels')
    .replace(/\{comment keyword\|call\|DM\|link\}/g, 'comment keyword')
    .replace(/\{phone_or_cta_text\}/g, 'match the offer in their reply');

  const parts = [
    `You're making a free sample for ${name} (${business}), who replied yes to our email and is waiting for it. ` +
    `It has to feel made for them. Follow these house rules exactly.`,
    get('general'),
  ];
  if (offer === 'free_clips') {
    parts.push(get('clips_rules'));
    if (niche) parts.push(get(niche));
    parts.push(`Look ${look}: ${LOOKS[look].name}.`, fill(get('clips_prompt')));
  } else if (offer === 'free_cover') {
    parts.push(get('cover_rules'), fill(get('cover_prompt')));
  } else if (offer === 'free_read') {
    parts.push(get('read_rules'), fill(get('read_prompt')));
  } else {
    parts.push(get('prototype_rules'), fill(get('prototype_prompt')));
  }
  const reply = s.last_reply.trim();
  if (reply) parts.push(`Their reply to us, word for word:\n"""\n${reply.slice(0, 1500)}\n"""`);
  return parts.filter(Boolean).join('\n\n');
}

/** Opens Claude with the prompt typed in when it fits in a link; otherwise just opens Claude (it's on the clipboard). */
export function claudeLink(prompt: string) {
  const q = encodeURIComponent(prompt);
  return q.length < 7000 ? `https://claude.ai/new?q=${q}` : 'https://claude.ai/new';
}
