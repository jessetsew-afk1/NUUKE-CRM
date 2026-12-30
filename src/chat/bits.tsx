import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { format, isThisWeek, isThisYear, isToday, isYesterday, parseISO } from 'date-fns';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Check, CheckCheck, Clock3, Users } from 'lucide-react';
import type { Profile } from '@/lib/types';
import { AgentAvatar } from '@/shell/AgentAvatar';
import { zoneMeta } from '@/lib/timezones';

/* ================================================================== haptics */
interface HapticsPlugin {
  impact(o: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
  notification(o: { type: 'SUCCESS' | 'WARNING' | 'ERROR' }): Promise<void>;
  selectionChanged(): Promise<void>;
}
const Haptics = registerPlugin<HapticsPlugin>('Haptics');
export type Haptic = 'selection' | 'light' | 'medium' | 'rigid' | 'success';

/** The haptic map from the study. Uses the iPhone app's Haptics plugin when it has one, else a short vibration. */
export function haptic(kind: Haptic) {
  try {
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Haptics')) {
      if (kind === 'selection') void Haptics.selectionChanged();
      else if (kind === 'success') void Haptics.notification({ type: 'SUCCESS' });
      else void Haptics.impact({ style: kind === 'light' ? 'LIGHT' : kind === 'medium' ? 'MEDIUM' : 'HEAVY' });
      return;
    }
    navigator.vibrate?.(kind === 'selection' ? 4 : kind === 'light' ? 8 : kind === 'success' ? [10, 40, 10] : 14);
  } catch { /* no haptics here */ }
}

/* ==================================================================== time */
export const timeOf = (iso: string) => format(parseISO(iso), 'h:mm a');

/** "Today", "Yesterday", "Mon, Dec 28", "Dec 28, 2025". */
export function dayLabel(d: Date) {
  if (isToday(d)) return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  if (isThisYear(d)) return format(d, 'EEE, MMM d');
  return format(d, 'MMM d, yyyy');
}

/** The chat list's time: 9:41 AM, Yesterday, Mon, 12/28. */
export function listTime(iso: string | null) {
  if (!iso) return '';
  const d = parseISO(iso);
  if (isToday(d)) return format(d, 'h:mm a');
  if (isYesterday(d)) return 'Yesterday';
  if (isThisWeek(d)) return format(d, 'EEE');
  return format(d, 'M/d/yy');
}

/** "10:42 AM ET" in a time zone, or null if it isn't a real one. */
export function clockIn(tz: string | null | undefined, at = new Date()) {
  if (!tz) return null;
  try {
    const t = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(at);
    const short = zoneMeta(tz).short;
    return short ? `${t} ${short}` : t;
  } catch {
    return null;
  }
}

/* ================================================================== text */
const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u;

/** One to three emoji and nothing else: shown big, without a bubble. */
export function bigEmoji(text: string) {
  const t = text.trim();
  if (!t || t.length > 40 || !seg) return 0;
  const parts = [...seg.segment(t)].map((s) => s.segment).filter((s) => s.trim());
  return parts.length <= 3 && parts.every((p) => EMOJI.test(p)) ? parts.length : 0;
}

export const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;
export const firstUrl = (text: string) => text.match(URL_RE)?.[0] ?? null;

/* ================================================================= avatars */
export function ProjectAvatar({ name, color, size = 50, className }: { name: string; color?: string | null; size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={clsx('grid shrink-0 place-items-center font-black text-[#111]', className)}
      style={{ width: size, height: size, borderRadius: size * 0.32, background: color || '#b9a8ff', fontSize: size * 0.38, fontFamily: 'Archivo, var(--font-display)' }}
    >
      {name.trim().slice(0, 1).toUpperCase() || '?'}
    </span>
  );
}

export function PersonAvatar({ who, size = 40, online, className }: { who: Pick<Profile, 'id' | 'full_name' | 'avatar'> | null | undefined; size?: number; online?: boolean; className?: string }) {
  return (
    <span className={clsx('relative inline-block shrink-0', className)} style={{ width: size, height: size }}>
      <AgentAvatar who={who ?? undefined} size={size} />
      {online && (
        <span className="absolute bottom-0 right-0 rounded-full border-[2.5px] border-[var(--c-canvas,var(--canvas))] bg-mint"
          style={{ width: Math.max(10, size * 0.3), height: Math.max(10, size * 0.3) }} />
      )}
    </span>
  );
}

