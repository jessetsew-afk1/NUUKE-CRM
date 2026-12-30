/**
 * The client's Progress in Midnight: a timeline of the project's phases, the board as four bars
 * and what the team is on, a week of what's posting and happening, and the people on it.
 * Clients see only what the team shares with them.
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { addDays, format, isSameDay, parseISO } from 'date-fns';
import clsx from 'clsx';
import {
  eventKindMeta, isKeyMoment, platformMeta, progressOf, statusMeta, teamOf, useEvents, useFiles, usePosts, useSprints, useTasks, type ProjectWithTeam,
} from '@/data/projects';
import { useProjectFileUrls } from '@/data/work';
import { dayShort, firstName, localISO } from '@/lib/format';
import { AgentAvatar } from '@/shell/AgentAvatar';
import { Skeleton } from '@/ui/kit';
import { BigTitle, Initial, SectionTitle } from '@/m/ui';
import { MSeg } from '@/m/sheet';

type View = 'timeline' | 'board' | 'calendar';
const GRADS = ['linear-gradient(160deg,#ffd54a,#ff7a45)', 'linear-gradient(160deg,#ffb36b,#ff5c8a)', 'linear-gradient(160deg,#34d3a0,#0c5a49)', 'linear-gradient(160deg,#9fd6ff,#3a5bd9)'];

export function ClientProgress({ project }: { project: ProjectWithTeam }) {
  const [params] = useSearchParams();
  const [view, setView] = useState<View>(() => (params.get('view') === 'calendar' ? 'calendar' : params.get('view') === 'board' ? 'board' : 'timeline'));
  const tasks = useTasks(project.id);
  const sprints = useSprints(project.id);
  const navigate = useNavigate();
  const team = teamOf(project).sort((a, b) => Number(b.is_lead) - Number(a.is_lead));

  return (
    <div className="mx-auto max-w-[760px] pb-6">
      <BigTitle sub={[project.name, project.starts_on ? `started ${dayShort(project.starts_on)}` : null].filter(Boolean).join(' · ')}>Progress</BigTitle>
      <MSeg id="client-progress" label="View" value={view} onChange={setView} options={[{ v: 'timeline', label: 'Timeline' }, { v: 'board', label: 'Board' }, { v: 'calendar', label: 'Calendar' }]} />
      <div className="mt-[18px]">
        {tasks.isLoading || sprints.isLoading ? <Skeleton className="h-72 rounded-[28px]" />
          : view === 'timeline' ? <Timeline project={project} />
            : view === 'board' ? <BoardView project={project} />
              : <Week project={project} />}
      </div>

      {team.length > 0 && (
        <>
          <SectionTitle>Your team</SectionTitle>
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            {team.map((m) => (
              <button key={m.profile_id} type="button" onClick={() => navigate(`/projects/${project.id}/messages`)}
                className="m-press w-[128px] flex-none rounded-[24px] bg-[var(--glass)] p-3.5 text-left">
                <AgentAvatar who={m.profile} size={48} />
                <span className="mt-2.5 block truncate font-extrabold">{firstName(m.profile!.full_name)}</span>
                <span className="text-2 mt-0.5 block truncate text-[12px]">{m.is_lead ? 'Project lead' : m.profile!.title || m.profile!.department || 'Team'}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- timeline */
