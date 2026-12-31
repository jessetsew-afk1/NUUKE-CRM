/**
 * The maker's day in Midnight: a week strip, then the day as a timeline of meetings, posts,
 * client calls and deadlines from every project, with a red line for now. Ticking a deadline
 * marks the task done. The month view stays one tap away. useDayPlan() is the data and the tick,
 * shared with the classic calendar's Day view (src/pages/work/DayView.tsx).
 */
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { addDays, addWeeks, differenceInCalendarDays, format, isSameDay, parseISO, startOfWeek } from 'date-fns';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useAllSprints, useEvents, usePosts, useProjects, useTaskIndex, useProjectRefresh } from '@/data/projects';
import { useMeetingsWithLeads } from '@/data/sales';
import { setTaskStatus } from '@/data/work';
import { Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { CAL_LEGEND, calendarItems } from '@/projects/Calendar';
import { MonthCalendar } from '@/projects/MonthCalendar';
import { BigTitle, useOffscreenPause } from '@/m/ui';
import { MSeg, MSwitch } from '@/m/sheet';
import { taskLink } from '@/projects/kinds';

export type Kind = 'meet' | 'due' | 'post' | 'call' | 'launch';
const K: Record<Kind, { label: string; tile: string; icon: string; ink: string; path: string }> = {
  meet: { label: 'Meeting', tile: '#7c5cff', icon: '#fff', ink: '#b8a6ff', path: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4-6 8-6s7 2 8 6' },
  due: { label: 'Deadline', tile: '#ff453a', icon: '#fff', ink: '#ff8a82', path: 'M5 21V4M5 4h11l-2 4 2 4H5' },
  post: { label: 'Post', tile: '#34d3a0', icon: '#04140d', ink: '#34d3a0', path: 'M4 12l16-8-6 16-3-7-7-1z' },
  call: { label: 'Client call', tile: '#ff9f0a', icon: '#1a0f00', ink: '#ffbd5a', path: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z' },
  launch: { label: 'Milestone', tile: '#ffffff', icon: '#0b0b10', ink: '#c9c9d1', path: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.3l6.1-.7z' },
};
export interface PlanItem { key: string; kind: Kind; at: number | null; mins: number; title: string; sub: string; taskId?: number; status?: string; done?: boolean; to: string; projectId?: number }
type Item = PlanItem;

/**
 * The day plan's data: everything on a day from the live projects I'm on (deadlines, meetings and
 * milestones, posts, client calls I join as technical manager), soonest first, and the tick that
 * marks my deadline done (or puts it back). `only` keeps one project's things (client calls stay).
 */
export function useDayPlan({ mine, only }: { mine: boolean; only?: number | null }) {
  const { profile } = useAuth();
  const projects = useProjects();
  const tasks = useTaskIndex();
  const events = useEvents();
  const posts = usePosts();
  const calls = useMeetingsWithLeads('tm', !!profile?.is_technical_manager);
  const toast = useToast();
  const refresh = useProjectRefresh();
  const [ticked, setTicked] = useState<Set<number>>(new Set());

  const live = useMemo(() => new Map((projects.data ?? []).filter((p) => !p.archived_at).map((p) => [p.id, p])), [projects.data]);
  const name = (id: number) => live.get(id)?.client_name || live.get(id)?.name || '';
  const shows = (id: number) => live.has(id) && (!only || only === id);

  const itemsOn = useMemo(() => (d: Date) => {
    const iso = format(d, 'yyyy-MM-dd');
    const out: Item[] = [];
    for (const t of tasks.data ?? []) {
      if (!shows(t.project_id) || t.due_on !== iso || (mine && t.assignee_id !== profile?.id)) continue;
      out.push({ key: `t${t.id}`, kind: 'due', at: null, mins: 0, title: t.title, sub: `${name(t.project_id)}${t.assignee_id === profile?.id ? ' · yours' : ''}`,
        taskId: t.assignee_id === profile?.id && t.status !== 'review' ? t.id : undefined, status: t.status, done: t.status === 'done',
        to: taskLink(t.project_id, t.id, live.get(t.project_id)?.kinds), projectId: t.project_id });
    }
    for (const e of events.data ?? []) {
      if (!shows(e.project_id) || !isSameDay(parseISO(e.starts_at), d)) continue;
      const at = Date.parse(e.starts_at);
      out.push({ key: `e${e.id}`, kind: e.kind === 'meeting' ? 'meet' : e.kind === 'deadline' ? 'due' : 'launch', at: e.all_day ? null : at,
        mins: e.ends_at ? Math.max(0, (Date.parse(e.ends_at) - at) / 60_000) : 0, title: e.title, sub: [name(e.project_id), e.location].filter(Boolean).join(' · '), to: `/projects/${e.project_id}/calendar`, projectId: e.project_id });
    }
    for (const p of posts.data ?? []) {
      if (!shows(p.project_id) || !p.scheduled_at || !isSameDay(new Date(p.scheduled_at), d)) continue;
      out.push({ key: `p${p.id}`, kind: 'post', at: Date.parse(p.scheduled_at), mins: 0, title: p.title, sub: `${name(p.project_id)} · ${p.status === 'posted' ? 'posted' : p.platform}`,
        done: p.status === 'posted', to: `/projects/${p.project_id}/content`, projectId: p.project_id });
    }
    for (const m of calls.data ?? []) {
      if (m.status === 'cancelled' || !isSameDay(new Date(m.starts_at), d)) continue;
      out.push({ key: `c${m.id}`, kind: 'call', at: Date.parse(m.starts_at), mins: m.duration_minutes ?? 30, title: `Client: ${m.leads?.name || m.title}`, sub: 'You join as technical manager', to: `/meetings/tech?meeting=${m.id}` });
    }
    return out.sort((a, b) => (a.at ?? -1) - (b.at ?? -1));
  }, [tasks.data, events.data, posts.data, calls.data, live, mine, only, profile?.id]);

  const tick = async (x: Item) => {
    if (!x.taskId) return;
    const on = !ticked.has(x.taskId) && !x.done;
    setTicked((s) => { const n = new Set(s); if (on) n.add(x.taskId!); else n.delete(x.taskId!); return n; });
    // Unticking puts it back where it was (or To do, if it was already done when the page opened).
    const back = x.status && x.status !== 'done' ? x.status : 'todo';
    try { await setTaskStatus(x.taskId, on ? 'done' : back); if (on) toast({ title: `Done · ${x.title}`, tone: 'success', duration: 2200 }); refresh(); }
    catch (e) { toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); }
  };
  const isDone = (x: Item) => x.done || (x.taskId ? ticked.has(x.taskId) : false);

  return { itemsOn, tick, isDone, live, loading: tasks.isLoading || events.isLoading };
}

/** Where the red "now" line goes in a day's list: before the first timed thing still to come, on today only. */
export const nowIndex = (list: Item[], isToday: boolean) => (isToday ? list.findIndex((x) => x.at !== null && x.at > Date.now()) : -1);

export default function MidnightDayPlan() {
  const { profile } = useAuth();
  const projects = useProjects();
  const tasks = useTaskIndex();
  const events = useEvents();
  const posts = usePosts();
  const sprints = useAllSprints();
  const navigate = useNavigate();
  const [view, setView] = useState<'day' | 'month'>('day');
  const [day, setDay] = useState(() => new Date());
  const [mine, setMine] = useState(false);
  const { itemsOn, tick, isDone, live } = useDayPlan({ mine });
  const today = new Date();

  const week = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(day, { weekStartsOn: 1 }), i));
  const list = itemsOn(day);
  const deadlines = list.filter((x) => x.kind === 'due').length;
  const isToday = isSameDay(day, today);
  const nowAt = nowIndex(list, isToday);
  const rel = differenceInCalendarDays(day, today);
  const title = rel === 0 ? 'Today' : rel === 1 ? 'Tomorrow' : rel === -1 ? 'Yesterday' : format(day, 'EEEE');
  const weekend = [0, 6].includes(day.getDay());
  const nowDot = useOffscreenPause<HTMLSpanElement>();
  // The week strip pages a week at a time with a sideways swipe (phones), the arrow keys, or the chevrons
  // that show beside it on a computer, so on a phone the seven days get the full width.
  const strip = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const onDown = (e: PointerEvent) => { swipe.current = { x: e.clientX, y: e.clientY }; };
  const onUp = (e: PointerEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    setDay((d) => addWeeks(d, dx < 0 ? 1 : -1));
    // The release can still land as a tap on a day; that tap must not undo the swipe.
    swiped.current = true;
    window.setTimeout(() => { swiped.current = false; }, 400);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'PageUp' ? -7 : e.key === 'PageDown' ? 7 : 0;
    if (!step) return;
    e.preventDefault();
    setDay((d) => addDays(d, step));
    requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus());
  };

  // The month view: everything from every project, like the classic calendar.
  const names = useMemo(() => new Map((projects.data ?? []).map((p) => [p.id, p.name])), [projects.data]);
  const ok = (id: number) => live.has(id);
  const month = calendarItems({
    tasks: (tasks.data ?? []).filter((t) => ok(t.project_id) && (!mine || t.assignee_id === profile?.id)),
    events: (events.data ?? []).filter((e) => ok(e.project_id)),
    posts: (posts.data ?? []).filter((p) => ok(p.project_id)),
    sprints: (sprints.data ?? []).filter((s) => ok(s.project_id)),
    onTask: (t) => navigate(taskLink(t.project_id, t.id, live.get(t.project_id)?.kinds)),
    onEvent: (e) => navigate(`/projects/${e.project_id}/calendar`),
    onPost: (p) => navigate(`/projects/${p.project_id}/content`),
    onSprint: (s) => navigate(`/projects/${s.project_id}/sprints`),
    projectName: (id) => names.get(id),
  });

  return (
    <div className="mx-auto max-w-[640px] pb-6">
      <BigTitle hero sub={view === 'day' ? `${format(day, 'd MMM')} · ${list.length} thing${list.length === 1 ? '' : 's'}${deadlines ? ` · ${deadlines} due` : ''}` : 'Every project you are on'}
        subRight={<MSeg id="plan-view" label="View" small className="w-[132px]" value={view} onChange={setView} options={[{ v: 'day', label: 'Day' }, { v: 'month', label: 'Month' }]} />}>
        {view === 'day' ? title : 'Calendar'}
      </BigTitle>

      {view === 'month' ? (
        <>
          <MSwitch className="mb-3" on={mine} onChange={setMine} label="Only my task deadlines" />
          <div className="glass rounded-[26px] p-3 sm:p-5"><MonthCalendar items={month} legend={CAL_LEGEND} /></div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Last week" onClick={() => setDay((d) => addWeeks(d, -1))} className="m-press hidden h-[70px] w-7 shrink-0 place-items-center text-[#6e6e76] pointer-fine:grid"><ChevronLeft className="size-5" /></button>
            <div ref={strip} role="group" aria-label={`Week of ${format(week[0], 'd MMMM')}. Swipe or use the arrow keys for other days.`} onKeyDown={onKey}
              onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { swipe.current = null; }}
              onClickCapture={(e) => { if (swiped.current) { e.preventDefault(); e.stopPropagation(); } }}
              className="grid flex-1 touch-pan-y grid-cols-7 gap-1">
              {week.map((d) => {
                const on = isSameDay(d, day);
                const xs = itemsOn(d);
                const due = xs.some((x) => x.kind === 'due');
                return (
                  <button key={d.toISOString()} type="button" aria-pressed={on} aria-label={format(d, 'EEEE d MMMM')} onClick={() => setDay(d)}
                    className={clsx('m-press flex h-[70px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[22px]',
                      on ? 'bg-white text-[#0b0b10]' : isSameDay(d, today) ? 'bg-[#1f1a3a]' : 'bg-[var(--glass)]', !on && [0, 6].includes(d.getDay()) && 'text-[#6e6e76]')}>
                    <span className="text-[11px] font-bold opacity-60">{format(d, 'EEEEE')}</span>
                    <span className="font-display text-[19px] font-extrabold">{format(d, 'd')}</span>
                    <span className="size-[5px] rounded-full" style={{ background: due ? '#ff453a' : xs.length ? '#7c5cff' : 'transparent' }} />
                  </button>
                );
              })}
            </div>
            <button type="button" aria-label="Next week" onClick={() => setDay((d) => addWeeks(d, 1))} className="m-press hidden h-[70px] w-7 shrink-0 place-items-center text-[#6e6e76] pointer-fine:grid"><ChevronRight className="size-5" /></button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <MSwitch className="flex-1" on={mine} onChange={setMine} label="Only my deadlines" />
            {!isToday && <button type="button" onClick={() => setDay(new Date())} className="m-press h-[58px] shrink-0 rounded-[22px] bg-[var(--glass)] px-4 text-[14px] font-bold">Today</button>}
          </div>

          <div className="mt-[18px]">
            {tasks.isLoading || events.isLoading ? <Skeleton className="h-64 rounded-[24px]" /> : list.length ? list.map((x, i) => {
              const k = K[x.kind];
              const done = isDone(x);
              return (
                <div key={x.key} className="m-rise" style={{ animationDelay: `${Math.min(i, 10) * 0.04}s` }}>
                  {i === nowAt && (
                    <div aria-hidden className="mb-2.5 mt-0.5 flex items-center gap-2">
                      <span className="w-[52px] text-right text-[12px] font-extrabold text-bad">{format(new Date(), 'h:mm')}</span>
                      <span ref={nowDot} className="m-now ml-3 size-2.5 rounded-full bg-bad" /><span className="h-0.5 flex-1 rounded-full bg-bad" />
                    </div>
                  )}
                  <div className="flex items-start gap-3">
                    <span className="w-[52px] shrink-0 pt-1 text-right text-[12px] font-bold text-[#9a9aa3]">{x.at ? format(new Date(x.at), 'h:mm') : 'All day'}</span>
                    <span className="flex shrink-0 flex-col items-center">
                      <span className="flex w-11 justify-center rounded-full pt-3 transition-colors" style={{ height: Math.max(48, Math.round((x.mins / 60) * 52)), background: done ? '#1c1c21' : k.tile }}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={done ? '#6e6e76' : k.icon} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={k.path} /></svg>
                      </span>
                      {i < list.length - 1 && <span aria-hidden className="h-4 w-0.5" style={{ backgroundImage: 'linear-gradient(#3a3a42 50%, transparent 50%)', backgroundSize: '2px 6px' }} />}
                    </span>
                    <button type="button" onClick={() => navigate(x.to)} className={clsx('min-w-0 flex-1 pt-[3px] text-left transition-opacity', done && 'opacity-45')}>
                      <span className="block text-[12px] font-bold" style={{ color: k.ink }}>{k.label}</span>
                      <span className={clsx('block text-[16px] font-extrabold leading-tight', done && 'line-through')}>{x.title}</span>
                      <span className="block truncate text-[13px] text-[#9a9aa3]">{x.sub}</span>
                    </button>
                    {x.taskId && (
                      <button type="button" role="checkbox" aria-checked={done} aria-label={`${done ? 'Mark not done' : 'Mark done'}: ${x.title}`} onClick={() => void tick(x)}
                        className={clsx("m-press relative mt-1.5 grid size-[30px] shrink-0 place-items-center rounded-full border-2 after:absolute after:-inset-2 after:content-['']", done ? 'border-mint bg-mint' : 'border-[#3a3a42]')}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ opacity: done ? 1 : 0 }}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      </button>
                    )}
                  </div>
                </div>
              );
            }) : (
              <div className="m-rise rounded-[28px] bg-[var(--glass)] px-5 py-10 text-center">
                <div className="m-pop mx-auto mb-3.5 size-[72px] rounded-full shadow-[0_16px_40px_rgba(124,92,255,0.35)]" style={{ background: 'radial-gradient(circle at 35% 30%, #b8a6ff, #7c5cff 60%, #3d24b3)' }} />
                <div className="m-display text-[24px] tracking-[-0.03em]">Nothing planned</div>
                <div className="text-2 mt-1.5 text-[14px]">{weekend ? 'Enjoy the weekend.' : mine ? 'Turn the switch off to see the whole team\u2019s deadlines.' : 'A clear day.'}</div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
