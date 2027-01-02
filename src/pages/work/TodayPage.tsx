/**
 * Today: everything given to me across every project, in the order to do it. One list, no tabs.
 * Tick a task off from its row (Undo on the toast), or tap it for the brief and one button
 * (Upload the clip / Mark done). Dropping a video onto a row uploads it and sends it to the client
 * for review in one go. What clients said lately sits beside the list.
 */
import { MAX_FILE_MB } from '@/lib/fileLimit';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
import clsx from 'clsx';
import { Check, ChevronRight, Clapperboard, ExternalLink, MessagesSquare, Upload } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useClipBadge } from '@/data/clips';
import { setTaskStatus, uploadDeliverable, useMyDay, useProjectFileUrls, useWorkRefresh, type WorkFile, type WorkTask } from '@/data/work';
import { localISO } from '@/lib/format';
import { Button, Empty, PageHeader, Panel, PanelHeader, Pill, Sheet, Skeleton, type Tone } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { PushReminderCard } from '@/app/PushReminder';
import { useLook } from '@/m/look';
import { canTick, changed, groupOf, useTickTask, type DayKey } from '@/m/prod/day';
import { FeedItem, FeedLayer, Loved, recentRows, useClientFeed, useFeedRows, type FeedRow } from '@/m/prod/Feed';
import MidnightToday from '@/m/prod/Today';
import { Tick } from './Tick';

type Key = DayKey;
const GROUPS: { key: Key; title: string; hint: string; tone: string }[] = [
  { key: 'changes', title: 'Changes asked', hint: 'The client left notes. Upload the new version.', tone: '#FF453A' },
  { key: 'late', title: 'Late', hint: 'Past the due date.', tone: '#FF453A' },
  { key: 'today', title: 'Today', hint: 'Due today.', tone: '#FF9F0A' },
  { key: 'tomorrow', title: 'Tomorrow', hint: 'Get ahead if you can.', tone: '#7C5CFF' },
  { key: 'week', title: 'This week', hint: 'Due in the next 7 days.', tone: '#8E8AA0' },
  { key: 'waiting', title: 'With the client', hint: 'Sent for review. Nothing to do until they answer.', tone: '#30C46C' },
  { key: 'later', title: 'Later', hint: 'Further out, or no date yet.', tone: '#8E8AA0' },
];

export default function TodayPage() {
  const { midnight } = useLook();
  return midnight ? <MidnightToday /> : <ClassicToday />;
}

