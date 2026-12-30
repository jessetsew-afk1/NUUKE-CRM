/**
 * The project board in Midnight: columns that snap sideways under the thumb, white task cards,
 * and a tap that opens the big-type "Move" screen instead of a fiddly drag. The task's full
 * details are one more tap away.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { EyeOff, Plus } from 'lucide-react';
import {
  TASK_STATUSES, isKeyMoment, priorityMeta, teamOf, useProjectRefresh, useSprints, useTasks, type ProjectWithTeam,
} from '@/data/projects';
import { supabase } from '@/lib/supabase';
import type { Task, TaskStatus } from '@/lib/types';
import { celebrate } from '@/lib/celebrate';
import { dayShort, localISO } from '@/lib/format';
import { Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { TaskSheet, type TaskDraft } from '@/projects/TaskSheet';
import { Chips, Initial } from '@/m/ui';
import { BigChoices, StatusIcon } from '@/m/sheet';

const PRI: Record<string, string> = { urgent: '#ff453a', high: '#ff9f0a', medium: '#7c5cff', low: '#8a8a93' };
type Scope = 'current' | 'all' | 'none';

export function MidnightBoard({ project, canEdit }: { project: ProjectWithTeam; canEdit: boolean }) {
  const tasks = useTasks(project.id);
  const sprints = useSprints(project.id);
  const [params, setParams] = useSearchParams();
  const active = sprints.data?.find((s) => s.status === 'active');
  const [scope, setScope] = useState<Scope | null>(null);
  const sc: Scope = scope ?? (active ? 'current' : 'all');
  const [moving, setMoving] = useState<Task | null>(null);
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const qc = useQueryClient();
  const refresh = useProjectRefresh();
  const toast = useToast();
  const names = useMemo(() => new Map(teamOf(project).map((m) => [m.profile_id, m.profile!.full_name])), [project]);

  const sprintParam = Number(params.get('sprint')) || null;
  const visible = (tasks.data ?? []).filter((t) => (sprintParam ? t.sprint_id === sprintParam
    : sc === 'current' ? t.sprint_id === (active?.id ?? -1) : sc === 'none' ? t.sprint_id === null : true));
  const by = useMemo(() => {
    const m = new Map<string, Task[]>(TASK_STATUSES.map((s) => [s.key, []]));
    for (const t of visible) m.get(t.status)?.push(t);
    for (const l of m.values()) l.sort((a, b) => a.position - b.position);
    return m;
  }, [visible]);
  const cols = TASK_STATUSES.filter((s) => s.key !== 'backlog' || by.get('backlog')!.length);
  const openId = Number(params.get('task')) || null;
  const openTask = openId ? tasks.data?.find((t) => t.id === openId) ?? null : null;
  const openSheet = (t: Task) => { params.set('task', String(t.id)); setParams(params); };
  const closeSheet = () => { setDraft(null); if (params.has('task')) { params.delete('task'); setParams(params, { replace: true }); } };

  const move = async (t: Task, status: TaskStatus) => {
    setMoving(null);
    if (status === t.status) return;
    const key = ['p', project.id, 'tasks'];
    const prev = qc.getQueryData<Task[]>(key);
    const position = ((by.get(status) ?? []).at(-1)?.position ?? 0) + 1;
    qc.setQueryData<Task[]>(key, (xs) => xs?.map((x) => (x.id === t.id ? { ...x, status, position } : x)));
    const { error } = await supabase.from('tasks').update({ status, position }).eq('id', t.id);
    if (error) { qc.setQueryData(key, prev); toast({ title: error.message, tone: 'danger' }); return; }
    if (status === 'done') celebrate('small');
    toast({
      title: `Moved to ${TASK_STATUSES.find((s) => s.key === status)?.label}`, tone: 'success', duration: 3200,
      action: { label: 'Undo', onClick: () => { void supabase.from('tasks').update({ status: t.status, position: t.position }).eq('id', t.id).then(() => refresh(project.id)); } },
    });
    refresh(project.id);
  };
  const quickAdd = async (status: TaskStatus, title: string) => {
    const { error } = await supabase.from('tasks').insert({
      project_id: project.id, title, status, sprint_id: sprintParam ?? (sc === 'current' ? active?.id ?? null : null),
    });
    if (error) { toast({ title: error.message, tone: 'danger' }); return false; }
    refresh(project.id);
    return true;
  };

  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 [&>div]:mr-0">
          <Chips<Scope> label="Which tasks" value={sprintParam ? 'all' : sc} onChange={(v) => { setScope(v); if (sprintParam) { params.delete('sprint'); setParams(params, { replace: true }); } }}
            options={[...(active ? [{ v: 'current' as Scope, label: active.name }] : []), { v: 'all', label: 'All tasks' }, { v: 'none', label: 'No sprint' }]} />
        </div>
        {canEdit && (
          <button type="button" onClick={() => setDraft({ new: true })} aria-label="New task"
            className="m-press relative grid size-[38px] shrink-0 place-items-center rounded-full bg-white text-[#0b0b10] after:absolute after:-inset-[3px] after:content-['']"><Plus className="size-5" strokeWidth={2.6} /></button>
        )}
      </div>

      {tasks.isLoading ? (
        <div className="mt-3 flex gap-2.5 overflow-hidden">{[0, 1].map((i) => <Skeleton key={i} className="h-[420px] w-[290px] shrink-0 rounded-[28px]" />)}</div>
      ) : (
        <div className="m-snap no-scrollbar -mx-4 mt-3 flex gap-2.5 overflow-x-auto px-4 pb-6 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0" style={{ scrollPaddingInline: 16 }}>
          {cols.map((s) => (
            <Column key={s.key} status={s.key} label={s.label} tasks={by.get(s.key) ?? []} canEdit={canEdit} names={names}
              onOpen={(t) => (canEdit ? setMoving(t) : openSheet(t))} onAdd={quickAdd} />
          ))}
        </div>
      )}

      <BigChoices<TaskStatus> open={!!moving} onClose={() => setMoving(null)} kicker="Move" title={moving?.title} value={moving?.status as TaskStatus}
        options={TASK_STATUSES.map((s) => ({ v: s.key, label: s.label, icon: <StatusIcon status={s.key} size={30} /> }))}
        onPick={(v) => moving && void move(moving, v)}
        foot="Uploading a file for review moves a task to In review. The client's approval moves it to Done."
        extra={moving && (
          <button type="button" onClick={() => { const t = moving; setMoving(null); openSheet(t); }}
            className="m-press mx-auto mt-3 h-11 rounded-full bg-white px-5 text-[15px] font-bold text-[#0b0b10]">Open the task</button>
        )} />
      <TaskSheet task={draft ?? openTask} project={project} sprints={sprints.data ?? []} canEdit={canEdit} onClose={closeSheet} />
    </div>
  );
}

function Column({ status, label, tasks, canEdit, names, onOpen, onAdd }: {
  status: TaskStatus; label: string; tasks: Task[]; canEdit: boolean; names: Map<string, string>;
  onOpen: (t: Task) => void; onAdd: (s: TaskStatus, title: string) => Promise<boolean>;
}) {
  const [limit, setLimit] = useState(25);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const submit = async () => {
    const v = title.trim();
    if (!v) { setAdding(false); return; }
    if (await onAdd(status, v)) setTitle('');
  };
  return (
    <section className="flex w-[min(290px,80vw)] flex-none flex-col gap-2 rounded-[28px] bg-[var(--glass-weak)] p-3" aria-label={label}>
      <h2 className="mx-1.5 my-1 flex items-center gap-2.5 font-sans text-[16px] font-extrabold tracking-normal">
        <StatusIcon status={status} />{label}<span className="text-[#8a8a93]">{tasks.length}</span>
      </h2>
      {tasks.slice(0, limit).map((t, i) => <Card key={t.id} t={t} i={i} who={t.assignee_id ? names.get(t.assignee_id) : undefined} onOpen={() => onOpen(t)} />)}
      {tasks.length > limit && <button type="button" onClick={() => setLimit((l) => l + 25)} className="text-2 py-2 text-[13px] font-bold">Show {tasks.length - limit} more</button>}
      {!tasks.length && !adding && <p className="text-3 grid h-16 place-items-center text-[13px]">Nothing here</p>}
      {canEdit && (adding ? (
        <div className="m-paper rounded-[20px] bg-white p-2">
          <textarea autoFocus rows={2} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?"
            onBlur={() => { if (!title.trim()) setAdding(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } if (e.key === 'Escape') { setTitle(''); setAdding(false); } }}
            className="w-full resize-none bg-transparent p-1.5 text-[16px] font-semibold outline-none placeholder:text-[#9a9aa3]" />
          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => { setTitle(''); setAdding(false); }} className="h-9 rounded-full px-3 text-[13px] font-bold text-[#6e6e76]">Cancel</button>
            <button type="button" onClick={() => void submit()} className="m-press h-9 rounded-full bg-[#0b0b10] px-4 text-[13px] font-bold text-white">Add</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)}
          className="m-press h-11 rounded-[16px] border-[1.5px] border-dashed border-[#2a2a30] text-[14px] font-bold text-[#8a8a93]">+ Add to {label}</button>
      ))}
    </section>
  );
}

function Card({ t, i, who, onOpen }: { t: Task; i: number; who?: string; onOpen: () => void }) {
  const pr = priorityMeta(t.priority);
  const overdue = t.due_on && t.due_on < localISO() && t.status !== 'done';
  return (
    <button type="button" onClick={onOpen}
      className={clsx('m-rise m-press flex flex-col gap-2.5 rounded-[20px] bg-white p-3.5 text-left text-[#0b0b10]', t.status === 'done' && 'opacity-70')}
      style={{ animationDelay: `${Math.min(i, 8) * 0.03}s` }}>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ background: PRI[t.priority] ?? '#8a8a93' }} />
        <span className="text-[12px] font-extrabold text-[#6e6e76]">{pr.label}</span>
        <span className="flex-1" />
        {isKeyMoment(t) && <span className="text-[11px] font-extrabold text-iris">Gate</span>}
        {!t.client_visible && <span className="flex items-center gap-1 text-[11px] font-extrabold text-[#6e6e76]"><EyeOff className="size-3" />Internal</span>}
      </span>
      <span className={clsx('text-[16px] font-extrabold leading-tight', t.status === 'done' && 'line-through decoration-2')}>{t.title}</span>
      <span className="flex items-center gap-1.5">
        {t.labels.filter((l) => !/^(gate|launch|milestone)$/i.test(l)).slice(0, 2).map((l) => (
          <span key={l} className="inline-flex h-[22px] items-center rounded-full bg-[#f2f2f5] px-2.5 text-[11px] font-extrabold capitalize">{l}</span>
        ))}
        <span className="flex-1" />
        {t.due_on && <span className={clsx('text-[12px] font-bold', overdue ? 'text-[#d92d20]' : 'text-[#6e6e76]')}>{dayShort(t.due_on)}</span>}
        {who ? <Initial name={who} size={26} /> : <span className="size-[26px] rounded-full border-2 border-dashed border-[#d9d9df]" title="Nobody yet" />}
      </span>
    </button>
  );
}
