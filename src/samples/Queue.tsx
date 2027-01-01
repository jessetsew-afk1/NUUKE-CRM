/**
 * The project managers' samples queue: the most urgent sample big and white (red and throbbing
 * once it's late), the rest soonest first, each with its countdown ring.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { Undo2 } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import { ago, firstName } from '@/lib/format';
import { useToast } from '@/ui/toast';
import { Chips, DeptIcon, Ring, SectionTitle, Tag } from '@/m/ui';
import { Skeleton } from '@/ui/kit';
import { syncCountdowns } from '@/app/widgets';
import { DEPT, OFFER, OPEN, clockColor, clockOf, deptOf, hm, hms, offerOf, noAnswers, priorityOf, useSampleActions, useSamples, useTick, who, type Department, type Sample } from './data';

const BACKLOG_MS = 48 * 3600_000;
const what = (s: Sample) => `${OFFER[offerOf(s)].label}${s.niche ? ` · ${s.niche}` : s.business ? ` · ${s.business}` : ''}`;
/** The late hero's red: deep enough that white text on it passes 4.5:1 (#ff453a only reaches 3.4:1). */
const LATE = '#d92d20';
const pri = (s: Sample, late: boolean): [string, string] => (late ? ['#fff', LATE] : priorityOf(s) === 1 ? ['#ff453a', '#fff'] : ['var(--fill-2)', 'var(--text-2)']);

