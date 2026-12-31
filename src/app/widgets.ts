/**
 * The NUUKE iPhone app's widgets and Lock Screen countdown (native side: WidgetBridge in the
 * nuuke-ios project). In a browser, or in an app build without the bridge, all of this does nothing.
 *  - After sign-in the app gets a widget token (public.issue_widget_token) and hands it to the
 *    widgets: they can read the person's sample and meeting numbers with it, nothing else.
 *  - While a project manager has a sample, its countdown sits on the Lock Screen (a Live Activity). It starts on
 *    the card's page, and ends when the card leaves their list, wherever they are in the app (syncCountdowns).
 */
import { useEffect, useSyncExternalStore } from 'react';
import { registerPlugin } from '@capacitor/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { isNativeApp } from './push';

interface WidgetBridge {
  setToken(o: { url: string; key: string; token: string }): Promise<void>;
  clear(): Promise<void>;
  reload(): Promise<void>;
  startCountdown(o: { id: number; who: string; what: string; dueAt: string; startedAt: string }): Promise<void>;
  updateCountdown(o: { id: number; status: 'making' | 'sending'; dueAt: string }): Promise<void>;
  endCountdown(o: { id: number }): Promise<void>;
}
const Bridge = registerPlugin<WidgetBridge>('WidgetBridge');
const KEY = 'nuuke.widget';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

/** Only in the app, and only once the app build has the bridge. */
const available = () => {
  if (!isNativeApp()) return false;
  const cap = (window as { Capacitor?: { isPluginAvailable?: (n: string) => boolean } }).Capacitor;
  return !!cap?.isPluginAvailable?.('WidgetBridge');
};
const quiet = <T,>(p: Promise<T>) => p.catch(() => undefined);

/** Gives the widgets their token once per person per phone. */
export function useWidgetSync(userId: string | undefined) {
  useEffect(() => {
    if (!userId || !available()) return;
    let had: string | null = null;
    try { had = localStorage.getItem(KEY); } catch { /* private mode */ }
    if (had === userId) { void quiet(Bridge.reload()); return; }
    void (async () => {
      const { data, error } = await db.rpc('issue_widget_token');
      if (error || typeof data !== 'string') return;
      const url = import.meta.env.VITE_SUPABASE_URL as string;
      const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string;
      await quiet(Bridge.setToken({ url: url.replace(/\/+$/, ''), key, token: data }));
      try { localStorage.setItem(KEY, userId); } catch { /* ignore */ }
    })();
  }, [userId]);
}

/** Signing out: the widgets go blank and their tokens stop working, and no countdown stays on the Lock Screen. */
export async function forgetWidgets() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  if (!available()) return;
  for (const id of trackedIds()) countdown.end(id);
  await quiet(Bridge.clear());
  await db.rpc('revoke_widget_tokens').then(() => undefined, () => undefined);
}

/** After taking or sending a sample, so the widgets catch up straight away. */
export const reloadWidgets = () => { if (available()) void quiet(Bridge.reload()); };

/* --------------------------------------------------------------- the Lock Screen countdown */
// The countdowns this phone has put on the Lock Screen, and what each one shows, so they can be ended
// wherever the maker is in the app when their card moves on (see syncCountdowns).
type Shown = { dueAt: string; status: 'making' | 'sending' };
const CD_KEY = 'nuuke.countdowns';
const cdListeners = new Set<() => void>();
function readShown(): Record<string, Shown> {
  try {
    const v = JSON.parse(localStorage.getItem(CD_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Shown>) : {};
  } catch { return {}; }
}
function writeShown(id: number, v: Shown | null) {
  const all = readShown();
  if (v) all[id] = v; else delete all[id];
  try { if (Object.keys(all).length) localStorage.setItem(CD_KEY, JSON.stringify(all)); else localStorage.removeItem(CD_KEY); } catch { /* private mode */ }
  cdListeners.forEach((f) => f());
}
/** The sample ids with a countdown on this phone's Lock Screen. */
export const trackedIds = () => Object.keys(readShown()).map(Number).filter(Number.isFinite);
/** trackedIds as a hook (a stable "1,2,3" string), for the watcher that keeps them in step. */
export const useTrackedCountdowns = () => useSyncExternalStore(
  (cb) => { cdListeners.add(cb); return () => { cdListeners.delete(cb); }; },
  () => (available() ? trackedIds().sort((a, b) => a - b).join(',') : ''),
  () => '',
);

export const countdown = {
  start: (o: { id: number; who: string; what: string; dueAt: string; startedAt: string }) => {
    if (!available()) return;
    writeShown(o.id, { dueAt: o.dueAt, status: 'making' });
    void quiet(Bridge.startCountdown(o));
  },
  sending: (id: number, dueAt: string) => {
    if (!available()) return;
    writeShown(id, { dueAt, status: 'sending' });
    void quiet(Bridge.updateCountdown({ id, status: 'sending', dueAt }));
  },
  /** Back to making it (the 10-minute send was undone, or its due time moved). */
  making: (id: number, dueAt: string) => {
    if (!available()) return;
    writeShown(id, { dueAt, status: 'making' });
    void quiet(Bridge.updateCountdown({ id, status: 'making', dueAt }));
  },
  end: (id: number) => {
    if (!available()) return;
    writeShown(id, null);
    void quiet(Bridge.endCountdown({ id }));
  },
};

/** What a card says about its countdown, from email_leads. */
export interface CountdownCard { id: number; stage: string; taken_by: string | null; send_after: string | null; due_at: string | null }
const OPEN_STAGES = ['yes_1', 'ready_to_build', 'building'];

/**
 * Keeps the Lock Screen in step with the cards. A countdown ends once its card has left the maker's list: sent
 * (the engine took it), lost, won, given to someone else, untaken or gone. One whose 10-minute send was undone
 * goes back to "making" (the card is still theirs and still due); one being sent shows "sending".
 * `complete`: `cards` holds every card that could still be open, so a tracked one missing from it has left too.
 */
export function syncCountdowns(cards: CountdownCard[], me: string | null | undefined, complete = false) {
  if (!available() || !me) return;
  const shown = readShown();
  for (const key of Object.keys(shown)) {
    const id = Number(key);
    const c = cards.find((x) => x.id === id);
    if (!c) { if (complete) countdown.end(id); continue; }
    if (!OPEN_STAGES.includes(c.stage) || c.taken_by !== me || !c.due_at) { countdown.end(id); continue; }
    const status = c.send_after ? 'sending' : 'making';
    if (shown[key].status !== status || shown[key].dueAt !== c.due_at) countdown[status](id, c.due_at);
  }
}
