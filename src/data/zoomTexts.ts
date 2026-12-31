/** Texting through the rep's own Zoom number: who is connected, connecting, and sending. */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/app/auth';
import { rpc, supabase } from '@/lib/supabase';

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