export default function Queue() {
  const { profile } = useAuth();
  const board = useSamples();
  const people = usePeople();
  const now = useTick();
  const [dept, setDept] = useState<'all' | Department>('all');
  const name = useMemo(() => new Map((people.data ?? []).map((p) => [p.id, firstName(p.full_name)])), [people.data]);
  // The Lock Screen countdown (iPhone app) ends for any card that has left my list (sent, lost, given to someone
  // else) and goes back to "making" when a send is undone. The board has every open card: one missing has moved on.
  useEffect(() => { if (board.data) syncCountdowns(board.data.samples, profile?.id, true); }, [board.data, profile?.id]);

  const all = board.data?.samples ?? [];
  const open = all.filter((s) => OPEN.includes(s.stage));
  const sending = open.filter((s) => s.send_after);
  // Waiting for their answers on purpose: the clock is stopped, so they sit apart from the ones to make.
  const quiet = open.filter((s) => !s.send_after && s.waiting_since && (dept === 'all' || deptOf(s) === dept));
  const waiting = open.filter((s) => !s.send_after && !s.waiting_since);
  const inDept = (s: Sample) => dept === 'all' || deptOf(s) === dept;
  const fresh = waiting.filter((s) => s.taken_by || now - Date.parse(s.yes_at ?? s.stage_at) < BACKLOG_MS);
  const old = waiting.filter((s) => !fresh.includes(s) && inDept(s)).sort((a, b) => Date.parse(b.yes_at ?? b.stage_at) - Date.parse(a.yes_at ?? a.stage_at));
  const counts = { all: waiting.length, books: 0, build: 0, marketing: 0 } as Record<'all' | Department, number>;
  waiting.forEach((s) => { counts[deptOf(s)]++; });
  const list = fresh.filter((s) => dept === 'all' || deptOf(s) === dept)
    .sort((a, b) => Date.parse(a.due_at ?? a.stage_at) - Date.parse(b.due_at ?? b.stage_at));
  const late = waiting.filter((s) => s.due_at && Date.parse(s.due_at) < now).length;
  const unseen = waiting.filter((s) => !s.taken_by).length;

  // This week: sent on time in a row, and how many turned into meetings.
  const week = all.filter((s) => s.sent_at && now - Date.parse(s.sent_at) < 7 * 86400_000).sort((a, b) => Date.parse(b.sent_at!) - Date.parse(a.sent_at!));
  let streak = 0;
  for (const s of week) { if (s.due_at && Date.parse(s.sent_at!) <= Date.parse(s.due_at)) streak++; else break; }
  const meetings = week.filter((s) => ['meeting_requested', 'booked', 'won'].includes(s.stage)).length;

  if (board.isLoading) return <div className="grid gap-2"><Skeleton className="h-40 rounded-[30px]" /><Skeleton className="h-16 rounded-[22px]" /><Skeleton className="h-16 rounded-[22px]" /></div>;
  if (board.error) return <p className="text-2 px-1 py-6">{(board.error as Error).message}</p>;

  const hero = list[0];
  return (
    <div>
      <p className="text-2 -mt-1 mb-3 px-1 text-[14px] font-semibold in-[.midnight]:text-[16px]">
        {`${waiting.length} to make · ${late ? `${late} late` : 'none late'} · ${unseen} not taken`}
      </p>
      <Chips label="Department" value={dept} onChange={setDept}
        options={[{ v: 'all', label: 'All', n: counts.all }, ...(['books', 'build', 'marketing'] as Department[]).map((d) => ({ v: d, label: DEPT[d].label, n: counts[d] }))]} />

      {sending.length > 0 && <Sending items={sending} now={now} />}

      {hero ? <Hero s={hero} now={now} owner={hero.taken_by ? name.get(hero.taken_by) : undefined} me={profile?.id} /> : (
        <div className="m-rise glass mt-3.5 rounded-[28px] px-5 py-9 text-center">
          <div className="m-display text-[22px] tracking-[-0.03em]">All caught up</div>
          <div className="text-2 mt-1.5 text-[14px]">{dept === 'all' ? 'No sample is waiting. New yeses land here with a ping.' : 'Nothing waiting in this department.'}</div>
        </div>
      )}

      {list.length > 1 && (
        <>
          <SectionTitle right="soonest first">Up next</SectionTitle>
          <div className="grid gap-1.5">
            {list.slice(1).map((s, i) => <Row key={s.id} s={s} now={now} i={i} owner={s.taken_by ? name.get(s.taken_by) : undefined} me={profile?.id} />)}
          </div>
        </>
      )}

      {old.length > 0 && (
        <>
          <SectionTitle>{old.length === 1 ? 'Said yes, nobody is making it' : `${old.length} said yes, nobody is making them`}</SectionTitle>
          <div className="grid gap-1.5">{old.map((s, i) => <Row key={s.id} s={s} now={now} i={i} me={profile?.id} />)}</div>
        </>
      )}
      {quiet.length > 0 && (
        <>
          <SectionTitle right="the clock is stopped">Waiting for their answers</SectionTitle>
          <div className="grid gap-1.5">{quiet.map((s, i) => <Row key={s.id} s={s} now={now} i={i} owner={s.taken_by ? name.get(s.taken_by) : undefined} me={profile?.id} />)}</div>
        </>
      )}

      <div className="m-rise mt-5 flex items-center gap-3.5 rounded-[24px] border border-[var(--fill)] bg-[var(--glass-weak)] p-4">
        <span className="m-display text-[34px] text-mint">{streak}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-extrabold">On time in a row</span>
          <span className="text-2 block text-[13px]">{`This week: ${week.length} sent · ${meetings} turned into meetings`}</span>
        </span>
      </div>
    </div>
  );
}

