/**
 * The NUUKE iPhone app's widgets and Lock Screen countdown (native side: WidgetBridge in the
 * nuuke-ios project). In a browser, or in an app build without the bridge, all of this does nothing.
 *  - After sign-in the app gets a widget token (public.issue_widget_token) and hands it to the
 *    widgets: they can read the person's sample and meeting numbers with it, nothing else.
 *  - While a project manager has a sample, its countdown sits on the Lock Screen (a Live Activity).
 */
import { useEffect } from 'react';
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

/** Signing out: the widgets go blank and their tokens stop working. */
export async function forgetWidgets() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  if (!available()) return;
  await quiet(Bridge.clear());
  await db.rpc('revoke_widget_tokens').then(() => undefined, () => undefined);
}

/** After taking or sending a sample, so the widgets catch up straight away. */
export const reloadWidgets = () => { if (available()) void quiet(Bridge.reload()); };

export const countdown = {
  start: (o: { id: number; who: string; what: string; dueAt: string; startedAt: string }) => { if (available()) void quiet(Bridge.startCountdown(o)); },
  sending: (id: number, dueAt: string) => { if (available()) void quiet(Bridge.updateCountdown({ id, status: 'sending', dueAt })); },
  end: (id: number) => { if (available()) void quiet(Bridge.endCountdown({ id })); },
};
