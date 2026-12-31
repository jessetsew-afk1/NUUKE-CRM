/**
 * The classic calendar's Day view: the Midnight day plan in glass, laid out for a computer. The week
 * on the left (each day with what's on it), the day on the right as a timeline of meetings, posts,
 * client calls and deadlines with a red line for now. Ticking my deadline marks the task done.
 * The items and the tick come from useDayPlan, the same as the phone.
 */
import { Fragment, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { addDays, addWeeks, differenceInCalendarDays, format, isSameDay, isSameMonth, startOfWeek } from 'date-fns';
import clsx from 'clsx';
import { CalendarCheck, ChevronLeft, ChevronRight, Flag, Megaphone, SquareCheck, Users, Video } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { Button, Empty, IconButton, Panel, Skeleton } from '@/ui/kit';
import { time } from '@/lib/format';
import { nowIndex, useDayPlan, type Kind, type PlanItem } from '@/m/prod/DayPlan';
import { Tick } from './Tick';

/** The classic calendar's colours (as the Month legend) and icons, per kind of thing. */
const KIND: Record<Kind, { label: string; plural: string; color: string; icon: ReactNode }> = {
  due: { label: 'Deadline', plural: 'due', color: '#FF9A6B', icon: <SquareCheck className="size-[18px]" /> },
  meet: { label: 'Meeting', plural: 'meetings', color: '#5AB8FF', icon: <Users className="size-[18px]" /> },
  launch: { label: 'Milestone', plural: 'milestones', color: '#7C5CFF', icon: <Flag className="size-[18px]" /> },
  post: { label: 'Post', plural: 'posts', color: '#E1306C', icon: <Megaphone className="size-[18px]" /> },
  call: { label: 'Client call', plural: 'client calls', color: '#0A84FF', icon: <Video className="size-[18px]" /> },
};
const ORDER: Kind[] = ['due', 'meet', 'launch', 'post', 'call'];

/** "3 due · 2 meetings · 1 post" (deadlines already met read "1 done"). */
function summary(xs: PlanItem[], isDone: (x: PlanItem) => boolean) {
  const n = (k: Kind) => xs.filter((x) => x.kind === k && (k !== 'due' || !isDone(x))).length;
  const met = xs.filter((x) => x.kind === 'due' && isDone(x)).length;
  const parts = ORDER.filter((k) => n(k)).map((k) => (k === 'due' ? `${n(k)} due` : `${n(k)} ${n(k) === 1 ? KIND[k].label.toLowerCase() : KIND[k].plural}`));
  if (met) parts.push(`${met} done`);
  return parts.length ? parts.slice(0, 3).join(' · ') : 'Nothing planned';
}

export function DayView({ day, setDay, mine, only }: { day: Date; setDay: (d: Date | ((d: Date) => Date)) => void; mine: boolean; only: number | null }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { itemsOn, tick, isDone, loading } = useDayPlan({ mine, only });
  const strip = useRef<HTMLDivElement>(null);
  const today = new Date();

  const week = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(day, { weekStartsOn: 1 }), i));
  const list = itemsOn(day);
  const isToday = isSameDay(day, today);
  const nowAt = nowIndex(list, isToday);
  const rel = differenceInCalendarDays(day, today);
  const title = rel === 0 ? 'Today' : rel === 1 ? 'Tomorrow' : rel === -1 ? 'Yesterday' : format(day, 'EEEE');
  const deadlines = list.filter((x) => x.kind === 'due').length;
  const weekend = [0, 6].includes(day.getDay());
  const range = isSameMonth(week[0], week[6]) ? `${format(week[0], 'd')} – ${format(week[6], 'd MMMM')}` : `${format(week[0], 'd MMM')} – ${format(week[6], 'd MMM')}`;
  const kinds = profile?.is_technical_manager ? ORDER : ORDER.filter((k) => k !== 'call');

  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'PageUp' ? -7 : e.key === 'PageDown' ? 7 : 0;
    if (!step) return;
    e.preventDefault();
    setDay((d) => addDays(d, step));
    requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus());
  };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[296px_minmax(0,1fr)]">
      {/* the week */}
      <Panel className="!p-4">
        <div className="mb-3 flex items-center gap-1">
          <h3 className="min-w-0 flex-1 truncate pl-1 text-[15px] font-bold">{range}</h3>
          <IconButton label="Last week" onClick={() => setDay((d) => addWeeks(d, -1))}><ChevronLeft className="size-5" /></IconButton>
          <IconButton label="Next week" onClick={() => setDay((d) => addWeeks(d, 1))}><ChevronRight className="size-5" /></IconButton>
        </div>
        <div ref={strip} role="group" aria-label={`Week of ${format(week[0], 'd MMMM')}. Use the arrow keys for other days.`} onKeyDown={onKey} className="space-y-1">
          {week.map((d) => {
            const on = isSameDay(d, day);
            const now = isSameDay(d, today);
            const xs = itemsOn(d);
            const due = xs.some((x) => x.kind === 'due' && !isDone(x));
            return (
              <button key={d.toISOString()} type="button" aria-pressed={on} aria-label={`${format(d, 'EEEE d MMMM')}: ${summary(xs, isDone)}`} onClick={() => setDay(d)}
                className={clsx('flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition-colors',
                  on ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'hover:bg-[var(--fill)]')}>
                <span className={clsx('tabular grid size-10 shrink-0 place-items-center rounded-xl text-[15px] font-extrabold',
                  on ? 'bg-[color-mix(in_srgb,var(--btn-text)_12%,transparent)]' : now ? 'bg-iris text-white' : 'fill')}>{format(d, 'd')}</span>
                <span className="min-w-0 flex-1">
                  <span className={clsx('block text-[14px] font-bold', !on && [0, 6].includes(d.getDay()) && 'text-2')}>{format(d, 'EEEE')}{now ? ' · Today' : ''}</span>
                  <span className={clsx('block truncate text-[12px]', on ? 'opacity-70' : 'text-3')}>{loading ? '…' : summary(xs, isDone)}</span>
                </span>
                {due && <span className="size-2 shrink-0 rounded-full bg-bad" aria-hidden />}
              </button>
            );
          })}
        </div>
        {!isToday && <Button block size="sm" variant="glass" className="mt-3" onClick={() => setDay(new Date())}>Back to today</Button>}
        <div className="hairline mt-4 flex flex-wrap gap-x-3 gap-y-1.5 border-t px-1 pt-3">
          {kinds.map((k) => (
            <span key={k} className="text-2 inline-flex items-center gap-1.5 text-[12px] font-semibold"><span className="size-2 rounded-full" style={{ background: KIND[k].color }} />{KIND[k].label}</span>
          ))}
        </div>
      </Panel>

      {/* the day */}
      <Panel className="!p-5">
        <div className="mb-4 flex items-end gap-3 px-1">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[20px] font-extrabold leading-tight">{title}</h3>
            <p className="text-2 mt-0.5 text-[13.5px]">
              {format(day, rel === 0 || Math.abs(rel) === 1 ? 'EEEE d MMMM' : 'd MMMM yyyy')} · {list.length} thing{list.length === 1 ? '' : 's'}{deadlines ? ` · ${deadlines} due` : ''}
            </p>
          </div>
        </div>

        {loading ? <Skeleton className="h-64 rounded-2xl" /> : list.length ? (
          <ol>
            {list.map((x, i) => {
              const k = KIND[x.kind];
              const done = isDone(x);
              const until = x.at && x.mins ? time(new Date(x.at + x.mins * 60_000)) : null;
              return (
                <Fragment key={x.key}>
                  {i === nowAt && (
                    <li aria-hidden className="flex items-center gap-2 px-2 py-1.5">
                      <span className="tabular w-[64px] shrink-0 text-right text-[12px] font-extrabold text-bad">{time(new Date())}</span>
                      <span className="ml-[23px] size-2.5 shrink-0 rounded-full bg-bad shadow-[0_0_0_4px_rgba(255,69,58,0.18)]" />
                      <span className="h-0.5 flex-1 rounded-full bg-bad" />
                    </li>
                  )}
                  <li className="flex items-stretch gap-4 rounded-2xl px-2 py-1.5 transition-colors hover:bg-[var(--fill)]">
                    <span className="text-2 tabular w-[64px] shrink-0 pt-2.5 text-right text-[12.5px] font-bold">{x.at ? time(new Date(x.at)) : 'All day'}</span>
                    <span className="flex w-10 shrink-0 flex-col items-center">
                      <span className={clsx('grid w-10 shrink-0 place-items-center rounded-xl transition-colors', done ? 'fill-2 text-3' : 'text-white')}
                        style={{ height: Math.min(160, Math.max(40, Math.round((x.mins / 60) * 56))), background: done ? undefined : k.color }}>{k.icon}</span>
                      {i < list.length - 1 && i + 1 !== nowAt && <span aria-hidden className="-mb-3 mt-1 min-h-2 w-0.5 flex-1 rounded-full bg-[var(--fill-2)]" />}
                    </span>
                    <button type="button" onClick={() => navigate(x.to)} className={clsx('min-w-0 flex-1 py-0.5 text-left transition-opacity', done && 'opacity-60')}>
                      <span className="block text-[12px] font-bold" style={{ color: k.color }}>{k.label}{until ? ` · until ${until}` : ''}</span>
                      <span className={clsx('block truncate text-[15px] font-bold leading-snug', done && 'line-through')}>{x.title}</span>
                      <span className="text-3 block truncate text-[12.5px]">{x.sub}</span>
                    </button>
                    {x.taskId && <Tick className="mr-1 mt-2.5" done={done} label={`${done ? 'Mark not done' : 'Mark done'}: ${x.title}`} onClick={() => void tick(x)} />}
                  </li>
                </Fragment>
              );
            })}
          </ol>
        ) : (
          <Empty art={<CalendarCheck className="size-10 text-iris" />} title="Nothing planned"
            body={weekend ? 'Enjoy the weekend.' : mine ? 'Turn off \u201cOnly my task deadlines\u201d to see the whole team\u2019s deadlines.' : 'A clear day.'} />
        )}
      </Panel>
    </div>
  );
}
