import SmsPulse from '@/samples/SmsPulse';
/**
 * The admins' Today, Midnight style: today's yeses big, ten numbers that say whether the
 * company is on track, the outreach funnel by department, and which inboxes are sending.
 * "Today" is the Pakistan calendar day, like the rest of the CRM. The numbers (useAdminToday) and
 * the admin's jobs (useJobs) are shared with the classic admin home (src/pages/admin/AdminOutreach.tsx).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { ChevronRight } from 'lucide-react';
import { must, supabase } from '@/lib/supabase';
import { useAttendanceBoard } from '@/data/admin';
import { greeting, firstName } from '@/lib/format';
import { usePeople } from '@/data/common';
import { useAuth } from '@/app/auth';
import { PushReminderCard } from '@/app/PushReminder';
import { pkDay } from '@/data/emailOutreach';
import { Skeleton } from '@/ui/kit';
import { Chips, SectionTitle } from './ui';
import { DEPT, OFFER, OPEN, hm, offerOf, useSamples, type Department, type Sample } from '@/samples/data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;
const DAY = 86400_000;
/** Cold emails a day across every inbox. */
export const DAILY_GOAL = 1000;
/** Where a reply rate or on-time share stops being good (green) and turns amber. */
export const replyOk = (rate: number) => rate >= 0.02;
export const onTimeOk = (onTime: number, sent: number) => !sent || onTime / sent >= 0.9;
/** Yeses older than this are backlog on the samples queue, not "late" (src/samples/Queue.tsx). */
const BACKLOG_MS = 48 * 3600_000;
const podDept = (pod: string): Department =>
  ['ebooks', 'books', 'story-house'].includes(pod) ? 'books' : ['apps-product', 'ai-automation', '3d-motion'].includes(pod) ? 'build' : 'marketing';

interface Mail { pod: string; inbox: string; direction: 'in' | 'out'; at: string; ext_id: string }

