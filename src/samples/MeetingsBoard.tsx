/**
 * Admins: prospects who picked a meeting time, waiting for a closer. Drag a card onto a closer
 * (or tap it and pick one). That makes the closer's meeting and tells the engine to confirm it
 * with the prospect, in their own time zone. Closers see Pakistan time too; prospects never do.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { CalendarCheck2, CalendarClock, CalendarDays, GripVertical } from 'lucide-react';
import { useLook } from '@/m/look';
import { usePeople } from '@/data/common';
import { firstName } from '@/lib/format';
import { PKT, ZONES, fmtIn, isoToZonedInput, zoneMeta, zonedInputToISO } from '@/lib/timezones';
import { useToast } from '@/ui/toast';
import { Button, Sheet, Skeleton } from '@/ui/kit';
import { Initial, SectionTitle } from '@/m/ui';
import type { Profile } from '@/lib/types';
import { DEPT, OFFER, deptOf, offerOf, useSampleActions, useSamples, who, type Department, type Sample } from './data';
import { cleanEmail, closerEmails, defaultCloserEmail, isEmail, rememberCloserEmail } from './closerEmails';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

/** Is Google Calendar connected (invites go from that account), and as whom. */
function useGoogle() {
  return useQuery({
    queryKey: ['google-status'], staleTime: 60_000,
    queryFn: async () => ((await db.rpc('google_status')).data ?? { connected: false }) as { connected: boolean; email?: string },
  });
}

/** Puts the meeting on the connected Google Calendar with a Meet link; Google emails the closer and the prospect. */
async function sendInvite(meetingId: number, closerEmail?: string) {
  const { data, error } = await supabase.functions.invoke('google', { body: { action: 'invite', meeting_id: meetingId, closer_email: closerEmail || undefined } });
  if (error) {
    const msg = await (error as { context?: Response }).context?.json?.().then((j: { error?: string }) => j.error, () => null);
    throw new Error(msg || error.message);
  }
  return data as { ok: boolean; meet?: string | null; from?: string; closer_email?: string | null };
}

/** The office is open 4 pm – 4 am in Pakistan: 11:00 – 23:00 UTC. */
export const inOfficeHours = (iso: string) => { const h = new Date(iso).getUTCHours(); return h >= 11 && h < 23; };
const theirTz = (s: Sample) => s.meeting_tz || 'America/New_York';

/** How long the toast's Undo lasts. The calendar invite waits for it, so an undone meeting never sends one. */
const UNDO_MS = 6000;
/** Department tints for the card badge (AdminAssign board): Marketing peach, Books mint, Build lilac. */
const TINT: Record<Department, [string, string]> = { marketing: ['#fff1e0', '#b45309'], books: ['#eafaf3', '#0b7a55'], build: ['#efeaff', '#4b2fd6'] };
const WATCHED: Record<string, string> = { free_clips: 'Watched clips', free_cover: 'Opened the cover', free_prototype: 'Opened the prototype', free_read: 'Opened the read' };
/** "Wed 2:00 PM ET" in their zone; a date instead of the weekday when it's more than 6 days out. */
function whenShort(iso: string, tz: string) {
  const far = Date.parse(iso) - Date.now() > 6 * 86400_000;
  const day = far ? new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' }).format(new Date(iso)) : fmtIn(iso, tz, 'day').split(',')[0];
  return `${day} ${fmtIn(iso, tz, 'time')} ${zoneMeta(tz).short || zoneMeta(tz).label}`.trim();
}
/** "Wednesday 2 PM" for the suggestion line. */
const whenWords = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', hour: 'numeric', ...(new Date(iso).getUTCMinutes() ? { minute: '2-digit' } : {}) }).format(new Date(iso)).replace(/ at /, ' ');

/** A short phone (iPhone SE): the dock shrinks so the cards above it stay visible. */
function useShort() {
  const q = '(max-height: 720px)';
  const [short, setShort] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const on = () => setShort(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, []);
  return short;
}