function Timeline({ project }: { project: ProjectWithTeam }) {
  const sprints = useSprints(project.id);
  const tasks = useTasks(project.id);
  const list = sprints.data ?? [];
  const visible = (tasks.data ?? []).filter((t) => t.client_visible);
  const today = localISO();
  const steps = list.length ? list.map((s) => {
    const ts = visible.filter((t) => t.sprint_id === s.id);
    const p = progressOf(ts);
    const state = s.status === 'done' ? 'done' : s.status === 'active' ? 'now' : 'next';
    return {
      key: `s${s.id}`, title: s.name, state, when: state === 'done' ? dayShort(s.completed_at ?? s.ends_on) : state === 'now' ? 'Now' : `From ${dayShort(s.starts_on)}`,
      sub: s.goal || (p.total ? `${p.done} of ${p.total} steps done` : `${dayShort(s.starts_on)} – ${dayShort(s.ends_on)}`),
      detail: ts.slice(0, 6),
    };
  }) : visible.filter((t) => isKeyMoment(t)).sort((a, b) => (a.due_on ?? '9').localeCompare(b.due_on ?? '9')).map((t) => ({
    key: `t${t.id}`, title: t.title, state: t.status === 'done' ? 'done' : t.due_on && t.due_on <= today ? 'now' : 'next',
    when: t.due_on ? dayShort(t.due_on) : '', sub: statusMeta(t.status).label, detail: [],
  }));
  const firstOpen = steps.findIndex((s) => s.state !== 'done');
  const [open, setOpen] = useState<string | null>(steps.find((s) => s.state === 'now')?.key ?? null);
  if (!steps.length) return <p className="text-2 rounded-[24px] bg-[var(--glass)] px-5 py-8 text-center">The team is planning the work. The steps show up here as soon as they're set.</p>;
  return (
    <div>
      {steps.map((s, i) => {
        const done = s.state === 'done', now = s.state === 'now' || (i === firstOpen && !steps.some((x) => x.state === 'now'));
        const on = open === s.key;
        return (
          <div key={s.key} className="m-rise flex gap-3.5" style={{ animationDelay: `${i * 0.05}s` }}>
            <div className="flex w-7 flex-none flex-col items-center">
              <span className={clsx('grid size-7 flex-none place-items-center rounded-full', done ? 'bg-mint' : now ? 'm-beat bg-iris' : 'border-[2.5px] border-[#3a3a42]')}>
                {done && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
              </span>
              {i < steps.length - 1 && <span className="min-h-5 w-[3px] flex-1 rounded-full" style={{ background: done ? '#34d3a0' : '#26262b' }} />}
            </div>
            <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : s.key)} disabled={!s.detail.length}
              className="m-press mb-3.5 min-w-0 flex-1 pt-0.5 text-left">
              <span className="flex justify-between gap-2.5">
                <span className={clsx('text-[17px] font-extrabold', !done && !now && 'text-[#9a9aa3]')}>{s.title}</span>
                <span className={clsx('flex-none text-[13px] font-bold', now ? 'text-[#b8a6ff]' : 'text-[#6e6e76]')}>{s.when}</span>
              </span>
              <span className="text-2 mt-0.5 block text-[14px]">{s.sub}</span>
              {on && s.detail.length > 0 && (
                <motion.span initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="mt-2.5 block overflow-hidden rounded-[18px] bg-[var(--glass)] px-3.5 py-2.5">
                  {s.detail.map((t) => (
                    <span key={t.id} className="flex items-center gap-2 py-1 text-[14px]">
                      <span className="size-2 flex-none rounded-full" style={{ background: t.status === 'done' ? '#34d3a0' : t.status === 'in_progress' ? '#7c5cff' : t.status === 'review' ? '#ff9f0a' : '#3a3a42' }} />
                      <span className={clsx('min-w-0 flex-1 truncate', t.status === 'done' && 'text-2 line-through')}>{t.title}</span>
                    </span>
                  ))}
                </motion.span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------- board */
function BoardView({ project }: { project: ProjectWithTeam }) {
  const tasks = useTasks(project.id);
  const names = useMemo(() => new Map(project.members.map((m) => [m.profile_id, m.profile?.full_name ?? ''])), [project]);
  const visible = (tasks.data ?? []).filter((t) => t.client_visible);
  const cols = [['To do', ['backlog', 'todo'], '#d9d9df'], ['Doing', ['in_progress'], '#7c5cff'], ['Review', ['review'], '#ff9f0a'], ['Done', ['done'], '#34d3a0']] as const;
  const counts = cols.map(([t, ks, c]) => ({ t, c, n: visible.filter((x) => (ks as readonly string[]).includes(x.status)).length }));
  const top = Math.max(1, ...counts.map((c) => c.n));
  const on = visible.filter((t) => t.status !== 'done').sort((a, b) => ['in_progress', 'review', 'todo', 'backlog'].indexOf(a.status) - ['in_progress', 'review', 'todo', 'backlog'].indexOf(b.status)).slice(0, 12);
  return (
    <>
      <div className="m-rise m-paper rounded-[28px] bg-white p-[18px]">
        <div className="flex items-baseline justify-between"><span className="m-display text-[24px] tracking-[-0.03em]">{visible.length} tasks</span><span className="text-[13px] font-semibold text-[#6e6e76]">{counts[3].n} done</span></div>
        <div className="mt-[18px] flex h-[150px] items-end gap-2.5">
          {counts.map((c, i) => (
            <div key={c.t} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
              <span className="m-display text-[22px]">{c.n}</span>
              <motion.span className="w-full rounded-[14px]" style={{ background: c.c }} initial={{ height: 0 }} animate={{ height: Math.max(6, Math.round((c.n / top) * 100)) }}
                transition={{ type: 'spring', stiffness: 120, damping: 16, delay: 0.1 + i * 0.06 }} />
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-2.5">{counts.map((c) => <span key={c.t} className="flex-1 text-center text-[12px] font-bold text-[#6e6e76]">{c.t}</span>)}</div>
      </div>
      <SectionTitle>What the team is on</SectionTitle>
      <div className="grid gap-1.5">
        {on.map((t, i) => {
          const who = t.assignee_id ? names.get(t.assignee_id) : '';
          return (
            <div key={t.id} className="m-rise flex items-center gap-3 rounded-[20px] bg-[var(--glass)] px-4 py-3.5" style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}>
              <span className="size-2 flex-none rounded-full" style={{ background: t.status === 'in_progress' ? '#7c5cff' : t.status === 'review' ? '#ff9f0a' : '#d9d9df' }} />
              <span className="min-w-0 flex-1"><span className="block truncate font-bold leading-tight">{t.title}</span>
                <span className="text-2 mt-px block truncate text-[12px] leading-tight">{t.status === 'review' ? 'Waiting for your review' : statusMeta(t.status).label}{t.due_on ? ` · due ${dayShort(t.due_on)}` : ''}</span></span>
              {who ? <Initial name={who} size={30} /> : null}
            </div>
          );
        })}
        {!on.length && <p className="text-2 rounded-[20px] bg-[var(--glass)] px-4 py-5 text-center text-[14px]">Nothing open right now.</p>}
      </div>
      <p className="text-3 mx-1 mt-3 text-[13px]">You see the tasks the team shares with you. Internal ones stay private.</p>
    </>
  );
}

/* --------------------------------------------------------------- calendar */
function Week({ project }: { project: ProjectWithTeam }) {
  const posts = usePosts(project.id);
  const events = useEvents(project.id);
  const files = useFiles(project.id);
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(new Date(), i)), []);
  const [pick, setPick] = useState(0);
  const fileOf = new Map((files.data ?? []).map((f) => [f.id, f]));
  const items = (d: Date) => [
    ...(posts.data ?? []).filter((p) => p.client_visible && p.scheduled_at && isSameDay(new Date(p.scheduled_at), d))
      .map((p) => ({ key: `p${p.id}`, at: p.scheduled_at!, title: p.title, status: p.status === 'posted' ? 'Posted' : p.status === 'scheduled' ? 'Scheduled' : 'Planned',
        ink: p.status === 'scheduled' ? '#4fb4ff' : p.status === 'posted' ? '#34d3a0' : '#ffb547', sub: platformMeta(p.platform).label, file: p.file_id ? fileOf.get(p.file_id) : undefined, n: p.id })),
    ...(events.data ?? []).filter((e) => e.client_visible && isSameDay(parseISO(e.starts_at), d))
      .map((e) => ({ key: `e${e.id}`, at: e.starts_at, title: e.title, status: eventKindMeta(e.kind).label, ink: eventKindMeta(e.kind).color, sub: e.location ?? '', file: undefined, n: e.id })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const list = items(days[pick]);
  const urls = useProjectFileUrls(list.map((x) => x.file?.storage_path));
  return (
    <>
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        {days.map((d, i) => {
          const on = i === pick;
          const has = items(d).length > 0;
          return (
            <button key={d.toISOString()} type="button" aria-pressed={on} aria-label={format(d, 'EEEE d MMMM')} onClick={() => setPick(i)}
              className={clsx('m-press flex h-[76px] w-[50px] flex-none flex-col items-center justify-center gap-[3px] rounded-full', on ? 'bg-white text-[#0b0b10]' : 'bg-[var(--glass)]')}>
              <span className="text-[11px] font-bold opacity-60">{format(d, 'EEEEE')}</span>
              <span className="font-display text-[19px] font-extrabold">{format(d, 'd')}</span>
              <span className="size-[5px] rounded-full" style={{ background: has ? '#7c5cff' : 'transparent' }} />
            </button>
          );
        })}
      </div>
      <div className="mt-3.5 grid gap-2">
        {list.map((x, i) => {
          const u = x.file?.storage_path ? urls.data?.get(x.file.storage_path) : undefined;
          return (
            <div key={x.key} className="m-rise flex gap-3 rounded-[24px] bg-[var(--glass)] p-2.5" style={{ animationDelay: `${i * 0.05}s` }}>
              <span className="h-[112px] w-[72px] flex-none overflow-hidden rounded-[16px]" style={{ background: GRADS[x.n % 4] }}>
                {u && (x.file?.mime_type?.startsWith('image/') ? <img src={u} alt="" className="size-full object-cover" /> : <video src={`${u}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />)}
              </span>
              <span className="min-w-0 flex-1 pr-1 pt-1.5">
                <span className="block text-[12px] font-extrabold" style={{ color: x.ink }}>{x.status}</span>
                <span className="mt-1 block text-[16px] font-extrabold leading-snug">{x.title}</span>
                <span className="text-2 mt-1 block text-[13px]">{[format(new Date(x.at), 'EEE d MMM · h:mm a'), x.sub].filter(Boolean).join(' · ')}</span>
              </span>
            </div>
          );
        })}
        {!list.length && <p className="text-2 m-rise rounded-[24px] bg-[var(--glass)] px-5 py-8 text-center">Nothing posts or happens this day.</p>}
      </div>
    </>
  );
}
