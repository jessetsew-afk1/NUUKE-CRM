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

/** "2026-03-12", "3/12/2026" (month first), "12 March 2026" or an Excel date, as YYYY-MM-DD. Null when it isn't a date. */
export function isoDate(v: unknown): string | null {
  const p2 = (n: number) => String(n).padStart(2, '0');
  const make = (y: number, m: number, d: number) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return y > 2000 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${p2(m)}-${p2(d)}` : null;
  };
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : make(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return make(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s);
  if (m) return +m[1] > 12 ? make(+m[3], +m[2], +m[1]) : make(+m[3], +m[1], +m[2]);
  if (!/[a-z]{3}/i.test(s) || !/\d{4}/.test(s)) return null;
  const t = new Date(s);
  return Number.isNaN(t.getTime()) ? null : make(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

export async function loadConsents(brand: 'nuuke' | 'story_house', how: string, wording: string, rows: ConsentRow[]) {
  const total: ConsentResult = { rows: 0, saved: 0, no_date_or_phone: 0, not_on_a_list: 0 };
  for (let i = 0; i < rows.length; i += 1000) {
    const r = await rpc<ConsentResult>('text_consents_load', { p_brand: brand, p_how: how, p_wording: wording, p_rows: rows.slice(i, i + 1000) as unknown as Json });
    for (const k of Object.keys(total) as (keyof ConsentResult)[]) total[k] += r[k];
  }
  return total;
}