interface Slot { owner_id: string; starts_at: string; duration_minutes: number }
/** The closers' scheduled meetings from the start of this week, for "free at that time" and "N booked". */
function useCloserMeetings(enabled: boolean) {
  return useQuery({
    queryKey: ['samples', 'closer-meetings'], enabled, staleTime: 30_000,
    queryFn: async () => {
      const from = new Date(); from.setUTCDate(from.getUTCDate() - ((from.getUTCDay() + 6) % 7)); from.setUTCHours(0, 0, 0, 0);
      const to = new Date(Date.now() + 21 * 86400_000);
      const { data, error } = await db.from('meetings').select('owner_id,starts_at,duration_minutes,status')
        .eq('status', 'scheduled').gte('starts_at', from.toISOString()).lte('starts_at', to.toISOString());
      if (error) throw error;
      return (data ?? []) as Slot[];
    },
  });
}
/** Busy when one of their meetings overlaps [t, t + 30 min). */
const busyAt = (slots: Slot[], closer: string, iso: string) => {
  const a = Date.parse(iso); const b = a + 30 * 60_000;
  return slots.some((m) => m.owner_id === closer && Date.parse(m.starts_at) < b && Date.parse(m.starts_at) + (m.duration_minutes || 30) * 60_000 > a);
};
const thisWeek = (iso: string) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); d.setUTCHours(0, 0, 0, 0); const t = Date.parse(iso); return t >= +d && t < +d + 7 * 86400_000; };

