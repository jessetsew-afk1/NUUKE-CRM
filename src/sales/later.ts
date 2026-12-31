/**
 * "Later" on a lead: the dialer's Skip, saved only once the toast's Undo has had its moment (or straight away when
 * the screen goes, or the next Later comes). The phone look's swipe deck and the classic Leads list both use it, so
 * a Later sends the same log_lead_action skip everywhere.
 */
import { useCallback, useEffect, useRef } from 'react';
import { logLeadAction, useSalesRefresh } from '@/data/sales';
import type { Lead } from '@/lib/types';
import { useToast } from '@/ui/toast';

/** How long "Later" waits before it's saved, so Undo can take it back. Matches the toast. */
export const LATER_UNDO_MS = 4500;

/** `restore` puts the lead back on screen (Undo, or the save failed). */
export function useLater(restore: (id: number) => void) {
  const refresh = useSalesRefresh();
  const toast = useToast();
  const pending = useRef<{ lead: Lead; t: number } | null>(null);
  // Through refs, so the save can outlive the screen (leaving it saves at once) without re-running effects.
  const latest = useRef({ refresh, toast, restore });
  latest.current = { refresh, toast, restore };
  const commit = useCallback((lead: Lead) => {
    if (pending.current?.lead.id === lead.id) { window.clearTimeout(pending.current.t); pending.current = null; }
    logLeadAction({ leadId: lead.id, action: 'skip' })
      .then((res) => latest.current.refresh(res.today))
      .catch((e: Error) => {
        latest.current.toast({ title: e.message, tone: 'danger' });
        latest.current.restore(lead.id);
      });
  }, []);
  /** Saves a Later that is still waiting for its Undo, now. */
  const flush = useCallback(() => { if (pending.current) commit(pending.current.lead); }, [commit]);
  useEffect(() => () => flush(), [flush]);
  const later = useCallback((lead: Lead) => {
    flush();
    pending.current = { lead, t: window.setTimeout(() => commit(lead), LATER_UNDO_MS) };
    latest.current.toast({
      title: `Later · ${lead.name || 'Unnamed lead'}`, body: 'Skipped for now: it comes back after your other cards.', tone: 'info', duration: LATER_UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          if (pending.current?.lead.id !== lead.id) return;
          window.clearTimeout(pending.current.t);
          pending.current = null;
          latest.current.restore(lead.id);
        },
      },
    });
  }, [flush, commit]);
  return { later, flush };
}
