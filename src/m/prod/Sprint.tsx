/**
 * A project's sprint in Midnight: the burndown on a white card, what's still to do, and a hold
 * to finish it that moves the leftovers on, then a big "closed" moment and the next sprint.
 */
import { useMemo, useState } from 'react';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import clsx from 'clsx';
import { Pencil, Play, Plus } from 'lucide-react';
import { progressOf, statusMeta, teamOf, useProjectRefresh, useSprints, useTasks, type ProjectWithTeam } from '@/data/projects';
import { rpc } from '@/lib/supabase';
import type { Sprint, Task } from '@/lib/types';
import { addDaysISO, firstName, localISO } from '@/lib/format';
import { Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { SprintSheet } from '@/projects/Sprints';
import { HoldButton, Initial, SectionTitle } from '@/m/ui';
import { Layer } from '@/m/sheet';

const range = (s: Sprint) => `${format(parseISO(s.starts_on), 'd MMM')} → ${format(parseISO(s.ends_on), 'd MMM')}`;
const doneOn = (t: Task) => (t.completed_at ? localISO(new Date(t.completed_at)) : null);

export function MidnightSprint({ project, canEdit }: { project: ProjectWithTeam; canEdit: boolean }) {
  const sprints = useSprints(project.id);
  const tasks = useTasks(project.id);
  const refresh = useProjectRefresh();
  const toast = useToast();
  const [editing, setEditing] = useState<Sprint | 'new' | null>(null);
  const [closed, setClosed] = useState<{ name: string; shipped: number; onTime: number | null; carry: number; next: Sprint | null; fastest: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const names = useMemo(() => new Map(teamOf(project).map((m) => [m.profile_id, m.profile!.full_name])), [project]);

  const list = sprints.data ?? [];
  const active = list.find((s) => s.status === 'active');
  const planned = list.filter((s) => s.status === 'planned');
  const finished = list.filter((s) => s.status === 'done').reverse();
  const inSprint = (id: number) => (tasks.data ?? []).filter((t) => t.sprint_id === id);
  const next = planned[0] ?? null;

  const start = async (s: Sprint) => {
    try { await rpc('start_sprint', { p_sprint: s.id }); toast({ title: `${s.name} is underway`, tone: 'success' }); refresh(project.id); setClosed(null); }
    catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  const finish = async (s: Sprint, ts: Task[], onTime: number | null) => {
    setBusy(true);
    try {
      await rpc('complete_sprint', { p_sprint: s.id, p_move_to: next?.id ?? undefined });
      const done = ts.filter((t) => t.status === 'done');
      const per = new Map<string, number>();
      for (const t of done) if (t.assignee_id) per.set(t.assignee_id, (per.get(t.assignee_id) ?? 0) + 1);
      const top = [...per.entries()].sort((a, b) => b[1] - a[1])[0];
      setClosed({ name: s.name, shipped: done.length, onTime, carry: ts.length - done.length, next,
        fastest: top ? `${firstName(names.get(top[0]))} · ${top[1]} task${top[1] === 1 ? '' : 's'}` : null });
      refresh(project.id);
    } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };

  if (sprints.isLoading || tasks.isLoading) return <Skeleton className="h-[420px] rounded-[28px]" />;

  return (
    <div className="pb-4">
      {active ? <Active sprint={active} tasks={inSprint(active.id)} names={names} canEdit={canEdit} busy={busy} next={next}
        onEdit={() => setEditing(active)} onFinish={finish} /> : (
        <div className="m-rise glass rounded-[28px] px-5 py-8 text-center">
          <div className="m-display text-[24px] tracking-[-0.03em]">No sprint running</div>
          <div className="text-2 mt-1.5 text-[14px]">{planned.length ? 'Start the next one when the team is ready.' : 'Plan a short stretch of work with one clear goal.'}</div>
        </div>
      )}

      {planned.length > 0 && <SectionTitle right={`${planned.length} planned`}>Coming up</SectionTitle>}
      <div className="grid gap-1.5">
        {planned.map((s) => (
          <Row key={s.id} s={s} tasks={inSprint(s.id)}>
            {canEdit && <button type="button" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)} className="m-press relative grid size-9 place-items-center rounded-full bg-[var(--fill)] after:absolute after:-inset-1 after:content-['']"><Pencil className="size-4" /></button>}
            {canEdit && !active && <button type="button" onClick={() => void start(s)} className="m-press relative flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-extrabold text-[#0b0b10] after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']"><Play className="size-3.5" />Start</button>}
          </Row>
        ))}
      </div>
      {finished.length > 0 && (
        <>
          <SectionTitle>Finished</SectionTitle>
          <div className="grid gap-1.5">{finished.map((s) => <Row key={s.id} s={s} tasks={inSprint(s.id)} />)}</div>
        </>
      )}
      {canEdit && (
        <button type="button" onClick={() => setEditing('new')} className="m-press mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-dashed border-[#2a2a30] text-[15px] font-bold text-[#9a9aa3]">
          <Plus className="size-4" />Plan a sprint
        </button>
      )}

      <SprintSheet sprint={editing} project={project} sprints={list} onClose={() => setEditing(null)} />
      <Layer open={!!closed} onClose={() => setClosed(null)} label="Sprint closed" className="!bg-[radial-gradient(120%_60%_at_50%_0%,#2a1f66_0%,#000_60%)]">
        {closed && (
          <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-6" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(90px, 9dvh))', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
            <p className="m-word text-[15px] font-extrabold text-[#b8a6ff]">{closed.name} · closed</p>
            {/* 64 px on a normal phone; shorter screens (iPhone SE) get a smaller headline so the button stays on screen. */}
            <h1 className="m-display mt-3 text-[clamp(40px,7.6dvh,64px)] leading-[0.95] tracking-[-0.05em]">
              <span className="m-word block" style={{ animationDelay: '.08s' }}>{closed.shipped} shipped.</span>
              {closed.onTime != null && <span className="m-word block text-mint" style={{ animationDelay: '.16s' }}>{closed.onTime}% on time.</span>}
              <span className="m-word block text-[#6e6e76]" style={{ animationDelay: '.24s' }}>{closed.carry ? `${closed.carry} carry on.` : 'Nothing left.'}</span>
            </h1>
            <div className="min-h-6 flex-1" />
            <div className="m-rise grid gap-2" style={{ animationDelay: '.4s' }}>
              {closed.fastest && <div className="flex justify-between rounded-[20px] bg-[#121215] px-4 py-3.5"><span className="text-[#9a9aa3]">Most done</span><span className="font-extrabold">{closed.fastest}</span></div>}
              {closed.carry > 0 && <div className="flex justify-between rounded-[20px] bg-[#121215] px-4 py-3.5"><span className="text-[#9a9aa3]">Unfinished moved to</span><span className="font-extrabold">{closed.next?.name ?? 'the backlog'}</span></div>}
            </div>
            {closed.next && canEdit
              ? <button type="button" onClick={() => void start(closed.next!)} className="m-press mt-4 h-[58px] rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Start {closed.next.name}</button>
              : <button type="button" onClick={() => setClosed(null)} className="m-press mt-4 h-[58px] rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Done</button>}
          </div>
        )}
      </Layer>
    </div>
  );
}

function Active({ sprint, tasks, names, canEdit, busy, next, onEdit, onFinish }: {
  sprint: Sprint; tasks: Task[]; names: Map<string, string>; canEdit: boolean; busy: boolean; next: Sprint | null;
  onEdit: () => void; onFinish: (s: Sprint, ts: Task[], onTime: number | null) => void;
}) {
  const today = localISO();
  const prog = progressOf(tasks);
  const daysLeft = Math.max(0, differenceInCalendarDays(parseISO(sprint.ends_on), parseISO(today)));
  const dated = tasks.filter((t) => t.status === 'done' && t.due_on && doneOn(t));
  const onTime = dated.length ? Math.round((dated.filter((t) => doneOn(t)! <= t.due_on!).length / dated.length) * 100) : null;
  const left = tasks.filter((t) => t.status !== 'done').sort((a, b) => ['in_progress', 'review', 'todo', 'backlog'].indexOf(a.status) - ['in_progress', 'review', 'todo', 'backlog'].indexOf(b.status));

  const chart = useMemo(() => {
    const days = Math.max(2, differenceInCalendarDays(parseISO(sprint.ends_on), parseISO(sprint.starts_on)) + 1);
    const total = Math.max(1, tasks.length);
    const x = (i: number) => 10 + (i * 306) / (days - 1);
    const y = (v: number) => 10 + (1 - v / total) * 130;
    const pts: [number, number][] = [];
    for (let i = 0; i < days; i++) {
      const d = addDaysISO(sprint.starts_on, i);
      if (d > today) break;
      const doneBy = tasks.filter((t) => { const o = doneOn(t); return o && o <= d; }).length;
      pts.push([Math.round(x(i)), Math.round(y(tasks.length - doneBy))]);
    }
    return { pts, last: pts.at(-1) };
  }, [sprint, tasks, today]);
  const line = chart.pts.map((p) => p.join(',')).join(' ');

  return (
    <div>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-display mx-1 text-[24px] leading-[1.05] tracking-[-0.03em]">{sprint.name}</h2>
          <p className="text-2 mx-1 mt-1 text-[14px] font-semibold">{range(sprint)} · {daysLeft ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left` : 'ends today'}</p>
        </div>
        {canEdit && <button type="button" aria-label="Edit sprint" onClick={onEdit} className="m-press grid size-11 shrink-0 place-items-center rounded-full bg-[var(--fill)]"><Pencil className="size-[18px]" /></button>}
      </div>
      {sprint.goal && <p className="text-2 mx-1 -mt-1 mb-3 text-[14px]">{sprint.goal}</p>}

      <div className="m-rise m-paper rounded-[28px] bg-white p-[18px]">
        <div className="flex items-baseline justify-between"><span className="font-extrabold">Tasks left</span><span className="text-[13px] font-semibold text-[#6e6e76]">— plan · ● you</span></div>
        <svg viewBox="0 0 326 150" width="100%" height="150" role="img" aria-label={`Burndown: ${tasks.length - prog.done} of ${tasks.length} tasks left`} className="mt-2 block overflow-visible">
          <line x1="10" y1="140" x2="316" y2="140" stroke="#ececf0" strokeWidth="2" />
          <line x1="10" y1="10" x2="316" y2="140" stroke="#c9c9d1" strokeWidth="2" strokeDasharray="5 6" />
          {chart.pts.length > 1 && <polygon className="m-fade-late" points={`${line} ${chart.last![0]},140 10,140`} fill="rgba(124,92,255,.12)" />}
          {chart.pts.length > 1 && <polyline className="m-draw" pathLength={100} points={line} fill="none" stroke="#7c5cff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />}
          {chart.last && <circle className="m-fade-late" cx={chart.last[0]} cy={chart.last[1]} r="7" fill="#7c5cff" stroke="#fff" strokeWidth="3" />}
          <text x="10" y="156" fontSize="10" fill="#9a9aa3">{format(parseISO(sprint.starts_on), 'd MMM')}</text>
          <text x="316" y="156" fontSize="10" fill="#9a9aa3" textAnchor="end">{format(parseISO(sprint.ends_on), 'd MMM')}</text>
        </svg>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <div className="rounded-[20px] bg-[#f4f4f7] p-3.5"><div className="m-display text-[30px] tracking-[-0.03em]">{prog.done}<span className="text-[18px] text-[#9a9aa3]">/{prog.total}</span></div><div className="text-[13px] font-semibold text-[#6e6e76]">done</div></div>
          {onTime != null
            ? <div className="rounded-[20px] bg-[#eafaf3] p-3.5"><div className="m-display text-[30px] tracking-[-0.03em] text-[#0b7a55]">{onTime}%</div><div className="text-[13px] font-semibold text-[#3d6b5a]">done on time</div></div>
            : <div className="rounded-[20px] bg-[#f4f4f7] p-3.5"><div className="m-display text-[30px] tracking-[-0.03em]">{daysLeft}</div><div className="text-[13px] font-semibold text-[#6e6e76]">days left</div></div>}
        </div>
      </div>

      <SectionTitle>{`Still to do · ${left.length}`}</SectionTitle>
      <div className="grid gap-1.5">
        {left.map((t, i) => {
          const who = t.assignee_id ? names.get(t.assignee_id) : undefined;
          return (
            <div key={t.id} className="m-rise flex items-center gap-3 rounded-[20px] bg-[var(--glass)] px-4 py-3.5" style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}>
              <span className="size-2 shrink-0 rounded-full" style={{ background: t.status === 'in_progress' ? '#7c5cff' : t.status === 'review' ? '#ff9f0a' : '#3a3a42' }} />
              <span className="min-w-0 flex-1"><span className="block truncate font-bold leading-tight">{t.title}</span><span className="text-2 mt-px block truncate text-[12px] leading-tight">{statusMeta(t.status).label}{t.due_on ? ` · due ${format(parseISO(t.due_on), 'd MMM')}` : ''}</span></span>
              {who ? <Initial name={who} size={30} /> : <span className="size-[30px] rounded-full border-2 border-dashed border-[#3a3a42]" title="Nobody yet" />}
            </div>
          );
        })}
        {!left.length && <p className="text-2 rounded-[20px] bg-[var(--glass)] px-4 py-5 text-center text-[14px]">Everything in this sprint is done.</p>}
      </div>
      {canEdit && (
        <HoldButton className="mt-[18px]" tone="white" ms={1100} busy={busy} onDone={() => onFinish(sprint, tasks, onTime)}
          hint={left.length ? `Unfinished tasks move to ${next ? next.name : 'the backlog'}.` : 'Every task is done.'}>Hold to finish {sprint.name}</HoldButton>
      )}
    </div>
  );
}

function Row({ s, tasks, children }: { s: Sprint; tasks: Task[]; children?: React.ReactNode }) {
  const prog = progressOf(tasks);
  return (
    <div className="flex items-center gap-3 rounded-[20px] bg-[var(--glass)] px-4 py-3">
      <span className="min-w-0 flex-1">
        <span className={clsx('block truncate font-extrabold', s.status === 'done' && 'text-2')}>{s.name}</span>
        <span className="text-3 block truncate text-[12px]">{range(s)} · {prog.done}/{prog.total} done</span>
      </span>
      {children}
    </div>
  );
}