function Hero({ s, now, owner, me }: { s: Sample; now: number; owner?: string; me?: string }) {
  const c = clockOf(s, now);
  const late = c.left < 0;
  const [pBg, pInk] = pri(s, late);
  const ring = late ? '#fff' : clockColor(c.left, c.total);
  const cta = !s.taken_by ? 'Start' : s.taken_by === me ? 'Keep going' : `${owner ?? 'Someone'} has it`;
  return (
    <Link to={`/samples/card/${s.id}`}
      className={clsx('m-rise m-press relative mt-3.5 block overflow-hidden rounded-[30px] p-[18px]', late ? 'm-throb bg-[#d92d20] text-white' : 'bg-white text-[#0b0b10]')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Tag bg={pBg} ink={pInk} className="h-6 px-[9px] text-[11px]">{priorityOf(s) === 1 ? 'P1 · 6 h' : 'P2 · 24 h'}</Tag>
            <span className={clsx('text-[12px] font-extrabold', !late && 'opacity-75')}>{DEPT[deptOf(s)].label}</span>
          </div>
          <div className="m-display mt-2.5 text-[26px] leading-[1.05] tracking-[-0.03em]">{who(s)}</div>
          <div className={clsx('mt-1 text-[14px]', !late && 'opacity-75')}>{what(s)}</div>
        </div>
        <Ring share={late ? 1 : c.share} color={ring} size={86} thick={8} track={late ? 'rgba(255,255,255,.25)' : 'rgba(11,11,16,.1)'} hole={late ? LATE : '#fff'}>
          {/* Late, the clock keeps running ("25:02 late"), as on the board. */}
          <span className="m-display text-[15px] leading-[1.1] tracking-normal">{hms(c.left)}<span className={clsx('block font-sans text-[10px] font-bold', !late && 'opacity-70')}>{late ? 'late' : 'left'}</span></span>
        </Ring>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2.5">
        <span className={clsx('min-w-0 flex-1 truncate text-[12px] font-bold', !late && 'opacity-70')}>{`Goes back from ${s.inbox || 'the same inbox'}`}</span>
        <span className={clsx('flex h-10 flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-[18px] text-[14px] font-extrabold', late ? 'bg-white text-[#d92d20]' : 'bg-[#0b0b10] text-white')}>{cta} →</span>
      </div>
    </Link>
  );
}

function Row({ s, now, i, owner, me }: { s: Sample; now: number; i: number; owner?: string; me?: string }) {
  const c = clockOf(s, now);
  const late = c.left < 0;
  const color = clockColor(c.left, c.total);
  const [pBg, pInk] = pri(s, false);
  const state = s.waiting_since ? (s.taken_by === me ? 'You' : owner ?? '') : !s.taken_by ? 'New' : s.taken_by === me ? 'Making' : owner ?? 'Taken';
  return (
    <Link to={`/samples/card/${s.id}`} className="m-rise m-press glass flex items-center gap-3 rounded-[22px] py-3 pl-3 pr-3.5" style={{ animationDelay: `${i * 0.04}s` }}>
      <span className="relative">
        <Ring share={s.waiting_since ? 0.03 : late ? 1 : c.share} color={s.waiting_since ? 'var(--fill-2)' : color} size={46} thick={5}>
          <DeptIcon kind={DEPT[deptOf(s)].icon} />
        </Ring>
        {!s.taken_by && <span className="m-beat absolute -right-0.5 -top-0.5 size-3.5 rounded-full border-[2.5px] border-[var(--glass)] bg-iris" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5"><span className="truncate font-extrabold">{who(s)}</span><Tag bg={pBg} ink={pInk}>{`P${priorityOf(s)}`}</Tag></span>
        <span className="text-2 block truncate text-[13px]">{what(s)}{noAnswers(s) ? ' · no answers yet' : ''}</span>
      </span>
      <span className="flex-none text-right">
        {s.waiting_since ? <span className="text-2 block text-[13px] font-extrabold">{ago(s.waiting_since)}</span>
          : <span className="m-display block text-[15px] tracking-normal" style={{ color }}>{late ? `${hm(c.left)} late` : hm(c.left)}</span>}
        <span className="text-3 block text-[11px] font-bold">{state}</span>
      </span>
    </Link>
  );
}

/** Samples in their 10-minute undo window. */
function Sending({ items, now }: { items: Sample[]; now: number }) {
  const act = useSampleActions();
  const toast = useToast();
  return (
    <div className="mt-3.5 grid gap-1.5">
      {items.map((s) => {
        const left = (Date.parse(s.send_after!) - now) / 1000;
        return (
          <div key={s.id} className="m-rise flex items-center gap-3 rounded-[22px] bg-iris/15 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold">{`Sending to ${s.name || s.email}`}</span>
              <span className="text-2 block text-[13px]">{left > 0 ? `Goes out from ${s.inbox || 'the same inbox'} in ${hms(left)}` : 'Handing it to the engine…'}</span>
            </span>
            {left > 0 && (
              <button type="button" className="m-press flex h-9 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-[13px] font-extrabold"
                onClick={() => act.undo(s.id).then(() => toast({ title: 'Send undone', tone: 'info' }), (e: Error) => toast({ title: e.message, tone: 'danger' }))}>
                <Undo2 className="size-3.5" />Undo
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