function ClassicToday() {
  const { profile } = useAuth();
  const day = useMyDay(profile?.id);
  const prospects = useClipBadge(profile?.role === 'admin' || !!profile?.is_sales_lead);
  const feed = useClientFeed();
  const feedRows = useFeedRows(feed.data);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [showLater, setShowLater] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [loved, setLoved] = useState<FeedRow | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const today = localISO();
  const open = Number(params.get('task')) || null;
  const setOpen = (id: number | null) => setParams((p) => { if (id) p.set('task', String(id)); else p.delete('task'); return p; }, { replace: true });

  const groups = useMemo(() => {
    const out = new Map<Key, WorkTask[]>(GROUPS.map((g) => [g.key, []]));
    for (const t of day.data?.tasks ?? []) out.get(groupOf(t, day.data!.latest.get(t.id), today))!.push(t);
    return out;
  }, [day.data, today]);
  const todo = ['changes', 'late', 'today'].reduce((s, k) => s + groups.get(k as Key)!.length, 0);
  const task = day.data?.tasks.find((t) => t.id === open) ?? null;
  const recent = recentRows(feedRows);
  const openFeed = (r: FeedRow) => (r.f.review_status === 'approved' ? setLoved(r) : navigate(`/projects/${r.f.project_id}/files/${r.f.id}`));

  return (
    <div className="mx-auto max-w-3xl xl:max-w-[1152px]">
      <PageHeader eyebrow={format(new Date(), 'EEEE d MMMM')} title="Today"
        sub={day.isLoading ? 'Loading…' : todo ? `${todo} to do today · ${day.data?.doneThisWeek ?? 0} done this week` : `Nothing due today · ${day.data?.doneThisWeek ?? 0} done this week`} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0">
      <PushReminderCard className="mb-5" />
      {!!prospects.data && (
        <Link to="/outreach/clips" className="glass mb-5 flex items-center gap-3 rounded-[22px] p-4 transition hover:brightness-105">
          <span className="grid size-10 place-items-center rounded-2xl bg-[#FF453A]/15 text-[#FF453A]"><Clapperboard className="size-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-extrabold">{prospects.data} prospect{prospects.data === 1 ? '' : 's'} waiting on free clips</span>
            <span className="text-3 block text-[12.5px]">People who said yes to the cold email</span>
          </span>
          <ChevronRight className="text-3 size-5" />
        </Link>
      )}

      {day.isLoading ? <Skeleton className="h-[420px]" /> : !day.data?.tasks.length ? (
        <Empty art={<Check className="size-10 text-ok" />} title="Nothing on your plate" body="New tasks from any project show up here, soonest first." />
      ) : (
        <div className="space-y-6">
          {GROUPS.filter((g) => groups.get(g.key)!.length).map((g) => {
            const rows = groups.get(g.key)!;
            const cut = g.key === 'later' && !showLater ? rows.slice(0, 5) : rows;
            return (
              <section key={g.key}>
                <div className="mb-2 flex items-baseline gap-2 px-1">
                  <span className="size-2.5 shrink-0 translate-y-[-1px] rounded-full" style={{ background: g.tone }} />
                  <h2 className="text-[15px] font-extrabold">{g.title}</h2>
                  <span className="text-3 tabular text-[13px] font-bold">{rows.length}</span>
                  <span className="text-3 ml-1 hidden text-[12.5px] sm:inline">· {g.hint}</span>
                </div>
                <div className="glass divide-y divide-[var(--fill-2)] overflow-hidden rounded-[22px]">
                  {cut.map((t) => (
                    <Row key={t.id} t={t} f={day.data!.latest.get(t.id)} group={g.key} today={today} onOpen={() => setOpen(t.id)}
                      ticked={ticked.has(t.id)} onTicked={(on) => setTicked((s) => { const n = new Set(s); if (on) n.add(t.id); else n.delete(t.id); return n; })} />
                  ))}
                </div>
                {cut.length < rows.length && (
                  <button type="button" onClick={() => setShowLater(true)} className="text-iris mt-2 px-1 text-[13px] font-bold">Show {rows.length - cut.length} more</button>
                )}
              </section>
            );
          })}
        </div>
      )}
      </div>

      <Panel className="xl:sticky xl:top-4">
        <PanelHeader className="!mb-2" title="From clients" sub="Approvals and changes, last two days"
          right={feedRows.length > 0 && <Button size="sm" variant="ghost" onClick={() => setFeedOpen(true)}>See all</Button>} />
        {feed.isLoading ? <Skeleton className="h-40 rounded-2xl" /> : recent.length ? (
          <div className="-mx-2 space-y-0.5">
            {recent.slice(0, 4).map((r, i) => <FeedItem key={r.f.id} r={r} i={i} onOpen={() => openFeed(r)} />)}
          </div>
        ) : (
          <p className="text-3 py-6 text-center text-[13px]">{feedRows.length ? 'Nothing new from clients in the last two days.' : 'When a client approves something or asks for changes, it shows up here.'}</p>
        )}
      </Panel>
      </div>

      <WorkSheet task={task} file={task ? day.data?.latest.get(task.id) : undefined} onClose={() => setOpen(null)} />
      <FeedLayer open={feedOpen} onClose={() => setFeedOpen(false)} rows={feedRows} />
      <Loved r={loved} onClose={() => setLoved(null)} />
    </div>
  );
}