export function GroupAvatar({ people, size = 50 }: { people: (Pick<Profile, 'id' | 'full_name' | 'avatar'> | undefined)[]; size?: number }) {
  const shown = people.filter(Boolean).slice(0, 2) as Pick<Profile, 'id' | 'full_name' | 'avatar'>[];
  if (shown.length < 2) {
    return <span className="grid shrink-0 place-items-center rounded-full bg-[var(--c-control)]" style={{ width: size, height: size }}><Users className="size-5" /></span>;
  }
  const s = size * 0.68;
  return (
    <span className="relative inline-block shrink-0 align-middle" style={{ width: size, height: size }}>
      <span className="absolute left-0 top-0"><AgentAvatar who={shown[0]} size={s} /></span>
      <span className="absolute bottom-0 right-0 rounded-full ring-2 ring-[var(--c-canvas,var(--canvas))]"><AgentAvatar who={shown[1]} size={s} /></span>
    </span>
  );
}

/* =================================================================== ticks */
export type Tick = 'sending' | 'sent' | 'delivered' | 'read';
/** Clock, then ✓ sent, ✓✓ delivered, iris ✓✓ read. */
export function Ticks({ state, className }: { state: Tick; className?: string }) {
  const label = { sending: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read' }[state];
  const cls = clsx('inline size-[15px] shrink-0', className);
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex">
      {state === 'sending' ? <Clock3 className={cls} strokeWidth={2.4} />
        : state === 'sent' ? <Check className={cls} strokeWidth={2.6} />
          : <CheckCheck className={clsx(cls, state === 'read' && '!text-[#a996ff]')} strokeWidth={2.6} />}
    </span>
  );
}

/* ================================================================== badges */
export function CountPill({ n, tone = 'iris', children }: { n?: number; tone?: 'iris' | 'muted' | 'white'; children?: ReactNode }) {
  return (
    <span className={clsx('grid h-[22px] min-w-[22px] place-items-center rounded-full px-1.5 text-[12px] font-extrabold leading-none',
      tone === 'iris' ? 'bg-iris text-white' : tone === 'white' ? 'bg-white text-[#0b0b10]' : 'bg-[var(--c-control)] text-[color:var(--c-muted)]')}>
      {children ?? (n !== undefined && n > 99 ? '99+' : n)}
    </span>
  );
}

const ROLE_TINT: Record<string, string> = {
  Client: 'bg-[#fff1dc] text-[#8a4b00]',
  Admin: 'bg-[#e9e4ff] text-[#4b2fd6]',
  'Project manager': 'bg-[#dff1ff] text-[#0f4a7a]',
  Closer: 'bg-[#dcf7ec] text-[#0f6b4a]',
};
export function RoleBadge({ badge, className }: { badge: string; className?: string }) {
  return (
    <span className={clsx('inline-flex h-[18px] shrink-0 items-center rounded-full px-[7px] text-[10px] font-extrabold', ROLE_TINT[badge] ?? 'bg-[var(--c-control)] text-[color:var(--c-muted)]', className)}>
      {badge}
    </span>
  );
}

export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1', className)} aria-hidden="true">
      <span className="chat-dot size-[7px] rounded-full bg-current" />
      <span className="chat-dot size-[7px] rounded-full bg-current" />
      <span className="chat-dot size-[7px] rounded-full bg-current" />
    </span>
  );
}

/** "Sara is typing…", "Sara and Ali are typing…", "3 people are typing…". */
export function typingLine(names: string[]) {
  if (!names.length) return '';
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names.length} people are typing…`;
}

/* ================================================================ capsules */
/** A capsule toggle whose thumb springs between two or three choices (Client | Team, notification modes). */
export function Capsule<V extends string>({ value, options, onChange, className, thumb }: {
  value: V; options: { value: V; label: ReactNode; dot?: boolean }[]; onChange: (v: V) => void; className?: string; thumb?: string;
}) {
  const at = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div role="tablist" className={clsx('relative grid h-11 shrink-0 rounded-full bg-[var(--c-control)] p-1', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <motion.span aria-hidden="true" initial={false} animate={{ x: `${at * 100}%` }} transition={{ type: 'spring', stiffness: 520, damping: 34 }}
        className={clsx('absolute inset-y-1 left-1 rounded-full shadow-[0_2px_8px_rgba(0,0,0,.18)]', thumb ?? 'bg-[var(--btn)]')}
        style={{ width: `calc((100% - 8px) / ${options.length})` }} />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="tab" aria-selected={on}
            onClick={() => { if (!on) { haptic('selection'); onChange(o.value); } }}
            className={clsx('relative z-[1] flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap px-3 text-[14px] font-bold transition-colors duration-300',
              on ? (thumb ? 'text-white' : 'text-[color:var(--btn-text)]') : 'text-[color:var(--c-muted)]')}>
            {o.label}
            {o.dot && <span className="size-2 shrink-0 rounded-full bg-iris" aria-label="unread" />}
          </button>
        );
      })}
    </div>
  );
}
