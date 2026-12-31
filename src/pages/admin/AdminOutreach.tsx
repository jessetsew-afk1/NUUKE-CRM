/**
 * The admin's Today on the classic overview (AdminHome): the jobs waiting on them (meetings to give out, late
 * samples, questions), then the outreach numbers, the funnel by department and which inboxes are sending.
 * The numbers and the jobs are the phone look's own (src/m/AdminToday.tsx: useAdminToday, useJobs); this is
 * only their glass face. The attendance numbers the phone Today also shows are already in "Right now".
 */
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { ArrowUpRight, CalendarCheck, ChevronRight, Clapperboard, CreditCard, Reply, Send, Sparkles, Timer, Trophy } from 'lucide-react';
import { DAILY_GOAL, funnelWidth, isQuiet, onTimeOk, replyOk, useAdminToday, useJobs, type JobTone } from '@/m/AdminToday';
import { DEPT, type Department } from '@/samples/data';
import { ago, count } from '@/lib/format';
import { Button, Panel, PanelHeader, ProgressBar, Segmented, Skeleton, Stat } from '@/ui/kit';

type Numbers = NonNullable<ReturnType<typeof useAdminToday>['n']>;

const JOB_COLOR: Record<JobTone, string> = { iris: '#7C5CFF', red: '#FF453A', dark: '#FF9F0A' };
/** The funnel's steps in the classic look's chart colours (the phone's white first bar would vanish on light glass). */
const STEP_COLOR: Record<string, string> = {
  'Emails sent': '#5AB8FF', Replied: '#8E8AA0', 'Said yes': '#7C5CFF', 'Sample sent': '#A996FF', Meeting: '#FF9F0A', Won: '#30C46C',
};
const GOOD = '#30C46C';
const WARN = '#FF9F0A';

/** The jobs waiting on the admin, at the top of the overview. Nothing when there are none. */
export function AdminJobs({ toBook, questions }: { toBook: number; questions: number }) {
  const rows = useJobs(toBook, questions);
  if (!rows.length) return null;
  return (
    <Panel strong className="mb-5">
      <PanelHeader title="Your jobs" sub="Waiting on you right now: meetings to give out, late samples and questions" />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => {
          const c = JOB_COLOR[r.tone];
          return (
            <Link key={r.key} to={r.to} className="fill group flex items-center gap-3.5 rounded-[20px] p-4 transition-colors hover:bg-[var(--fill-2)]"
              style={r.tone === 'red' ? { boxShadow: `inset 0 0 0 1.5px ${c}73` } : undefined}>
              <span className="tabular grid size-12 shrink-0 place-items-center rounded-2xl font-display text-[24px] font-black" style={{ background: `${c}1F`, color: c }}>{r.n}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold leading-tight">{r.title}</span>
                <span className={clsx('mt-0.5 line-clamp-2 text-[13px] leading-snug', r.tone === 'red' ? 'text-bad' : 'text-2')}>{r.sub}</span>
              </span>
              <ChevronRight className="text-3 size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </Link>
          );
        })}
      </div>
    </Panel>
  );
}

/** A KPI that opens the page behind it. */
function LinkStat({ to, ...p }: { to: string; label: ReactNode; value: ReactNode; sub?: ReactNode; icon?: ReactNode; accent?: string }) {
  return (
    <Link to={to} className="group block rounded-[var(--radius-glass)]">
      <Stat {...p} className="h-full transition-colors group-hover:bg-[var(--glass-strong)]" />
    </Link>
  );
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** The outreach numbers, the funnel and the inboxes, below the sales numbers. */
export function AdminOutreach({ q, n }: ReturnType<typeof useAdminToday>) {
  if (q.error) return <Panel className="mb-5"><p className="text-2 text-[14px]">{(q.error as Error).message}</p></Panel>;
  return (
    <>
      <div className="mb-3 mt-1 flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-[17px] font-extrabold">Outreach & samples</h2>
        <span className="text-3 text-[13px]">Today, and the last 7 days</span>
      </div>
      {!n ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Skeleton key={i} className="h-[134px] rounded-[var(--radius-glass)]" />)}</div>
      ) : (
        <>
          <OutreachStats n={n} />
          <div className="mb-5 grid gap-5 xl:grid-cols-[1.2fr_1fr]">
            <Funnel n={n} />
            <Inboxes n={n} />
          </div>
        </>
      )}
    </>
  );
}

