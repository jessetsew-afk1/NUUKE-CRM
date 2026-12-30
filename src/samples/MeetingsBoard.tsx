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
import { CalendarCheck2, CalendarClock, GripVertical } from 'lucide-react';
import { usePeople } from '@/data/common';
import { firstName } from '@/lib/format';
import { PKT, ZONES, fmtIn, isoToZonedInput, zoneMeta, zonedInputToISO } from '@/lib/timezones';
import { useToast } from '@/ui/toast';
import { Button, Sheet, Skeleton } from '@/ui/kit';
import { Initial, SectionTitle } from '@/m/ui';
import type { Profile } from '@/lib/types';
import { OFFER, deptOf, offerOf, useSampleActions, useSamples, who, type Sample } from './data';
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

export default function MeetingsBoard() {
  const board = useSamples();
  const people = usePeople();
  const act = useSampleActions();
  const toast = useToast();
  const google = useGoogle();
  const qc = useQueryClient();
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

  return (
    <div className="pb-40">
      <p className="text-2 -mt-1 mb-3 px-1 text-[14px] font-semibold">
        {waiting.length ? `${waiting.length} to give out · drag a card onto a closer` : 'Nobody is waiting for a closer.'}
      </p>
      {google.data && !google.data.connected && <ConnectGoogle />}
      <div className="grid gap-2">
        {waiting.map((s, i) => {
          const tz = theirTz(s);
          const off = s.meeting_time && !inOfficeHours(s.meeting_time);
          return (
            <motion.div key={s.id} layout role="button" tabIndex={0} onClick={() => setPick({ s, closer: null })}
              onKeyDown={(e) => { if (e.key === 'Enter') setPick({ s, closer: null }); }}
              className={clsx('m-rise relative cursor-pointer select-none rounded-[24px] bg-white p-4 pl-12 text-[#0b0b10]', drag?.s.id === s.id && 'opacity-30')}
              style={{ animationDelay: `${i * 0.04}s` }}>
              {/* Drag from the grip; the rest of the card scrolls the list and opens the picker on tap. */}
              <span aria-label="Drag onto a closer" className="absolute inset-y-0 left-0 grid w-11 cursor-grab touch-none place-items-center rounded-l-[24px] text-[#9a9aa3] active:cursor-grabbing"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => { e.stopPropagation(); start.current = { x: e.clientX, y: e.clientY, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
                onPointerMove={(e) => {
                  const st = start.current;
                  if (!st) return;
                  if (!st.moved && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 6) st.moved = true;
                  if (st.moved) setDrag({ s, x: e.clientX, y: e.clientY, over: overCloser(e.clientX, e.clientY) });
                }}
                onPointerUp={(e) => {
                  const st = start.current;
                  start.current = null;
                  setDrag(null);
                  if (!st?.moved) { setPick({ s, closer: null }); return; }
                  const c = closers.find((p) => p.id === overCloser(e.clientX, e.clientY));
                  if (c) setPick({ s, closer: c });
                }}
                onPointerCancel={() => { start.current = null; setDrag(null); }}>
                <GripVertical className="size-5" />
              </span>
              <div className="m-display text-[20px] leading-tight tracking-[-0.02em]">{who(s)}</div>
              <div className="mt-1.5 flex items-end justify-between gap-3">
                <div className="min-w-0 text-[13px] text-[#6e6e76]">{`${OFFER[offerOf(s)].label}${s.views ? ` · opened ${s.views}×` : ''}`}</div>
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
      <div className="fixed inset-x-0 z-20 px-4 lg:left-[288px]" style={{ bottom: 'calc(max(14px, env(safe-area-inset-bottom) + 4px) + 80px)' }}>
        <div className="glass-strong no-scrollbar mx-auto flex max-w-[720px] gap-2 overflow-x-auto rounded-[28px] p-2.5">
          {closers.map((c) => (
            <button key={c.id} type="button" data-closer={c.id}
              onClick={() => waiting[0] && setPick({ s: waiting[0], closer: c })}
              className={clsx('m-press flex w-[74px] flex-none flex-col items-center gap-1 rounded-[20px] py-2 transition-colors', drag?.over === c.id ? 'bg-iris text-white' : 'hover:bg-[var(--fill)]')}>
              <Initial name={c.full_name ?? '?'} size={42} />
              <span className="max-w-full truncate px-1 text-[12px] font-extrabold">{firstName(c.full_name)}</span>
              <span className={clsx('text-[10px] font-bold', drag?.over === c.id ? 'text-white/80' : 'text-3')}>{`${load(c.id)} today`}</span>
            </button>
          ))}
        </div>
      </div>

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
            const when = `${fmtIn(iso, tz, 'full')} their time · ${fmtIn(iso, PKT, 'time')} PKT.`;
            if (!google.data?.connected) {
              toast({ title: `Given to ${firstName(closer.full_name)}`, body: `${when} Connect Google Calendar to send invites automatically; until then ${firstName(closer.full_name)} sends the Meet invite.`, tone: 'success' });
              return;
            }
            try {
              const r = await sendInvite(meetingId, email);
              toast({ title: `Invite sent from ${r.from ?? google.data.email}`, body: `${when} ${firstName(closer.full_name)} (${r.closer_email ?? email}) and ${firstName(s.name) || 'the prospect'} have it, with a Meet link.`, tone: 'success' });
            } catch (e) {
              toast({ title: `Given to ${firstName(closer.full_name)}, but the invite failed`, body: `${(e as Error).message} Try again from the booked list.`, tone: 'warning' });
            }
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
