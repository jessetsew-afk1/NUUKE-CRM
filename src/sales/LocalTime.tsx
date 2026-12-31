/**
 * A lead's own clock: their zone guessed from the number's area code or their country (guessZone, as on the
 * phone look's lead card), shown as "1:29 AM CT". One timer for every clock on the page, on the minute.
 */
import { useSyncExternalStore } from 'react';
import clsx from 'clsx';
import { Clock } from 'lucide-react';
import { contactsOf } from '@/lib/phones';
import { fmtIn, guessZone, zoneMeta } from '@/lib/timezones';
import type { Lead } from '@/lib/types';

const nowMinute = () => Math.floor(Date.now() / 60_000);
let minute = nowMinute();
const subs = new Set<() => void>();
let timer = 0;
function subscribe(cb: () => void) {
  subs.add(cb);
  minute = nowMinute();
  if (!timer) {
    timer = window.setInterval(() => {
      const m = nowMinute();
      if (m !== minute) { minute = m; subs.forEach((f) => f()); }
    }, 5000);
  }
  return () => {
    subs.delete(cb);
    if (!subs.size) { window.clearInterval(timer); timer = 0; }
  };
}
/** The current minute (ms), re-rendering when it turns. */
export const useMinute = () => useSyncExternalStore(subscribe, () => minute) * 60_000;

/** Where the lead probably is, from the first number on the card (or the phone column) and the country. */
export const leadZone = (lead: Lead) => guessZone(contactsOf(lead).phones[0] ?? lead.phone, lead.country);

export function LocalTime({ lead, label, className, iconClassName = 'size-3' }: { lead: Lead; label?: boolean; className?: string; iconClassName?: string }) {
  const now = useMinute();
  const zone = leadZone(lead);
  if (!zone) return null;
  const z = zoneMeta(zone.id);
  return (
    <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap', className)} title={`Their time now (${z.label}), guessed from ${zone.why}`}>
      <Clock className={iconClassName} />
      {label && 'Their time '}{fmtIn(new Date(now), zone.id, 'time')} {z.short || z.label}
    </span>
  );
}
