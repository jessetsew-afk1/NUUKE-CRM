/**
 * People who wrote back with something other than a yes. Needs a person: a salesperson takes over, and admins
 * see who has it and how long it has waited. Back later: they're away, and the first email goes again on their day.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { format, parseISO } from 'date-fns';
import { CalendarClock, ChevronDown, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import { ago, firstName } from '@/lib/format';
import { useToast } from '@/ui/toast';
import { Picker, Skeleton } from '@/ui/kit';
import { Chips, Initial, SectionTitle } from '@/m/ui';
import { who } from './data';
import Everyone from './Everyone';
import { isOpen, useOpenReplies, useReplyActions, type OpenReply } from './openReplies';

type View = 'everyone' | 'person' | 'away' | 'done';
const HOUR = 3600_000;
const said = (r: OpenReply) => `“${r.said.replace(/\s+/g, ' ').trim().slice(0, 180)}${r.said.length > 180 ? '…' : ''}”`;

export default function OpenReplies() {
  const { profile } = useAuth();
  const q = useOpenReplies();
  const people = usePeople();
  const runs = profile?.role === 'admin' || !!profile?.is_sales_lead;
  const [view, setView] = useState<View>(profile?.role === 'admin' ? 'everyone' : 'person');
  const name = useMemo(() => new Map((people.data ?? []).map((p) => [p.id, firstName(p.full_name) ?? ''])), [people.data]);
  if (q.isLoading) return <div className="grid gap-2"><Skeleton className="h-28 rounded-[24px]" /><Skeleton className="h-28 rounded-[24px]" /></div>;
  if (q.error) return <p className="text-2 px-1 py-6">{(q.error as Error).message}</p>;
  const all = q.data ?? [];
  const care = all.filter((r) => r.kind === 'care' && r.status === 'new');
  const open = all.filter((r) => r.kind === 'sales' && isOpen(r)).sort((a, b) => Date.parse(a.said_at) - Date.parse(b.said_at));
  const later = all.filter((r) => r.status === 'later').sort((a, b) => (a.follow_on ?? '').localeCompare(b.follow_on ?? ''));
  const away = all.filter((r) => r.kind === 'away' && ['waiting', 'no_date'].includes(r.status));
  const done = all.filter((r) => ['answered', 'done', 'sent', 'skipped'].includes(r.status));
  const mine = open.filter((r) => r.owner_id === profile?.id);
  const free = open.filter((r) => !r.owner_id);
  const others = open.filter((r) => r.owner_id && r.owner_id !== profile?.id);
  const row = (r: OpenReply) => <Row key={r.id} r={r} owner={r.owner_id ? name.get(r.owner_id) : undefined} runs={runs} me={profile?.id} />;

  return (
    <div>
      <Chips label="Replies" value={view} onChange={setView} options={[
        ...(runs ? [{ v: 'everyone' as View, label: 'Everyone' }] : []),
        { v: 'person', label: 'Needs a person', n: open.length + care.length },
        ...(runs ? [{ v: 'away' as View, label: 'Back later', n: away.length }] : []),
        { v: 'done', label: 'Finished', n: done.length },
      ]} />

      {view === 'everyone' && runs && <Everyone />}
      {view === 'person' && (
        <>
          {care.length > 0 && <><SectionTitle right="nobody answers these">Careful, they're angry</SectionTitle><div className="grid gap-2">{care.map(row)}</div></>}
          {mine.length > 0 && <><SectionTitle right="longest wait first">Yours</SectionTitle><div className="grid gap-2">{mine.map(row)}</div></>}
          {free.length > 0 && <><SectionTitle>Nobody has it yet</SectionTitle><div className="grid gap-2">{free.map(row)}</div></>}
          {others.length > 0 && <><SectionTitle right="longest wait first">With the team</SectionTitle><div className="grid gap-2">{others.map(row)}</div></>}
          {later.length > 0 && <><SectionTitle>Coming back to them</SectionTitle><div className="grid gap-2">{later.map(row)}</div></>}
          {open.length + care.length + later.length === 0 && (
            <div className="m-rise glass mt-3.5 rounded-[28px] px-5 py-9 text-center">
              <div className="m-display text-[22px] tracking-[-0.03em]">Nobody is waiting</div>
              <div className="text-2 mt-1.5 text-[14px]">When someone writes back with anything except a yes or a plain no, they show up here with an alert.</div>
            </div>
          )}
        </>
      )}
      {view === 'away' && runs && <Away rows={away} />}
      {view === 'done' && (done.length
        ? <div className="mt-3.5 grid gap-2">{done.slice(0, 100).map(row)}</div>
        : <p className="text-2 glass mt-3.5 rounded-[24px] px-5 py-8 text-center text-[14px]">Replies that were answered or closed show up here.</p>)}
    </div>
  );
}

const DONE: Record<string, string> = { sample: 'Sent to the sample makers', meeting: 'Wants a meeting', no: 'Closed: a no', by_hand: 'Answered in Gmail' };

function Row({ r, owner, runs, me }: { r: OpenReply; owner?: string; runs: boolean; me?: string }) {
  const people = usePeople();
  const act = useReplyActions();
  const toast = useToast();
  const waited = Date.now() - Date.parse(r.said_at);
  const open = isOpen(r);
  const late = open && r.status === 'new' && waited > HOUR;
  const state = r.kind === 'care' ? 'Read it first'
    : r.status === 'sending' ? 'Sending the answer'
      : r.status === 'later' ? `Back to them ${r.follow_on ? format(parseISO(r.follow_on), 'EEE d MMM') : ''}`
        : !open ? (r.kind === 'away' ? (r.status === 'sent' ? 'First email sent again' : r.problem || 'Not emailed again') : DONE[r.outcome] ?? 'Answered')
          : r.status === 'new' ? `Waiting ${ago(r.said_at).replace(/ ago$/, '')}` : `${r.owner_id === me ? 'You have' : `${owner ?? 'Someone'} has`} it · ${ago(r.said_at)}`;
  return (
    <div className={clsx('m-rise glass rounded-[24px] p-3.5', r.kind === 'care' && 'shadow-[inset_0_0_0_1.5px_rgba(255,69,58,.5)]')}>
      <Link to={`/samples/reply/${r.id}`} className="m-press flex items-start gap-3">
        {r.kind === 'care' ? <span className="grid size-10 flex-none place-items-center rounded-full bg-bad/20 text-bad"><ShieldAlert className="size-5" /></span> : <Initial name={r.lead.name || r.lead.email} size={40} />}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-extrabold">{who(r.lead)}</span>
            <span className={clsx('flex-none text-[12px] font-extrabold', late || r.kind === 'care' ? 'text-bad' : 'text-2')}>{state}</span>
          </span>
          <span className="text-2 mt-0.5 block text-[12px] font-bold first-letter:uppercase">{r.why}</span>
          <span className="mt-1.5 line-clamp-2 text-[14px] leading-snug">{said(r)}</span>
          {r.problem && open && <span className="mt-1.5 block text-[13px] font-semibold text-bad">{r.problem}</span>}
        </span>
      </Link>
      {runs && open && r.kind === 'sales' && r.status !== 'sending' && (
        <div className="mt-2.5 flex items-center justify-between gap-2 pl-[52px]">
          <span className="text-2 text-[12px] font-bold">Who has it</span>
          <Picker value={r.owner_id ?? ''} onChange={(u) => { if (u) act.give(r.id, u).then(() => toast({ title: 'Handed over. They got an alert.', tone: 'success' }), (e: Error) => toast({ title: e.message, tone: 'danger' })); }}
            options={[...(r.owner_id ? [] : [{ value: '', label: 'Nobody yet' }]), ...(people.data ?? []).filter((p) => p.is_active && p.role === 'sales').map((p) => ({ value: p.id, label: p.full_name ?? '' }))]} />
        </div>
      )}
    </div>
  );
}

const today = () => format(new Date(), 'yyyy-MM-dd');

function Away({ rows }: { rows: OpenReply[] }) {
  const [showNone, setShowNone] = useState(false);
  const dated = rows.filter((r) => r.status === 'waiting' && r.back_on);
  const none = rows.filter((r) => r.status !== 'waiting' || !r.back_on);
  const days = [...new Set(dated.map((r) => r.back_on!))].sort();
  if (!rows.length) return <p className="text-2 glass mt-3.5 rounded-[24px] px-5 py-8 text-center text-[14px]">Nobody is away. When someone's auto-reply says the day they're back, they wait here.</p>;
  return (
    <>
      <p className="text-2 mt-3.5 px-1 text-[14px] leading-snug">On the day they're back, the first email goes to them again at about 10 in the morning their time, from the same inbox. Each inbox sends at most 5 of these a day, so some go a day later.</p>
      {days.map((d) => (
        <div key={d}>
          <SectionTitle right={`${dated.filter((r) => r.back_on === d).length}`}>{d < today() ? `Next working day (was back ${format(parseISO(d), 'd MMM')})` : format(parseISO(d), 'EEEE, MMMM d')}</SectionTitle>
          <div className="grid gap-1.5">{dated.filter((r) => r.back_on === d).map((r) => <AwayRow key={r.id} r={r} />)}</div>
        </div>
      ))}
      {none.length > 0 && (
        <>
          <button type="button" aria-expanded={showNone} onClick={() => setShowNone((v) => !v)} className="m-press glass mt-6 flex w-full items-center gap-3 rounded-[20px] px-4 py-3 text-left text-[14px] font-bold">
            <span className="flex-1">{`${none.length} automatic ${none.length === 1 ? 'reply' : 'replies'} with no day. Pick one to email them again.`}</span>
            <ChevronDown className={clsx('size-4 transition-transform', showNone && 'rotate-180')} />
          </button>
          {showNone && <div className="mt-2 grid gap-1.5">{none.map((r) => <AwayRow key={r.id} r={r} />)}</div>}
        </>
      )}
    </>
  );
}

function AwayRow({ r }: { r: OpenReply }) {
  const act = useReplyActions();
  const toast = useToast();
  const set = (day: string | null) => act.backOn(r.id, day).then(
    () => toast({ title: day ? `They get the first email again on ${format(parseISO(day), 'EEE d MMM')}` : `${who(r.lead)} won't be emailed again`, tone: 'success' }),
    (e: Error) => toast({ title: e.message, tone: 'danger' }));
  return (
    <div className="glass flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[22px] px-3.5 py-3">
      <Link to={`/samples/reply/${r.id}`} className="flex min-w-[200px] flex-1 items-center gap-3">
        <Initial name={r.lead.name || r.lead.email} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-extrabold">{who(r.lead).replace(/^there$/, r.lead.email)}</span>
          <span className="text-2 block truncate text-[13px]">{said(r)}</span>
          {r.problem && <span className="block text-[12px] font-semibold text-bad">{r.problem}</span>}
        </span>
      </Link>
      <label className="fill flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-bold">
        <CalendarClock className="size-3.5" aria-hidden />
        <input type="date" aria-label={`Day to email ${who(r.lead)} again`} min={today()} value={r.status === 'waiting' ? r.back_on ?? '' : ''} onChange={(e) => e.target.value && void set(e.target.value)} className="bg-transparent outline-none [color-scheme:light_dark]" />
      </label>
      <button type="button" onClick={() => void set(null)} className="m-press text-2 h-9 rounded-full px-2 text-[13px] font-bold">Don't email</button>
    </div>
  );
}