export default function MeetingsBoard() {
  const board = useSamples();
  const people = usePeople();
  const act = useSampleActions();
  const toast = useToast();
  const google = useGoogle();
  const qc = useQueryClient();
  const { midnight } = useLook();
  const slotsQ = useCloserMeetings(true);
  const short = useShort();
  // Back from Google's consent screen.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('google');
    if (!q) return;
    const words: Record<string, [string, 'success' | 'warning']> = {
      connected: ['Google Calendar connected', 'success'], wrong_account: ['Use a nuuke.us account (jesse@nuuke.us)', 'warning'],
      expired: ['That took too long. Try connecting again.', 'warning'], cancelled: ['Google Calendar not connected', 'warning'], failed: ['Google said no. Try again.', 'warning'],
    };
    const [title, tone] = words[q] ?? words.failed;
    toast({ title, tone });
    void qc.invalidateQueries({ queryKey: ['google-status'] });
    window.history.replaceState(null, '', window.location.pathname);
  }, [toast, qc]);
  const closers = useMemo(() => (people.data ?? []).filter((p) => p.is_active && p.role === 'sales'), [people.data]);
  const all = board.data?.samples ?? [];
  const waiting = all.filter((s) => s.stage === 'meeting_requested').sort((a, b) => Date.parse(a.meeting_time ?? a.stage_at) - Date.parse(b.meeting_time ?? b.stage_at));
  const booked = all.filter((s) => s.stage === 'booked' && s.meeting_time).sort((a, b) => Date.parse(a.meeting_time!) - Date.parse(b.meeting_time!));
  const today = new Date().toDateString();
  const bookedIds = booked.map((s) => s.meeting_id).filter((x): x is number => x != null);
  const invites = useQuery({
    queryKey: ['samples', 'invites', bookedIds.join(',')], enabled: bookedIds.length > 0,
    queryFn: async () => new Map(((await db.from('meetings').select('id,invite_sent_at,invite_error').in('id', bookedIds)).data ?? [])
      .map((m: { id: number; invite_sent_at: string | null; invite_error: string | null }) => [m.id, m])),
  });
  const [sending, setSending] = useState<number | null>(null);
  const load = (id: string) => booked.filter((s) => s.closer_id === id && new Date(s.meeting_time!).toDateString() === today).length;
  // Who's free when (both looks), from the closers' booked meetings (and booked samples, in case meetings can't be read).
  const slots = useMemo<Slot[]>(() => [...(slotsQ.data ?? []),
    ...booked.filter((s) => s.closer_id && !(slotsQ.data ?? []).length).map((s) => ({ owner_id: s.closer_id!, starts_at: s.meeting_time!, duration_minutes: 30 }))], [slotsQ.data, booked]);
  const weekLoad = (id: string) => slots.filter((m) => m.owner_id === id && thisWeek(m.starts_at)).length;
  /** The closer free at their time with the fewest meetings this week. */
  const freeCloser = (s: Sample) => (s.meeting_time
    ? closers.filter((c) => !busyAt(slots, c.id, s.meeting_time!)).sort((a, b) => weekLoad(a.id) - weekLoad(b.id))[0] ?? null : null);
  const suggest = (s: Sample) => {
    if (!s.meeting_time) return null;
    const free = freeCloser(s);
    return free ? `Suggested: ${firstName(free.full_name)} · free ${whenWords(s.meeting_time, theirTz(s))}` : 'Every closer is booked then: pick another time';
  };
  const emails = waiting.map((s) => s.email.toLowerCase()).sort().join(',');
  // Where each prospect is (the city on their outreach row), for the cards.
  const places = useQuery({
    queryKey: ['samples', 'places', emails], enabled: !!emails,
    queryFn: async () => new Map(((await db.from('email_queue').select('email,country').in('email', emails.split(','))).data ?? [])
      .map((r: { email: string; country: string | null }) => [r.email.toLowerCase(), r.country ?? ''])),
  });
  const [bumped, setBumped] = useState<string | null>(null);

  const [drag, setDrag] = useState<{ s: Sample; x: number; y: number; over: string | null } | null>(null);
  const [pick, setPick] = useState<{ s: Sample; closer: Profile | null } | null>(null);
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const overCloser = (x: number, y: number) => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-closer]')) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el.dataset.closer!;
    }
    return null;
  };

  if (board.isLoading || people.isLoading) return <div className="grid gap-2"><Skeleton className="h-24 rounded-[24px]" /><Skeleton className="h-24 rounded-[24px]" /></div>;

  // The grip: drag it onto a closer; a tap without moving opens the picker. The rest of the card scrolls the list.
  const grip = (s: Sample) => ({
    'aria-label': 'Drag onto a closer',
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); start.current = { x: e.clientX, y: e.clientY, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); },
    onPointerMove: (e: React.PointerEvent) => {
      const st = start.current;
      if (!st) return;
      if (!st.moved && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 6) st.moved = true;
      if (st.moved) setDrag({ s, x: e.clientX, y: e.clientY, over: overCloser(e.clientX, e.clientY) });
    },
    onPointerUp: (e: React.PointerEvent) => {
      const st = start.current;
      start.current = null;
      setDrag(null);
      if (!st?.moved) { setPick({ s, closer: null }); return; }
      const c = closers.find((p) => p.id === overCloser(e.clientX, e.clientY));
      if (c) setPick({ s, closer: c });
    },
    onPointerCancel: () => { start.current = null; setDrag(null); },
  });
  // The card the dock's green dots answer for: the one being dragged, else the first waiting.
  const focus = drag?.s ?? waiting.find((s) => s.meeting_time) ?? null;

  return (
    <div className={midnight && !short ? 'pb-56' : 'pb-40'}>
      <p className="text-2 -mt-1 mb-3 px-1 text-[14px] font-semibold">
        {waiting.length ? `${waiting.length} to give out · drag a card onto a closer` : 'Nobody is waiting for a closer.'}
      </p>
      {google.data && !google.data.connected && <ConnectGoogle />}
      <div className="grid gap-2">
        {midnight && !waiting.length && (
          <div className="m-pop rounded-[28px] bg-[#121215] px-5 py-[34px] text-center">
            <div className="m-display text-[26px]">All booked</div>
            <div className="mt-1.5 text-[#9a9aa3]">{booked.some((s) => s.meeting_id && invites.data && !invites.data.get(s.meeting_id)?.invite_sent_at)
              ? 'Every meeting has a closer. Send the missing invites below.' : 'Every meeting has a closer and an invite.'}</div>
          </div>
        )}
        {waiting.map((s, i) => {
          const tz = theirTz(s);
          const off = s.meeting_time && !inOfficeHours(s.meeting_time);
          if (midnight) {
            const d = deptOf(s);
            const line = suggest(s);
            return (
              <motion.div key={s.id} layout role="button" tabIndex={0} onClick={() => setPick({ s, closer: null })}
                onKeyDown={(e) => { if (e.key === 'Enter') setPick({ s, closer: null }); }}
                className={clsx('m-rise m-paper relative cursor-pointer select-none rounded-[24px] bg-white p-4 text-[#0b0b10]', drag?.s.id === s.id && 'opacity-30')}
                style={{ animationDelay: `${i * 0.05}s` }}>
                <div {...grip(s)} className="-m-2 flex cursor-grab touch-none items-center gap-3 rounded-[18px] p-2 active:cursor-grabbing">
                  <Initial name={s.name || s.email} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-sans text-[17px] font-extrabold">{s.name.trim() || s.email}</span>
                    <span className="block truncate text-[13px] text-[#6e6e76]">{[s.business, places.data?.get(s.email.toLowerCase())].filter(Boolean).join(' · ') || OFFER[offerOf(s)].label}</span>
                  </span>
                  <span className="flex h-6 flex-none items-center rounded-full px-[9px] text-[11px] font-black" style={{ background: TINT[d][0], color: TINT[d][1] }}>{DEPT[d].label}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {s.meeting_time ? (
                    <span className="flex h-[30px] items-center gap-1.5 rounded-full bg-[#0b0b10] px-[11px] text-[13px] font-extrabold text-white"><CalendarDays className="size-[13px]" strokeWidth={2.4} />{whenShort(s.meeting_time, tz)}</span>
                  ) : <span className="flex h-[30px] items-center rounded-full bg-[#fff1e0] px-[11px] text-[13px] font-extrabold text-[#b45309]">No time yet</span>}
                  {s.meeting_time && <span className="flex h-[30px] items-center rounded-full bg-[#f2f2f5] px-[11px] text-[13px] font-bold">{`${fmtIn(s.meeting_time, PKT, 'time')} PKT`}</span>}
                  {s.views > 0 && <span className="flex h-[30px] items-center rounded-full bg-[#f2f2f5] px-[11px] text-[13px] font-bold">{`${WATCHED[offerOf(s)] ?? 'Opened it'} ${s.views}×`}</span>}
                </div>
                {s.meeting_quote && <div className="mt-2.5 text-[14px] leading-[1.4] text-[#3a3a42]">{`“${s.meeting_quote}”`}</div>}
                {off && <div className="mt-2 text-[12px] font-extrabold text-[#d92d20]">Outside office hours (4 pm – 4 am PKT): pick another time when you give it out.</div>}
                {line && !off && <div className="mt-2.5 text-[12px] font-extrabold text-iris">{line}</div>}
              </motion.div>
            );
          }
          const line = suggest(s);
          const pickFree = freeCloser(s);
          const place = places.data?.get(s.email.toLowerCase());
          return (
            <motion.div key={s.id} layout role="button" tabIndex={0} onClick={() => setPick({ s, closer: null })}
              onKeyDown={(e) => { if (e.key === 'Enter') setPick({ s, closer: null }); }}
              className={clsx('m-rise relative cursor-pointer select-none rounded-[24px] bg-white p-4 pl-12 text-[#0b0b10]', drag?.s.id === s.id && 'opacity-30')}
              style={{ animationDelay: `${i * 0.04}s` }}>
              {/* Drag from the grip; the rest of the card scrolls the list and opens the picker on tap. */}
              <span {...grip(s)} className="absolute inset-y-0 left-0 grid w-11 cursor-grab touch-none place-items-center rounded-l-[24px] text-[#9a9aa3] active:cursor-grabbing">
                <GripVertical className="size-5" />
              </span>
              <div className="m-display text-[20px] leading-tight tracking-[-0.02em]">{who(s)}</div>
              <div className="mt-1.5 flex items-end justify-between gap-3">
                <div className="min-w-0 text-[13px] text-[#6e6e76]">{[`${OFFER[offerOf(s)].label}${s.views ? ` · opened ${s.views}×` : ''}`, place].filter(Boolean).join(' · ')}</div>
                <div className="flex-none text-right">
                  {s.meeting_time ? (
                    <>
                      <div className="font-extrabold">{fmtIn(s.meeting_time, tz, 'full')}</div>
                      <div className="text-[12px] font-bold text-[#6e6e76]">{`${zoneMeta(tz).short || zoneMeta(tz).label} · ${fmtIn(s.meeting_time, PKT, 'time')} PKT`}</div>
                    </>
                  ) : <div className="text-[13px] font-extrabold text-[#ff9f0a]">No time yet</div>}
                </div>
              </div>
              {s.meeting_quote && <div className="mt-2.5 rounded-2xl bg-[#f2f2f6] px-3 py-2 text-[13px] leading-snug">{`“${s.meeting_quote}”`}</div>}
              {off && <div className="mt-2 text-[12px] font-extrabold text-[#ff453a]">Outside office hours (4 pm – 4 am PKT): pick another time when you give it out.</div>}
              {line && !off && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                  <span className="text-[12px] font-extrabold text-iris">{line}</span>
                  {pickFree && (
                    <button type="button" onClick={(e) => { e.stopPropagation(); setPick({ s, closer: pickFree }); }}
                      className="h-8 rounded-xl bg-iris/10 px-3 text-[13px] font-bold text-[#4b2fd6] hover:bg-iris/15">
                      {`Give it to ${firstName(pickFree.full_name)}`}
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          );
        })}
      </div>

      {booked.length > 0 && (
        <>
          <SectionTitle right="soonest first">Booked</SectionTitle>
          <div className="grid gap-1.5">
            {booked.map((s) => {
              const c = people.data?.find((p) => p.id === s.closer_id);
              return (
                <Link key={s.id} to={`/samples/prospect/${s.id}`} className="m-press glass flex items-center gap-3 rounded-[20px] px-3.5 py-3">
                  <Initial name={c?.full_name ?? '?'} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-extrabold">{who(s)}</span>
                    <span className="text-2 block truncate text-[13px]">{`${firstName(c?.full_name) || 'Closer'} · ${fmtIn(s.meeting_time!, theirTz(s), 'full')} ${zoneMeta(theirTz(s)).short}`}</span>
                  </span>
                  <span className="text-3 flex-none text-[12px] font-bold">{`${fmtIn(s.meeting_time!, PKT, 'time')} PKT`}</span>
                  {google.data?.connected && s.meeting_id && invites.data && !invites.data.get(s.meeting_id)?.invite_sent_at && (
                    <button type="button" disabled={sending === s.meeting_id}
                      title={invites.data.get(s.meeting_id)?.invite_error ?? 'No calendar invite yet'}
                      onClick={async (e) => {
                        e.preventDefault();
                        setSending(s.meeting_id);
                        try { const r = await sendInvite(s.meeting_id!, c ? defaultCloserEmail(c, deptOf(s)) : undefined); toast({ title: `Invite sent from ${r.from ?? 'Google'}`, body: r.closer_email ? `${firstName(c?.full_name)} gets it at ${r.closer_email}.` : undefined, tone: 'success' }); void invites.refetch(); }
                        catch (err) { toast({ title: (err as Error).message, tone: 'danger' }); }
                        setSending(null);
                      }}
                      className="m-press flex-none rounded-full bg-iris px-3 py-1.5 text-[12px] font-extrabold text-white disabled:opacity-50">
                      {sending === s.meeting_id ? 'Sending…' : 'Send invite'}
                    </button>
                  )}
                </Link>
              );
            })}
          </div>
        </>
      )}

      {/* The closers: drop a card on one. */}
      {midnight ? (
        <div className={clsx('fixed inset-x-0 z-20 bg-gradient-to-b from-transparent to-black/95 to-[26%] px-3', short ? 'pt-3' : 'pt-7')} style={{ bottom: 'calc(max(14px, env(safe-area-inset-bottom) + 4px) + 72px)', paddingBottom: 8 }}>
          <div className={clsx('mx-auto max-w-[720px] justify-between px-2 pb-2.5 text-[12px] font-extrabold text-[#9a9aa3]', short && !drag ? 'hidden' : 'flex')}>
            <span>{drag ? (drag.over ? `Let go to give it to ${firstName(closers.find((c) => c.id === drag.over)?.full_name)}` : 'Drop on a closer') : focus ? 'Sales team · green = free at that time' : 'Sales team'}</span>
            <span>this week</span>
          </div>
          <div className={clsx('no-scrollbar mx-auto flex max-w-[720px] gap-1.5 overflow-x-auto rounded-[28px] bg-[#121215] px-1.5', short ? 'py-1.5' : 'py-2.5')}>
            {closers.map((c) => {
              const over = drag?.over === c.id;
              const free = focus?.meeting_time ? !busyAt(slots, c.id, focus.meeting_time) : null;
              return (
                <button key={c.id} type="button" data-closer={c.id} onClick={() => waiting[0] && setPick({ s: waiting[0], closer: c })}
                  aria-label={`Give the meeting to ${firstName(c.full_name)}${free == null ? '' : free ? ' (free then)' : ' (busy then)'}`}
                  className="m-press flex min-w-[78px] flex-1 flex-col items-center gap-1.5 py-1">
                  <motion.span key={bumped === c.id ? 'bump' : 'still'} animate={bumped === c.id ? { scale: [1, 1.28, 1] } : { scale: over ? 1.22 : drag ? 1.06 : 1 }}
                    transition={bumped === c.id ? { duration: 0.6, ease: [0.34, 1.56, 0.64, 1] } : { type: 'spring', stiffness: 420, damping: 22 }}
                    className={clsx('relative rounded-full transition-shadow duration-200', over && 'shadow-[0_0_0_4px_#7c5cff,0_0_30px_rgba(124,92,255,.8)]')}>
                    <Initial name={c.full_name ?? '?'} size={short ? 44 : 58} />
                    {free != null && <span aria-hidden className={clsx('absolute -bottom-0.5 -right-0.5 size-4 rounded-full border-[3px] border-[#121215]', free ? 'bg-mint' : 'bg-[#6e6e76]')} />}
                  </motion.span>
                  <span className="max-w-full truncate px-1 text-[12px] font-extrabold">{firstName(c.full_name)}</span>
                  <span className="-mt-1 text-[11px] font-bold text-[#9a9aa3]">{`${weekLoad(c.id)} booked`}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
      // Above the tab bar below a computer's width; at the foot of the page beside the sidebar on one.
      <div className="fixed inset-x-0 bottom-[calc(max(14px,env(safe-area-inset-bottom)+4px)+80px)] z-20 px-4 lg:bottom-5 lg:left-[288px]">
        <div className="glass-strong mx-auto max-w-[720px] rounded-[28px] p-2.5">
          <div className="text-2 flex justify-between gap-3 px-2 pb-1.5 pt-0.5 text-[12px] font-bold">
            <span className="truncate">{drag ? (drag.over ? `Let go to give it to ${firstName(closers.find((c) => c.id === drag.over)?.full_name)}` : 'Drop on a closer') : focus ? 'Sales team · green = free at that time' : 'Sales team'}</span>
            <span className="shrink-0">booked this week</span>
          </div>
          <div className="no-scrollbar flex gap-2 overflow-x-auto">
            {closers.map((c) => {
              const over = drag?.over === c.id;
              const free = focus?.meeting_time ? !busyAt(slots, c.id, focus.meeting_time) : null;
              return (
                <button key={c.id} type="button" data-closer={c.id}
                  onClick={() => waiting[0] && setPick({ s: waiting[0], closer: c })}
                  aria-label={`Give the meeting to ${firstName(c.full_name)}${free == null ? '' : free ? ' (free then)' : ' (busy then)'}`}
                  title={`${c.full_name}: ${weekLoad(c.id)} booked this week, ${load(c.id)} today`}
                  className={clsx('m-press flex w-[74px] flex-none flex-col items-center gap-1 rounded-[20px] py-2 transition-colors', over ? 'bg-iris text-white' : 'hover:bg-[var(--fill)]')}>
                  <span className="relative">
                    <Initial name={c.full_name ?? '?'} size={42} />
                    {free != null && <span aria-hidden className={clsx('absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full ring-[3px] ring-[var(--canvas)]', free ? 'bg-ok' : 'bg-[#8e8aa0]')} />}
                  </span>
                  <span className="max-w-full truncate px-1 text-[12px] font-extrabold">{firstName(c.full_name)}</span>
                  <span className={clsx('text-[10px] font-bold', over ? 'text-white/80' : 'text-3')}>{`${weekLoad(c.id)} booked`}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      )}

      {drag && (
        <div className="pointer-events-none fixed z-[60] w-[260px] -translate-x-1/2 -translate-y-1/2 rotate-[-3deg] rounded-[22px] bg-white p-3.5 text-[#0b0b10] shadow-2xl" style={{ left: drag.x, top: drag.y }}>
          <div className="m-display truncate text-[18px]">{who(drag.s)}</div>
          <div className="text-[12px] font-bold text-[#6e6e76]">{drag.over ? `Give to ${firstName(closers.find((c) => c.id === drag.over)?.full_name)}` : 'Drop on a closer'}</div>
        </div>
      )}

      <AssignSheet pick={pick} closers={closers} onClose={() => setPick(null)}
        onAssign={async (s, closer, iso, tz, email) => {
          try {
            rememberCloserEmail(closer, deptOf(s), email);
            const meetingId = await act.assign(s.id, closer.id, iso, tz);
            setPick(null);
            setBumped(closer.id);
            window.setTimeout(() => setBumped(null), 700);
            const name = firstName(closer.full_name);
            const when = `${fmtIn(iso, tz, 'full')} their time · ${fmtIn(iso, PKT, 'time')} PKT.`;
            const connected = !!google.data?.connected;
            // The invite waits until Undo has gone, so taking it back never leaves a calendar event behind.
            let undone = false;
            const later = window.setTimeout(async () => {
              if (undone || !connected) return;
              try {
                const r = await sendInvite(meetingId, email);
                toast({ title: `Invite sent from ${r.from ?? google.data?.email}`, body: `${name} (${r.closer_email ?? email}) and ${firstName(s.name) || 'the prospect'} have it, with a Meet link.`, tone: 'success' });
                void qc.invalidateQueries({ queryKey: ['samples', 'invites'] });
              } catch (e) {
                toast({ title: `Given to ${name}, but the invite failed`, body: `${(e as Error).message} Try again from the booked list.`, tone: 'warning' });
              }
            }, UNDO_MS);
            toast({
              title: `Given to ${name}`, tone: 'success', duration: UNDO_MS,
              body: connected ? `${when} The invite goes out in a moment.` : `${when} Connect Google Calendar to send invites automatically; until then ${name} sends the Meet invite.`,
              action: {
                label: 'Undo',
                onClick: () => {
                  undone = true;
                  window.clearTimeout(later);
                  act.unassign(s.id).then(
                    () => { toast({ title: 'Taken back', body: `${firstName(s.name) || 'They'} ${s.name ? 'is' : 'are'} waiting for a closer again.`, tone: 'info' }); void qc.invalidateQueries({ queryKey: ['samples', 'closer-meetings'] }); },
                    (e: Error) => toast({
                      title: /schema cache|does not exist/i.test(e.message) ? "Undo isn't switched on yet" : e.message,
                      body: /schema cache|does not exist/i.test(e.message) ? `Change it on Meetings for now. ${name} keeps it until then.` : undefined, tone: 'danger',
                    }),
                  );
                },
              },
            });
            void qc.invalidateQueries({ queryKey: ['samples', 'closer-meetings'] });
          } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
        }} />
    </div>
  );
}

function AssignSheet({ pick, closers, onClose, onAssign }:
  { pick: { s: Sample; closer: Profile | null } | null; closers: Profile[]; onClose: () => void; onAssign: (s: Sample, c: Profile, iso: string, tz: string, email: string) => Promise<void> }) {
  const s = pick?.s;
  const [closer, setCloser] = useState<string | null>(null);
  const [tz, setTz] = useState('America/New_York');
  const [local, setLocal] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [typing, setTyping] = useState(false);
  const choose = (p: Profile | null) => {
    setCloser(p?.id ?? null);
    setEmail(p && s ? defaultCloserEmail(p, deptOf(s)) : '');
    setTyping(false);
  };
  // A new card, or the same card dropped on another closer, starts fresh.
  const opened = s ? `${s.id}:${pick?.closer?.id ?? ''}` : null;
  if (s && key !== opened) {
    setKey(opened);
    choose(pick?.closer ?? null);
    const z = theirTz(s);
    setTz(z);
    setLocal(s.meeting_time ? isoToZonedInput(s.meeting_time, z) : '');
  }
  const iso = local ? zonedInputToISO(local, tz) : null;
  const c = closers.find((p) => p.id === closer) ?? null;
  const known = c && s ? closerEmails(c, deptOf(s)) : [];
  const zones = ZONES.filter((z) => z.id !== PKT);
  return (
    <Sheet open={!!pick} onClose={onClose} title={s ? `Give ${firstName(s.name) || 'this prospect'} a closer` : ''}>
      {s && (
        <div className="grid gap-4">
          <div>
            <div className="label">Closer</div>
            <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {closers.map((p) => (
                <button key={p.id} type="button" onClick={() => { if (p.id !== closer) choose(p); }}
                  className={clsx('m-press flex h-11 flex-none items-center gap-2 rounded-full pl-1.5 pr-3.5 text-[14px] font-bold', closer === p.id ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'bg-[var(--fill)]')}>
                  <Initial name={p.full_name ?? '?'} size={32} />{firstName(p.full_name)}
                </button>
              ))}
            </div>
          </div>
          {c && (
            <div>
              <div className="label">{`Send ${firstName(c.full_name)}'s invite to`}</div>
              <div className="grid gap-1.5" role="radiogroup" aria-label={`Email for ${firstName(c.full_name)}`}>
                {known.map((e) => (
                  <button key={e} type="button" role="radio" aria-checked={!typing && email === e} onClick={() => { setTyping(false); setEmail(e); }}
                    className={clsx('m-press flex h-11 min-w-0 items-center rounded-2xl px-3.5 text-left text-[14px] font-bold', !typing && email === e ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'bg-[var(--fill)]')}>
                    <span className="truncate">{e}</span>
                  </button>
                ))}
                <button type="button" role="radio" aria-checked={typing} onClick={() => { if (!typing) { setTyping(true); setEmail(''); } }}
                  className={clsx('m-press flex h-11 items-center rounded-2xl px-3.5 text-left text-[14px] font-bold', typing ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'bg-[var(--fill)]')}>
                  Another email
                </button>
                {typing && (
                  <input type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus aria-label="Type the email"
                    className="field" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                )}
                {typing && email.trim() !== '' && !isEmail(email) && <p className="text-[12px] font-bold text-bad">Check the email address.</p>}
              </div>
            </div>
          )}
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <label className="block">
              <span className="label">Their time</span>
              <input type="datetime-local" className="field" value={local} onChange={(e) => setLocal(e.target.value)} />
            </label>
            <label className="block">
              <span className="label">Zone</span>
              <select className="field" value={tz} onChange={(e) => { if (iso) setLocal(isoToZonedInput(iso, e.target.value)); setTz(e.target.value); }}>
                {zones.map((z) => <option key={z.id} value={z.id}>{z.short || z.label}</option>)}
                {!zones.some((z) => z.id === tz) && <option value={tz}>{zoneMeta(tz).label}</option>}
              </select>
            </label>
          </div>
          {iso && (
            <div className={clsx('flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-[13px] font-bold', inOfficeHours(iso) ? 'bg-[var(--fill)]' : 'bg-bad/15 text-bad')}>
              <CalendarClock className="size-4 flex-none" />
              {inOfficeHours(iso) ? `${fmtIn(iso, PKT, 'full')} PKT for ${firstName(c?.full_name) || 'the closer'}` : `That's ${fmtIn(iso, PKT, 'time')} PKT, outside office hours (4 pm – 4 am).`}
            </div>
          )}
          <Button variant="primary" size="lg" block disabled={!c || !iso || !isEmail(email) || busy} loading={busy}
            onClick={async () => { if (!c || !iso || !isEmail(email)) return; setBusy(true); await onAssign(s, c, iso, tz, cleanEmail(email)); setBusy(false); }}>
            {c ? `Give it to ${firstName(c.full_name)}` : 'Pick a closer'}
          </Button>
          <p className="text-3 -mt-2 text-center text-[12px] font-semibold">The prospect only ever sees their own time zone.</p>
        </div>
      )}
    </Sheet>
  );
}

/** Once, on a computer: sign in as jesse@nuuke.us so invites go from that calendar. */
function ConnectGoogle() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <div className="glass mb-3 flex items-center gap-3 rounded-[22px] p-4">
      <CalendarCheck2 className="size-6 flex-none text-iris" />
      <div className="min-w-0 flex-1">
        <div className="font-extrabold">Send invites from jesse@nuuke.us</div>
        <div className="text-2 text-[13px] leading-snug">Connect Google Calendar once. Then every meeting you give out gets a Meet link, and Google invites the closer and the prospect.</div>
      </div>
      <Button size="sm" variant="primary" loading={busy} onClick={async () => {
        setBusy(true);
        const { data, error } = await supabase.functions.invoke('google', { body: { action: 'start' } });
        setBusy(false);
        const url = (data as { url?: string } | null)?.url;
        if (error || !url) {
          const msg = await (error as { context?: Response } | null)?.context?.json?.().then((j: { error?: string }) => j.error, () => null);
          toast({ title: msg || 'Google Calendar is not set up yet', tone: 'warning' });
          return;
        }
        window.location.href = url;
      }}>Connect</Button>
    </div>
  );
}