function OutreachStats({ n }: { n: Numbers }) {
  const onTime = n.sentSamples ? n.onTime / n.sentSamples : 0;
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <LinkStat to="/samples" label="New yeses today" value={count(n.yesToday.length)} icon={<Sparkles className="size-4" />} accent="#7C5CFF"
        sub={n.yesBy.length ? n.yesBy.map(([d, c]) => `${c} ${DEPT[d].label.toLowerCase()}`).join(' · ') : 'None yet today'} />
      <LinkStat to="/samples/email" label="Emails sent today" icon={<Send className="size-4" />} accent="#5AB8FF"
        value={<>{count(n.sentToday)}<span className="text-3 text-[16px] font-bold"> / {count(DAILY_GOAL)}</span></>}
        sub={<><ProgressBar value={n.sentToday} max={DAILY_GOAL} height={6} glow={false} className="mb-1.5 mt-1" />{count(Math.max(0, DAILY_GOAL - n.sentToday))} to go today</>} />
      <LinkStat to="/samples/email" label="Reply rate" icon={<Reply className="size-4" />} accent="#2FB98C"
        value={<span style={{ color: replyOk(n.replyRate) ? GOOD : WARN }}>{pct(n.replyRate)}</span>} sub="Last 7 days" />
      <LinkStat to="/samples/sent" label="Samples on time" icon={<Timer className="size-4" />} accent="#30C46C"
        value={<span style={{ color: onTimeOk(n.onTime, n.sentSamples) ? undefined : WARN }}>{n.sentSamples ? `${Math.round(onTime * 100)}%` : '—'}</span>}
        sub={`${n.onTime} of ${n.sentSamples} this week`} />
      <LinkStat to="/samples" label="Samples open" icon={<Clapperboard className="size-4" />} accent="#FF9F0A"
        value={count(n.live)} sub={n.late ? <span className="font-semibold text-bad">{n.late} late right now</span> : 'None late'} />
      <LinkStat to="/samples/meetings" label="Meetings" icon={<CalendarCheck className="size-4" />} accent="#FF9F0A"
        value={count(n.meetings)} sub={`${n.toBook} to give out · ${n.meetingsToday} today`} />
      <LinkStat to="/samples/sent" label="Won from samples" icon={<Trophy className="size-4" />} accent="#30C46C"
        value={<>{count(n.won)}<span className="text-3 text-[16px] font-bold">{n.won === 1 ? ' deal' : ' deals'}</span></>} sub="This week" />
      <LinkStat to="/payments" label="Payments open" icon={<CreditCard className="size-4" />} accent="#F08A4B"
        value={<span style={{ color: n.openPayments ? WARN : undefined }}>{count(n.openPayments)}</span>} sub="Links sent, not paid" />
    </div>
  );
}

function Funnel({ n }: { n: Numbers }) {
  const [dept, setDept] = useState<'all' | Department>('all');
  const steps = n.byDept(dept);
  const top = Math.max(1, ...steps.map((f) => f[1]));
  return (
    <Panel>
      <PanelHeader title="Outreach, start to finish" sub="Free samples, last 7 days"
        right={<Segmented size="sm" value={dept} onChange={setDept}
          options={[{ value: 'all' as const, label: 'All' }, ...(['books', 'build', 'marketing'] as Department[]).map((d) => ({ value: d, label: DEPT[d].label }))]} />} />
      <div className="space-y-3">
        {steps.map(([k, v]) => (
          <div key={k}>
            <div className="flex items-baseline justify-between text-[13px]"><span className="text-2 font-semibold">{k}</span><span className="tabular font-extrabold">{count(v)}</span></div>
            <div className="fill mt-1 h-2 overflow-hidden rounded-full">
              <div className="h-full rounded-full transition-[width] duration-700 ease-[var(--ease-ios)]" style={{ width: funnelWidth(v, top), background: STEP_COLOR[k] ?? 'var(--viz-1)' }} />
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Inboxes({ n }: { n: Numbers }) {
  const navigate = useNavigate();
  const quiet = n.inboxes.filter(([, x]) => isQuiet(x.last)).length;
  return (
    <Panel>
      <PanelHeader title="Inboxes" sub={n.inboxes.length ? `${n.inboxes.length} sending${quiet ? ` · ${quiet} quiet for 6 h or more` : ''}` : 'Which inboxes are sending'}
        right={<Button size="sm" variant="glass" iconRight={<ArrowUpRight className="size-3.5" />} onClick={() => navigate('/samples/email')}>Email outreach</Button>} />
      {!n.inboxes.length ? <p className="text-3 py-6 text-center text-[13px]">No emails in the last 7 days.</p> : (
        <div className="space-y-1.5">
          {n.inboxes.map(([inbox, x]) => {
            const off = isQuiet(x.last);
            return (
              <div key={inbox} className="fill flex items-center gap-3 rounded-2xl px-3.5 py-2.5">
                <span className="size-2 shrink-0 rounded-full" style={{ background: off ? WARN : GOOD, boxShadow: `0 0 8px ${off ? WARN : GOOD}` }} />
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{inbox}</span>
                <span className={clsx('shrink-0 text-[12px]', off ? 'font-semibold text-warn' : 'text-3')}>Last sent {ago(new Date(x.last))}</span>
                <span className="tabular w-16 shrink-0 text-right text-[14px] font-extrabold">{count(x.sent)}<span className="text-3 text-[11px] font-semibold"> today</span></span>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