/* --------------------------------------------------------------------------------- a row */
function Row({ t, f, group, today, ticked, onTicked, onOpen }: {
  t: WorkTask; f?: WorkFile; group: Key; today: string; ticked: boolean; onTicked: (on: boolean) => void; onOpen: () => void;
}) {
  const toast = useToast();
  const refresh = useWorkRefresh();
  const { tick, untick } = useTickTask();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const canDrop = group !== 'waiting';
  // Clips are done when the client approves them, and work with the client waits on their answer.
  const tickable = canTick(t, f);
  const toggle = () => (ticked ? untick(t, t.status, onTicked) : void tick(t, onTicked));
  const drop = async (file: File) => {
    setBusy(true);
    try {
      await uploadDeliverable(t, file, changed(f) ? f : null);
      await refresh();
      toast({ title: 'Sent for review', body: `${t.title} · ${t.project?.client_name ?? t.project?.name ?? ''}`, tone: 'success' });
    } catch (e) { toast({ title: 'Not uploaded', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };
  const days = t.due_on ? differenceInCalendarDays(parseISO(t.due_on), parseISO(today)) : null;
  let pill: { tone: Tone; text: string } | null = null;
  if (ticked) pill = { tone: 'good', text: 'Done' };
  else if (group === 'changes') pill = { tone: 'bad', text: f?.review_status === 'rejected' ? 'Not usable' : 'Changes' };
  else if (group === 'waiting') pill = { tone: 'good', text: 'With client' };
  else if (days != null) pill = { tone: days < 0 ? 'bad' : days === 0 ? 'warn' : 'neutral', text: days < 0 ? `${-days}d late` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : format(parseISO(t.due_on!), 'EEE d MMM') };
  return (
    <div
      onDragOver={(e) => { if (canDrop && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const file = e.dataTransfer.files[0]; if (canDrop && file) void drop(file); }}
      className={clsx('flex w-full items-center gap-3 px-4 py-3 transition hover:bg-[var(--fill)]', over && 'bg-iris/15 ring-2 ring-inset ring-iris')}>
      {tickable ? (
        <Tick done={ticked} label={ticked ? `Mark ${t.title} not done` : `Mark ${t.title} done`} onClick={toggle} />
      ) : (
        // Rows that can't be ticked here keep the project's dot, and open the task like the rest of the row.
        <button type="button" tabIndex={-1} onClick={onOpen} aria-label={`Open ${t.title}`}
          title={group === 'waiting' ? 'With the client: done when they approve it' : 'Done when the client approves it'}
          className="grid size-6 shrink-0 place-items-center">
          <span className="size-3 rounded-full" style={{ background: t.project?.color ?? '#7C5CFF' }} />
        </button>
      )}
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="min-w-0 flex-1">
          <span className={clsx('block truncate text-[15px] font-bold transition-colors', ticked && 'text-3 line-through')}>{t.title}</span>
          <span className="text-3 block truncate text-[12.5px]">
            {busy ? 'Uploading…' : over ? 'Drop to upload and send for review' : [t.project?.client_name || t.project?.name, changed(f) && f?.review_note ? `“${f.review_note}”` : null].filter(Boolean).join(' · ')}
          </span>
        </span>
        {pill && <Pill tone={pill.tone}>{pill.text}</Pill>}
        <ChevronRight className="text-3 size-4 shrink-0" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------------- the task card */
function WorkSheet({ task, file, onClose }: { task: WorkTask | null; file?: WorkFile; onClose: () => void }) {
  const toast = useToast();
  const refresh = useWorkRefresh();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const urls = useProjectFileUrls([file?.storage_path]);
  if (!task) return <Sheet open={false} onClose={onClose}>{null}</Sheet>;
  const isClip = task.labels?.includes('clip');
  const client = task.project?.client_name || task.project?.name || 'the client';
  const redo = changed(file);
  const waiting = task.status === 'review' || file?.review_status === 'pending';
  const url = file?.storage_path ? urls.data?.get(file.storage_path) : undefined;

  const upload = async (f: File) => {
    setBusy('upload');
    try {
      await uploadDeliverable(task, f, redo ? file : null);
      await refresh();
      toast({ title: 'Sent for review', body: `${client} has been asked to review it.`, tone: 'success' });
      onClose();
    } catch (e) { toast({ title: 'Not uploaded', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(null); }
  };
  const done = async () => {
    setBusy('done');
    try { await setTaskStatus(task.id, 'done'); await refresh(); toast({ title: 'Done', tone: 'success', duration: 1600 }); onClose(); }
    catch (e) { toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(null); }
  };

  return (
    <Sheet open onClose={onClose} width={560} title={<span className="truncate">{task.title}</span>}>
      <div className="space-y-4">
        <div className="text-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px]">
          <span className="inline-flex items-center gap-1.5 font-semibold"><span className="size-2.5 rounded-full" style={{ background: task.project?.color }} />{task.project?.name}</span>
          {task.due_on && <span>Due {format(parseISO(task.due_on), 'EEE d MMM')}{task.due_on === localISO(addDays(new Date(), 0)) ? ' (today)' : ''}</span>}
        </div>

        {redo && (
          <div className="rounded-2xl bg-bad/10 p-4 ring-1 ring-bad/30">
            <div className="text-[12px] font-extrabold uppercase tracking-wide text-bad [.midnight_&]:normal-case [.midnight_&]:tracking-normal">{file?.review_status === 'rejected' ? 'Not usable' : 'Changes asked'}</div>
            <p className="mt-1 text-[14.5px] font-semibold">{file?.review_note || 'No note. Ask in the team chat.'}</p>
          </div>
        )}
        {waiting && !redo && <div className="rounded-2xl bg-ok/10 p-4 text-[14px] font-semibold text-ok ring-1 ring-ok/30">With {client} for review. You'll be told as soon as they answer.</div>}
        <div className="flex flex-wrap gap-2">
          {!waiting || redo ? (
            <Button variant="iris" size="lg" loading={busy === 'upload'} icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
              {redo ? 'Upload the new version' : isClip ? 'Upload the clip' : 'Upload a file'}
            </Button>
          ) : null}
          {!isClip && !waiting && <Button variant={isClip ? 'ghost' : 'success'} size="lg" loading={busy === 'done'} icon={<Check className="size-4" />} onClick={done}>Mark done</Button>}
          <input ref={input} type="file" accept={isClip ? 'video/*,image/*' : undefined} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
        </div>
        <p className="text-3 text-[12px]">Uploading sends it straight to {client} to review. {MAX_FILE_MB} MB max per file.</p>
        {task.description && <p className="fill whitespace-pre-wrap rounded-2xl p-4 text-[14px]">{task.description}</p>}

        {url && (file?.mime_type?.startsWith('video/')
          ? <video src={url} controls playsInline preload="metadata" className="max-h-[46vh] w-full rounded-2xl bg-black" />
          : file?.mime_type?.startsWith('image/') ? <img src={url} alt={file.title} className="max-h-[46vh] w-full rounded-2xl object-contain" /> : null)}


        <div className="flex flex-wrap gap-2 border-t border-[var(--fill-2)] pt-4">
          <Link to={`/projects/${task.project_id}/messages?chat=team`} className="fill-2 inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold"><MessagesSquare className="size-4" />Team chat</Link>
          <Link to={`/projects/${task.project_id}`} className="fill-2 inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold"><ExternalLink className="size-4" />Open project</Link>
        </div>
      </div>
    </Sheet>
  );
}
