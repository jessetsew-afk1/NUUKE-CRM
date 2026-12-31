/** Texting through the rep's own Zoom number: who is connected, connecting, and sending. */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/app/auth';
import { rpc, supabase } from '@/lib/supabase';
import type { Json } from '@/lib/database.types';

export interface ZoomLink { profile_id: string; phone_number: string; connected_at: string; last_error: string | null }

/** Call the zoom-texts function; its own words come back when it says no. */
async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('zoom-texts', { body });
  if (error) {
    const said = await (error as { context?: Response }).context?.json?.().then((j: { error?: string }) => j.error, () => null);
    throw new Error(said || "Couldn't reach Zoom. Check Zoom before you try again, in case it was sent.");
  }
  return data as T;
}

/** My own connection: undefined while loading, null when not connected (or not switched on yet). */
export function useMyZoom() {
  const { session } = useAuth();
  const uid = session?.user.id;
  const q = useQuery({
    queryKey: ['zoom-link', uid], enabled: !!uid, staleTime: 60_000, retry: false,
    queryFn: () => rpc<ZoomLink[]>('zoom_link_status'),
  });
  return { mine: q.data?.find((l) => l.profile_id === uid) ?? null, all: q.data ?? [], ready: q.isSuccess };
}

export const startZoom = () => call<{ url: string }>({ action: 'start' });
export const sendZoomText = (kitId: number, message: string) => call<{ ok: true; saved: boolean }>({ action: 'send', kit_id: kitId, message });

/* ------------------------------------------------------------------ automatic texts (admins) */
export interface Campaign {
  profile_id: string; full_name: string; phone_number: string | null; is_on: boolean; per_day: number; problem: string | null;
  sent_24h: number; ready: number; no_consent: number;
}
export const useCampaigns = (enabled: boolean) => useQuery({
  queryKey: ['text-campaigns'], enabled, retry: false, refetchInterval: 60_000,
  queryFn: () => rpc<Campaign[]>('text_campaign_status'),
});
export const setCampaign = (profileId: string, on: boolean, perDay: number) =>
  rpc('text_campaign_set', { p_profile: profileId, p_on: on, p_per_day: perDay });

export interface ConsentRow { phone: string; date: string | null }
export interface ConsentResult { rows: number; saved: number; no_date_or_phone: number; not_on_a_list: number }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * A date as people write it, as YYYY-MM-DD: "2026-03-12", "3/12/2026" or "3/12/26" (month first, unless
 * dayFirst), "12-Mar-26", "March 12th, 2026 at 3:04 PM", or a real Excel date. Null when it isn't one.
 */
export function isoDate(v: unknown, dayFirst = false): string | null {
  const p2 = (n: number) => String(n).padStart(2, '0');
  const make = (year: number, m: number, d: number) => {
    const y = year < 100 ? 2000 + year : year;
    const t = new Date(Date.UTC(y, m - 1, d));
    return y > 2000 && y < 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${p2(m)}-${p2(d)}` : null;
  };
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : make(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  const s = String(v ?? '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(s);
  if (m) return make(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/.exec(s);
  if (m) return dayFirst || +m[1] > 12 ? make(+m[3], +m[2], +m[1]) : make(+m[3], +m[1], +m[2]);
  const month = (w: string) => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;
  const names = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(?:of\\s+)?${names},?[\\s-]+(\\d{4}|\\d{2})(?!\\d)`, 'i').exec(s);
  if (m) return make(+m[3], month(m[2]), +m[1]);
  m = new RegExp(`\\b${names}[\\s-]+(\\d{1,2})(?:st|nd|rd|th)?,?[\\s-]+(\\d{4}|\\d{2})(?![\\d:])`, 'i').exec(s);
  return m ? make(+m[3], month(m[1]), +m[2]) : null;
}

/** The sheet's heading row and what's under it. Unlike a lead sheet, two columns are enough here. */
export function consentTable(rows: unknown[][]) {
  const full = (r: unknown[]) => r.filter((c) => String(c ?? '').trim()).length;
  const at = rows.findIndex((r) => full(r) >= 2);
  if (at < 0) return { header: [] as string[], body: [] as unknown[][] };
  return { header: rows[at].map((c) => (c instanceof Date ? '' : String(c ?? '').trim())), body: rows.slice(at + 1).filter((r) => full(r) > 0) };
}

/** Which columns look like the phone and the signing date. A plain "Date" isn't assumed to be the day they signed: the person picks it. */
export const guessColumns = (header: string[]) => ({
  phone: header.findIndex((h) => /phone|mobile|\bcell\b|whatsapp|contact (no|num)/i.test(h)),
  date: header.findIndex((h) => /(date|day|time).*(sign|consent|agree|submi)|(sign|consent|agree|submi)\w*[\s_-]*(date|on|at|time)\b|^timestamp$/i.test(h)),
});

export async function loadConsents(brand: 'nuuke' | 'story_house', how: string, wording: string, rows: ConsentRow[]) {
  const total: ConsentResult = { rows: 0, saved: 0, no_date_or_phone: 0, not_on_a_list: 0 };
  for (let i = 0; i < rows.length; i += 1000) {
    const r = await rpc<ConsentResult>('text_consents_load', { p_brand: brand, p_how: how, p_wording: wording, p_rows: rows.slice(i, i + 1000) as unknown as Json });
    for (const k of Object.keys(total) as (keyof ConsentResult)[]) total[k] += r[k];
  }
  return total;
}