async function pages<T>(build: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, cap = 20_000) {
  const out: T[] = [];
  for (let a = 0; a < cap; a += 1000) {
    const page = must(await build(a, a + 999)) as T[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

function useNumbers(enabled: boolean) {
  return useQuery({
    queryKey: ['admin-today'], refetchInterval: 120_000, staleTime: 60_000, enabled,
    queryFn: async () => {
      const since = new Date(Date.now() - 7 * DAY).toISOString();
      const waiting = (stage: string) => db.from('email_leads').select('id', { count: 'exact', head: true }).eq('stage', stage);
      const [mail, leads, links, toBook, questions] = await Promise.all([
        pages<Mail>((a, b) => db.from('email_messages').select('pod,inbox,direction,at,ext_id').gte('at', since).order('at', { ascending: false }).range(a, b)),
        pages<Sample>((a, b) => db.from('email_leads').select('id,pod,department,stage,stage_at,yes_at,due_at,sent_at,meeting_time,inbox').or(`yes_at.gte.${since},stage_at.gte.${since},meeting_time.gte.${since}`).range(a, b)),
        db.from('payment_links').select('id', { count: 'exact', head: true }).eq('status', 'open'),
        // Every one still waiting, however old: these are the admin's jobs, not this week's numbers.
        waiting('meeting_requested'),
        db.from('open_replies').select('id', { count: 'exact', head: true }).in('status', ['new', 'mine']).in('kind', ['sales', 'care']),
      ]);
      return { mail: mail.filter((m) => !m.ext_id.startsWith('draft:')), leads, openPayments: links.count ?? 0, toBook: toBook.count ?? 0, questions: questions.count ?? 0 };
    },
  });
}

export type JobTone = 'iris' | 'red' | 'dark';
export interface Job { key: string; n: number; title: string; sub: string; to: string; tone: JobTone }

/** The admin's jobs, as the board's three rows: meetings to give out, late samples, questions. Only the ones with something in them. */
export function useJobs(toBook: number, questions: number): Job[] {
  const board = useSamples();
  const people = usePeople();
  const now = Date.now();
  // Late the way the samples queue counts it: still waiting (not in the send window), due passed, not backlog.
  const late = (board.data?.samples ?? [])
    .filter((s) => OPEN.includes(s.stage) && !s.send_after && !s.waiting_since && s.due_at && Date.parse(s.due_at) < now && now - Date.parse(s.yes_at ?? s.stage_at) < BACKLOG_MS)
    .sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));
  const first = late[0];
  const owner = first?.taken_by ? firstName(people.data?.find((p) => p.id === first.taken_by)?.full_name) : '';
  const rows: Job[] = [];
  if (toBook > 0) rows.push({ key: 'book', n: toBook, title: toBook === 1 ? 'Meeting to book' : 'Meetings to book', sub: toBook === 1 ? 'Drag it onto a closer' : 'Drag each onto a closer', to: '/samples/meetings', tone: 'iris' });
  if (first) {
    const what = OFFER[offerOf(first)].label.replace(/^Free /, '').toLowerCase();
    const name = first.name.trim() || first.email.split('@')[0];
    rows.push({
      key: 'late', n: late.length, title: late.length === 1 ? 'Sample late' : 'Samples late', tone: 'red',
      sub: [`${name}’s ${what}`, hm((now - Date.parse(first.due_at!)) / 1000), owner || 'Not taken'].join(' · ') + (late.length > 1 ? ` · +${late.length - 1} more` : ''),
      to: late.length === 1 ? `/samples/card/${first.id}` : '/samples',
    });
  }
  if (questions > 0) rows.push({ key: 'ask', n: questions, title: questions === 1 ? 'Reply needs a person' : 'Replies need a person', sub: questions === 1 ? 'They wrote back. See who has it' : 'They wrote back. See who has each one', to: '/samples/replies', tone: 'dark' });
  return rows;
}

function Jobs({ toBook, questions }: { toBook: number; questions: number }) {
  const rows = useJobs(toBook, questions);
  if (!rows.length) return null;
  const look = {
    iris: { card: 'bg-iris text-white', n: 'text-white', sub: 'text-white/75', chev: 'text-white/80' },
    red: { card: 'bg-[#2a0d0b] text-white shadow-[inset_0_0_0_1.5px_rgba(255,69,58,0.45)]', n: 'text-bad', sub: 'text-[#ff8a82]', chev: 'text-[#ff8a82]' },
    dark: { card: 'bg-[var(--glass)] text-white', n: 'text-warn', sub: 'text-2', chev: 'text-3' },
  } as const;
  return (
    <div className="mt-2 grid gap-2">
      {rows.map((r, i) => (
        <Link key={r.key} to={r.to} className={clsx('m-rise m-press flex items-center gap-3 rounded-[24px] p-4', look[r.tone].card)} style={{ animationDelay: `${0.04 + i * 0.04}s` }}>
          <span className={clsx('m-display tabular min-w-[24px] text-[30px]', look[r.tone].n)}>{r.n}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-extrabold leading-tight">{r.title}</span>
            <span className={clsx('mt-0.5 line-clamp-2 text-[13px] font-semibold leading-snug', look[r.tone].sub)}>{r.sub}</span>
          </span>
          <ChevronRight className={clsx('size-[18px] shrink-0', look[r.tone].chev)} />
        </Link>
      ))}
    </div>
  );
}

/** An inbox that hasn't sent for this long shows amber. */
export const isQuiet = (last: number) => Date.now() - last > 6 * 3600_000;
/** A funnel bar's width: square-rooted, so the small steps still show next to thousands of emails. */
export const funnelWidth = (v: number, top: number) => `${v ? Math.max(4, Math.sqrt(v / top) * 100) : 0}%`;

/** Today's outreach numbers, worked out once for both looks. `on` false skips the fetch. */
export function useAdminToday(on = true) {
  const q = useNumbers(on);
  const today = pkDay(new Date());

  const n = useMemo(() => {
    if (!q.data) return null;
    const { mail, leads, openPayments, toBook, questions } = q.data;
    const now = Date.now();
    const isToday = (iso: string | null | undefined) => !!iso && pkDay(iso) === today;
    const sentToday = mail.filter((m) => m.direction === 'out' && isToday(m.at)).length;
    const sent7 = mail.filter((m) => m.direction === 'out').length;
    const replies7 = mail.filter((m) => m.direction === 'in').length;
    const yesToday = leads.filter((l) => isToday(l.yes_at));
    const sentSamples = leads.filter((l) => l.sent_at && l.stage !== 'built' && now - Date.parse(l.sent_at) < 7 * DAY);
    const onTime = sentSamples.filter((l) => l.due_at && Date.parse(l.sent_at!) <= Date.parse(l.due_at)).length;
    const meetings = leads.filter((l) => l.meeting_time && Math.abs(Date.parse(l.meeting_time) - now) < 7 * DAY && ['booked', 'won'].includes(l.stage));
    const meetingsToday = meetings.filter((l) => isToday(l.meeting_time)).length;
    const won = leads.filter((l) => l.stage === 'won' && now - Date.parse(l.stage_at) < 7 * DAY).length;
    const live = leads.filter((l) => ['yes_1', 'ready_to_build', 'building'].includes(l.stage) && l.due_at && now - Date.parse(l.yes_at ?? l.stage_at) < 2 * DAY);
    const late = live.filter((l) => Date.parse(l.due_at!) < now).length;

    const byDept = (d: 'all' | Department) => {
      const inD = <T extends { pod: string }>(x: T) => d === 'all' || podDept(x.pod) === d;
      const ls = leads.filter(inD);
      return [
        ['Emails sent', mail.filter((m) => m.direction === 'out' && inD(m)).length, '#ffffff'],
        ['Replied', mail.filter((m) => m.direction === 'in' && inD(m)).length, '#9a9aa3'],
        ['Said yes', ls.filter((l) => l.yes_at && now - Date.parse(l.yes_at) < 7 * DAY).length, '#7c5cff'],
        ['Sample sent', ls.filter((l) => l.sent_at && l.stage !== 'built' && now - Date.parse(l.sent_at) < 7 * DAY).length, '#a996ff'],
        ['Meeting', ls.filter((l) => ['meeting_requested', 'booked', 'won'].includes(l.stage)).length, '#ff9f0a'],
        ['Won', ls.filter((l) => l.stage === 'won').length, '#34d3a0'],
      ] as [string, number, string][];
    };
    const inboxes = new Map<string, { sent: number; last: number }>();
    for (const m of mail) {
      if (m.direction !== 'out' || !m.inbox) continue;
      const x = inboxes.get(m.inbox) ?? { sent: 0, last: 0 };
      if (isToday(m.at)) x.sent++;
      x.last = Math.max(x.last, Date.parse(m.at));
      inboxes.set(m.inbox, x);
    }
    const yesBy = (['marketing', 'books', 'build'] as Department[]).map((d) => [d, yesToday.filter((l) => (l.department || podDept(l.pod)) === d).length] as const).filter(([, c]) => c);
    return {
      sentToday, replyRate: sent7 ? Math.min(1, replies7 / sent7) : 0, yesToday, yesBy, onTime, sentSamples: sentSamples.length, toBook, meetings: meetings.length,
      meetingsToday, won, openPayments, live: live.length, late, byDept, inboxes: [...inboxes.entries()].sort((a, b) => b[1].sent - a[1].sent),
      questions,
    };
  }, [q.data, today]);
  return { q, n };
}

export default function AdminToday() {
  const { profile } = useAuth();
  const { q, n } = useAdminToday();
  const shift = useAttendanceBoard();
  const [dept, setDept] = useState<'all' | Department>('all');

  const rows = shift.data ?? [];
  const working = rows.filter((r) => r.state !== 'day_off');
  const on = rows.filter((r) => r.state === 'online' || r.state === 'break');
  const onBreak = rows.filter((r) => r.state === 'break').length;
  const lateIn = on.filter((r) => r.late_minutes >= 15).length;

  if (q.isLoading || !n) return <div className="grid gap-2 pt-2"><Skeleton className="h-36 rounded-[30px]" /><div className="grid grid-cols-2 gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-[24px]" />)}</div></div>;
  if (q.error) return <p className="text-2 py-6">{(q.error as Error).message}</p>;

  const tiles: { k: string; v: string; of?: string; c: string; bar?: number; s: string; to: string }[] = [
    { k: 'Sent today', v: n.sentToday.toLocaleString(), of: ` / ${DAILY_GOAL.toLocaleString()}`, c: '#fff', bar: Math.min(100, (n.sentToday / DAILY_GOAL) * 100), s: `${Math.max(0, DAILY_GOAL - n.sentToday).toLocaleString()} to go today`, to: '/samples/email' },
    { k: 'Reply rate', v: `${(n.replyRate * 100).toFixed(1)}%`, c: replyOk(n.replyRate) ? '#34d3a0' : '#ff9f0a', s: 'Last 7 days', to: '/samples/email' },
    { k: 'Samples on time', v: n.sentSamples ? `${Math.round((n.onTime / n.sentSamples) * 100)}%` : '—', c: onTimeOk(n.onTime, n.sentSamples) ? '#34d3a0' : '#ff9f0a', bar: n.sentSamples ? (n.onTime / n.sentSamples) * 100 : 0, s: `${n.onTime} of ${n.sentSamples} this week`, to: '/samples/sent' },
    { k: 'Samples open', v: String(n.live), c: n.late ? '#ff453a' : '#fff', s: n.late ? `${n.late} late right now` : 'None late', to: '/samples' },
    { k: 'Meetings', v: String(n.meetings), c: '#fff', s: `${n.toBook} to give out · ${n.meetingsToday} today`, to: '/samples/meetings' },
    { k: 'Won this week', v: String(n.won), of: n.won === 1 ? ' deal' : ' deals', c: '#34d3a0', s: 'From free samples', to: '/samples/sent' },
    { k: 'On shift now', v: String(on.length), of: ` / ${working.length}`, c: '#fff', bar: working.length ? (on.length / working.length) * 100 : 0, s: `${lateIn} late · ${onBreak} on break`, to: '/admin/attendance' },
    { k: 'Payments open', v: String(n.openPayments), c: n.openPayments ? '#ff9f0a' : '#fff', s: 'Links sent, not paid', to: '/payments' },
  ];
  const funnel = n.byDept(dept);
  const top = Math.max(1, ...funnel.map((f) => f[1]));

  return (
    <div className="mx-auto max-w-[760px] pb-6">
      <p className="text-2 px-1 text-[14px] font-semibold">{`${greeting()}, ${firstName(profile?.full_name)}`}</p>
      <PushReminderCard className="mt-3" />
      <SmsPulse />
      <Link to="/samples" className="m-rise m-press mt-3 block rounded-[30px] bg-white p-5 text-[#0b0b10]">
        <div className="text-[13px] font-extrabold text-[#6e6e76]">New yeses today</div>
        <div className="mt-1 flex items-end gap-3">
          <span className="m-display text-[64px] leading-none">{n.yesToday.length}</span>
          <span className="mb-1.5 text-[14px] font-bold text-[#45454d]">{n.yesBy.length ? n.yesBy.map(([d, c]) => `${c} ${DEPT[d].label.toLowerCase()}`).join(' · ') : 'None yet today'}</span>
        </div>
        <div className="mt-3 flex items-center justify-between text-[13px] font-extrabold"><span>{n.late ? `${n.late} sample${n.late === 1 ? ' is' : 's are'} late` : 'Every sample is on time'}</span><ChevronRight className="size-4" /></div>
      </Link>

      <Jobs toBook={n.toBook} questions={n.questions} />

      <div className="mt-2 grid grid-cols-2 gap-2">
        {tiles.map((t, i) => (
          <Link key={t.k} to={t.to} className="m-rise m-press glass rounded-[24px] p-4" style={{ animationDelay: `${0.06 + i * 0.03}s` }}>
            <div className="text-2 text-[12px] font-extrabold">{t.k}</div>
            <div className="mt-1.5"><span className="m-display text-[30px] tracking-[-0.04em]" style={{ color: t.c }}>{t.v}</span>{t.of && <span className="text-3 text-[14px] font-bold">{t.of}</span>}</div>
            {t.bar != null && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--fill)]">
                <motion.div className="h-full rounded-full" style={{ background: t.c }} initial={{ width: 0 }} animate={{ width: `${t.bar}%` }} transition={{ duration: 0.8, delay: 0.1 + i * 0.03 }} />
              </div>
            )}
            <div className="text-3 mt-1.5 text-[12px] font-semibold leading-snug">{t.s}</div>
          </Link>
        ))}
      </div>

      <SectionTitle right="last 7 days">Outreach, start to finish</SectionTitle>
      <Chips label="Department" value={dept} onChange={setDept} options={[{ v: 'all', label: 'All' }, ...(['books', 'build', 'marketing'] as Department[]).map((d) => ({ v: d, label: DEPT[d].label }))]} />
      <div className="glass mt-2.5 grid gap-2.5 rounded-[24px] p-4">
        {funnel.map(([k, v, c], i) => (
          <div key={k}>
            <div className="flex justify-between text-[13px] font-bold"><span>{k}</span><span className="tabular">{v.toLocaleString()}</span></div>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-[var(--fill)]">
              <motion.div key={`${dept}-${k}`} className="h-full rounded-full" style={{ background: c }} initial={{ width: 0 }}
                animate={{ width: funnelWidth(v, top) }} transition={{ duration: 0.7, delay: i * 0.05 }} />
            </div>
          </div>
        ))}
      </div>

      <SectionTitle right={`${n.inboxes.length} sending`}>Inboxes</SectionTitle>
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        {n.inboxes.map(([inbox, x]) => {
          const quiet = isQuiet(x.last);
          return (
            <span key={inbox} className="glass flex h-9 flex-none items-center gap-2 rounded-full px-3 text-[13px] font-bold">
              <span className="size-2 rounded-full" style={{ background: quiet ? '#ff9f0a' : '#34d3a0' }} />{inbox}<span className="text-3">{x.sent}</span>
            </span>
          );
        })}
        {!n.inboxes.length && <span className="text-3 text-[13px]">No emails in the last 7 days.</span>}
      </div>

      <Link to="/admin/overview" className="m-press glass mt-6 flex items-center justify-between rounded-[22px] px-4 py-3.5 font-extrabold">
        Full company overview<ChevronRight className="text-3 size-4" />
      </Link>
    </div>
  );
}
