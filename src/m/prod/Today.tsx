/**
 * Midnight Today, for the people who make the work: what the client sent back, then what's due,
 * as separate cards (white for what needs doing now). Tick a task off, or open it for the brief,
 * upload the new version and send it to the client in one sheet. Clients' answers sit below.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { ChevronRight, Clapperboard, FolderKanban, UploadCloud } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useClipBadge } from '@/data/clips';
import { clientsOf, sizeLabel, useProjects } from '@/data/projects';
import { setTaskStatus, uploadDeliverable, useMyDay, useProjectFileUrls, useWorkRefresh, type WorkFile, type WorkTask } from '@/data/work';
import { ago, firstName, localISO, time } from '@/lib/format';
import { PushToggle } from '@/app/push';
import { Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { BigTitle, SectionTitle } from '@/m/ui';
import { MSwitch, PaperSheet, RoundButton } from '@/m/sheet';
import { canTick, changed, groupOf, type DayKey } from './day';
import { FeedItem, FeedLayer, Loved, useClientFeed, useFeedRows, type FeedRow } from './Feed';

const GROUPS: { key: DayKey; title: string; dot: string; ink: string; white: boolean }[] = [
  { key: 'changes', title: 'Changes asked', dot: '#ff453a', ink: '#ff8a80', white: true },
  { key: 'late', title: 'Late', dot: '#ff453a', ink: '#ff8a80', white: true },
  { key: 'today', title: 'Today', dot: '#7c5cff', ink: '#fff', white: true },
  { key: 'tomorrow', title: 'Tomorrow', dot: '#3b82c4', ink: '#fff', white: false },
  { key: 'week', title: 'This week', dot: '#5ab8ff', ink: '#fff', white: false },
  { key: 'waiting', title: 'With the client', dot: '#34d3a0', ink: '#fff', white: false },
  { key: 'later', title: 'Later', dot: '#6e6e76', ink: '#fff', white: false },
];
const PILL: Record<DayKey, [string, string]> = {
  changes: ['#ffe3df', '#9a1d12'], late: ['#ffe3df', '#9a1d12'], today: ['#efeaff', '#4b2fd6'], tomorrow: ['#2a2a30', '#c9c9d1'],
  week: ['#2a2a30', '#c9c9d1'], waiting: ['#2a2a30', '#c9c9d1'], later: ['#2a2a30', '#c9c9d1'],
};

/** Who reviews this project's work, in a few words: "Marisol", or the client company. */
export function useReviewer() {
  const projects = useProjects();
  return (projectId: number, fallback?: string | null) => {
    const p = projects.data?.find((x) => x.id === projectId);
    const c = clientsOf(p);
    return c.length === 1 ? firstName(c[0].profile?.full_name) : p?.client_name || fallback || 'the client';
  };
}

export default function MidnightToday() {
  const { profile } = useAuth();
  const day = useMyDay(profile?.id);
  const prospects = useClipBadge(profile?.role === 'admin' || !!profile?.is_sales_lead);
  const feed = useClientFeed();
  const feedRows = useFeedRows(feed.data);
  const [params, setParams] = useSearchParams();
  const [showLater, setShowLater] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [loved, setLoved] = useState<FeedRow | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const navigate = useNavigate();
  const today = localISO();
  const open = Number(params.get('task')) || null;
  const setOpen = (id: number | null) => setParams((p) => { if (id) p.set('task', String(id)); else p.delete('task'); return p; }, { replace: true });

  const groups = useMemo(() => {
    const out = new Map<DayKey, WorkTask[]>(GROUPS.map((g) => [g.key, []]));
    for (const t of day.data?.tasks ?? []) out.get(groupOf(t, day.data!.latest.get(t.id), today))!.push(t);
    return out;
  }, [day.data, today]);
  const total = day.data?.tasks.length ?? 0;
  const redo = groups.get('changes')!.length;
  const late = groups.get('late')!.length;
  const task = day.data?.tasks.find((t) => t.id === open) ?? null;
  const recent = feedRows.filter((r) => r.f.reviewed_at && Date.now() - Date.parse(r.f.reviewed_at) < 48 * 3600_000);
  const summary = day.isLoading ? 'Loading…' : !total ? `Nothing on your plate · ${day.data?.doneThisWeek ?? 0} done this week`
    : [`${total} thing${total === 1 ? '' : 's'}`, redo ? `${redo} need${redo === 1 ? 's' : ''} changes` : late ? `${late} late` : 'all on track'].join(' · ');

  return (
    <div className="mx-auto max-w-[640px] pb-6">
      <BigTitle hero sub={summary} right={<RoundButton label="Projects" onClick={() => navigate('/projects')}><FolderKanban className="size-5" strokeWidth={2.2} /></RoundButton>}>Today</BigTitle>

      {!!prospects.data && (
        <Link to="/outreach/clips" className="m-rise m-press glass mb-4 flex items-center gap-3 rounded-[22px] p-3.5">
          <span className="grid size-10 place-items-center rounded-full bg-bad/15 text-[#ff8a80]"><Clapperboard className="size-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-extrabold">{prospects.data} prospect{prospects.data === 1 ? '' : 's'} waiting on free samples</span>
            <span className="text-2 block text-[13px]">People who said yes to the cold email</span>
          </span>
          <ChevronRight className="text-3 size-5" />
        </Link>
      )}

      {day.isLoading ? (
        <div className="grid gap-2"><Skeleton className="h-16 rounded-[22px]" /><Skeleton className="h-16 rounded-[22px]" /><Skeleton className="h-16 rounded-[22px]" /></div>
      ) : !total ? (
        <div className="m-rise glass rounded-[28px] px-5 py-10 text-center">
          <div className="m-pop mx-auto mb-3.5 size-[72px] rounded-full shadow-[0_16px_40px_rgba(124,92,255,0.35)]" style={{ background: 'radial-gradient(circle at 35% 30%, #b8a6ff, #7c5cff 60%, #3d24b3)' }} />
          <div className="m-display text-[24px] tracking-[-0.03em]">Nothing on your plate</div>
          <div className="text-2 mt-1.5 text-[14px]">New tasks from any project show up here, soonest first.</div>
        </div>
      ) : (
        GROUPS.filter((g) => groups.get(g.key)!.length).map((g) => {
          const rows = groups.get(g.key)!;
          const cut = g.key === 'later' && !showLater ? rows.slice(0, 5) : rows;
          return (
            <section key={g.key} className="mb-[18px]">
              <h2 className="mx-1 mb-2 flex items-center gap-2 font-sans text-[14px] font-extrabold tracking-normal" style={{ color: g.ink }}>
                <span className="size-2 rounded-full" style={{ background: g.dot }} />{g.title}<span className="text-[#8a8a93]">{rows.length}</span>
              </h2>
              <div className="grid gap-2">
                {cut.map((t, i) => (
                  <Row key={t.id} t={t} f={day.data!.latest.get(t.id)} group={g.key} white={g.white} today={today} i={i}
                    ticked={ticked.has(t.id)} onTicked={(on) => setTicked((s) => { const n = new Set(s); if (on) n.add(t.id); else n.delete(t.id); return n; })}
                    onOpen={() => setOpen(t.id)} />
                ))}
              </div>
              {cut.length < rows.length && (
                <button type="button" onClick={() => setShowLater(true)} className="mx-1 mt-2 text-[13px] font-bold text-iris-soft">Show {rows.length - cut.length} more</button>
              )}
            </section>
          );
        })
      )}

      {recent.length > 0 && (
        <>
          <SectionTitle right={<button type="button" onClick={() => setFeedOpen(true)} className="relative font-bold text-iris-soft after:absolute after:-inset-x-3 after:-inset-y-3 after:content-['']">See all</button>}>From clients</SectionTitle>
          <div className="grid gap-2">
            {recent.slice(0, 4).map((r, i) => (
              <FeedItem key={r.f.id} r={r} i={i} onOpen={() => (r.f.review_status === 'approved' ? setLoved(r) : navigate(`/projects/${r.f.project_id}/files/${r.f.id}`))} />
            ))}
          </div>
        </>
      )}

      <div className="mt-6"><PushToggle variant="card" /></div>

      <TaskPaper task={task} file={task ? day.data?.latest.get(task.id) : undefined} onClose={() => setOpen(null)} onFeed={() => { setOpen(null); setFeedOpen(true); }} />
      <FeedLayer open={feedOpen} onClose={() => setFeedOpen(false)} rows={feedRows} />
      <Loved r={loved} onClose={() => setLoved(null)} />
    </div>
  );
}

/* ---------------------------------------------------------------------------- a row */
function Row({ t, f, group, white, today, i, ticked, onTicked, onOpen }: {
  t: WorkTask; f?: WorkFile; group: DayKey; white: boolean; today: string; i: number; ticked: boolean; onTicked: (on: boolean) => void; onOpen: () => void;
}) {
  const toast = useToast();
  const refresh = useWorkRefresh();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const tick = canTick(t, f);
  const onWhite = white && !ticked;
  const days = t.due_on ? differenceInCalendarDays(parseISO(t.due_on), parseISO(today)) : null;
  const [pBg, pInk] = ticked ? ['#dcf7ec', '#0f6b4a'] : PILL[group];
  const pill = ticked ? 'Done' : group === 'changes' ? (f?.review_status === 'rejected' ? 'Not usable' : 'Changes') : group === 'waiting' ? 'With client'
    : group === 'late' ? `${-(days ?? 0)}d late` : group === 'today' ? 'Today' : group === 'tomorrow' ? 'Tomorrow'
      : t.due_on ? format(parseISO(t.due_on), group === 'week' ? 'EEE' : 'd MMM') : 'No date';
  const client = t.project?.client_name || t.project?.name;
  const sub = busy ? 'Uploading…' : over ? 'Drop to upload and send for review'
    : [client, group === 'changes' && f?.review_note ? `\u201c${f.review_note}\u201d` : group === 'waiting' && f ? `v${f.version} sent ${ago(f.created_at)}` : null].filter(Boolean).join(' · ');

  const toggle = async () => {
    const was = t.status;
    onTicked(!ticked);
    if (ticked) return;
    try {
      await setTaskStatus(t.id, 'done');
      navigator.vibrate?.(12);
      toast({
        title: `Done · ${t.title}`, tone: 'success', duration: 4000,
        action: { label: 'Undo', onClick: () => { onTicked(false); void setTaskStatus(t.id, was as WorkTask['status']).then(() => refresh()); } },
      });
      window.setTimeout(() => void refresh(), 1600);
    } catch (e) { onTicked(false); toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); }
  };
  const drop = async (file: File) => {
    setBusy(true);
    try {
      await uploadDeliverable(t, file, changed(f) ? f : null);
      await refresh();
      toast({ title: 'Sent for review', body: `${t.title} · ${client ?? ''}`, tone: 'success' });
    } catch (e) { toast({ title: 'Not uploaded', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };

  return (
    <div
      onDragOver={(e) => { if (group !== 'waiting' && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const file = e.dataTransfer.files[0]; if (group !== 'waiting' && file) void drop(file); }}
      className={clsx('m-rise flex items-center gap-3 rounded-[22px] py-3 pl-3 pr-3.5 transition-colors duration-300',
        onWhite ? 'bg-white text-[#0b0b10]' : 'bg-[var(--glass)]', over && 'ring-2 ring-iris')}
      style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}>
      {tick ? (
        <button type="button" role="checkbox" aria-checked={ticked} aria-label={`Mark ${t.title} done`} onClick={() => void toggle()}
          className={clsx("m-press relative grid size-[30px] shrink-0 place-items-center rounded-full transition-colors after:absolute after:-inset-2 after:content-['']",
            ticked ? 'bg-mint' : onWhite ? 'border-2 border-[#c9c9d1]' : 'border-2 border-[#3a3a42]')}>
          <AnimatePresence>
            {ticked && (
              <motion.svg initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 22 }}
                width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></motion.svg>
            )}
          </AnimatePresence>
        </button>
      ) : (
        // Rows that can't be ticked here (changes to upload, work with the client) wear the same empty ring and open the task.
        <button type="button" onClick={onOpen} aria-label={`Open ${t.title}`} tabIndex={-1}
          className={clsx("relative size-[30px] shrink-0 rounded-full border-2 after:absolute after:-inset-2 after:content-['']", onWhite ? 'border-[#c9c9d1]' : 'border-[#3a3a42]')} />
      )}
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className={clsx('block truncate text-[15px] font-extrabold leading-tight', ticked && 'line-through decoration-2 opacity-60')}>{t.title}</span>
        <span className="mt-px block truncate text-[13px] leading-tight opacity-65">{sub}</span>
      </button>
      <span className="inline-flex h-[26px] shrink-0 items-center rounded-full px-2.5 text-[12px] font-extrabold" style={{ background: pBg, color: pInk }}>{pill}</span>
    </div>
  );
}

/* ---------------------------------------------------------------- the task sheet */
const STEPS = ['To do', 'In progress', 'In review', 'Done'];
// The sheet's main actions stay pinned to its bottom edge while a long brief scrolls (iPhone SE), and sit in
// place at the end. The negative margin and offset take over the sheet's own 18 px bottom padding.
const STICKY = 'sticky -bottom-[18px] z-10 -mx-[18px] -mb-[18px] mt-0.5 bg-white px-[18px] pb-[18px] pt-2';
const stageOf = (s: string) => (s === 'in_progress' ? 1 : s === 'review' ? 2 : s === 'done' ? 3 : 0);

function TaskPaper({ task, file, onClose, onFeed }: { task: WorkTask | null; file?: WorkFile; onClose: () => void; onFeed: () => void }) {
  const [shown, setShown] = useState<WorkTask | null>(task);
  const [shownFile, setShownFile] = useState<WorkFile | undefined>(file);
  const [view, setView] = useState<'task' | 'upload' | 'sent'>('task');
  useEffect(() => { if (task) { setShown(task); setShownFile(file); } }, [task, file]);
  useEffect(() => { if (task?.id) setView('task'); }, [task?.id]);
  return (
    <PaperSheet open={!!task} onClose={onClose} label={shown?.title ?? 'Task'}>
      {shown && <TaskBody task={shown} file={shownFile} view={view} setView={setView} onClose={onClose} onFeed={onFeed} />}
    </PaperSheet>
  );
}

function TaskBody({ task, file, view, setView, onClose, onFeed }: {
  task: WorkTask; file?: WorkFile; view: 'task' | 'upload' | 'sent'; setView: (v: 'task' | 'upload' | 'sent') => void; onClose: () => void; onFeed: () => void;
}) {
  const toast = useToast();
  const refresh = useWorkRefresh();
  const reviewer = useReviewer();
  const people = usePeopleNames();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [ask, setAsk] = useState(true);
  const [busy, setBusy] = useState<'upload' | 'done' | null>(null);
  const [sentAsk, setSentAsk] = useState(true);
  const urls = useProjectFileUrls([file?.storage_path]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const isClip = task.labels?.includes('clip');
  const who = reviewer(task.project_id, task.project?.client_name);
  const redo = changed(file);
  const waiting = task.status === 'review' || file?.review_status === 'pending';
  const tick = canTick(task, file);
  const stage = view === 'sent' && sentAsk ? 2 : stageOf(task.status);
  const url = file?.storage_path ? urls.data?.get(file.storage_path) : undefined;
  const nextV = redo && file ? file.version + 1 : 1;

  const pick = (f?: File) => {
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) { toast({ title: 'That file is too big — the limit is 50 MB', tone: 'warning' }); return; }
    setPicked(f);
    setPreview((old) => { if (old) URL.revokeObjectURL(old); return f.type.startsWith('video/') || f.type.startsWith('image/') ? URL.createObjectURL(f) : null; });
  };
  const send = async () => {
    if (!picked || busy) return;
    setBusy('upload');
    try {
      await uploadDeliverable(task, picked, redo ? file : null, undefined, { review: ask });
      setSentAsk(ask);
      await refresh();
      setView('sent');
      toast({ title: ask ? `Sent to ${who} for review` : `Shared with ${who}`, tone: 'success', duration: 2600 });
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
    <div>
      <p className="truncate text-[13px] font-bold text-[#6e6e76]">{[task.project?.client_name, task.project?.name].filter(Boolean).join(' · ')}</p>
      <h2 className="m-display mb-3.5 mt-1 text-[30px] leading-[1.02] tracking-[-0.04em]">{task.title}</h2>
      <div className="mb-3.5 grid grid-cols-4 gap-1.5">
        {STEPS.map((l, i) => (
          <div key={l} className="flex flex-col gap-1.5">
            <span className="h-1.5 rounded-full transition-colors duration-500" style={{ background: i < stage ? '#0b0b10' : i === stage ? '#7c5cff' : '#eeeef2' }} />
            <span className="text-[11px] font-extrabold" style={{ color: i <= stage ? '#0b0b10' : '#a0a0a8' }}>{l}</span>
          </div>
        ))}
      </div>

      {view === 'task' && (
        <>
          {redo && (
            <div className="rounded-[20px] bg-[#fff0ee] p-3.5 text-[#7a1a12]">
              <div className="flex items-center gap-2 text-[12px] font-extrabold uppercase">
                <span className="relative flex size-2"><span className="absolute inset-0 animate-ping rounded-full bg-bad opacity-60" /><span className="relative size-2 rounded-full bg-bad" /></span>
                {file?.review_status === 'rejected' ? 'Not usable' : 'Changes asked'}{file?.reviewed_by && people.get(file.reviewed_by) ? ` by ${people.get(file.reviewed_by)}` : ''}{file?.reviewed_at ? ` · ${time(file.reviewed_at)}` : ''}
              </div>
              <p className="mt-1.5 text-[15px] leading-snug text-[#3a0d08]">{file?.review_note ? `\u201c${file.review_note}\u201d` : 'No note. Ask in the team chat.'}</p>
            </div>
          )}
          {waiting && !redo && (
            <div className="rounded-[20px] bg-[#e9fbf3] p-3.5 text-[14px] font-bold text-[#0b3d2a]">With {who} for review{file ? ` · v${file.version} sent ${ago(file.created_at)}` : ''}. You'll be told as soon as they answer.</div>
          )}
          {task.description && <p className="mt-3 max-h-[28vh] overflow-y-auto whitespace-pre-wrap rounded-[20px] bg-[#f4f4f7] p-3.5 text-[14px] leading-relaxed">{task.description}</p>}
          {url && (file?.mime_type?.startsWith('video/')
            ? <video src={url} controls playsInline preload="metadata" className="mt-3 max-h-[26vh] w-full rounded-[20px] bg-black" />
            : file?.mime_type?.startsWith('image/') ? <img src={url} alt={file.title} className="mt-3 max-h-[32vh] w-full rounded-[20px] bg-[#f4f4f7] object-contain" /> : null)}
          <div className="mt-3 flex gap-2">
            <Link to={`/projects/${task.project_id}/messages?chat=team`} onClick={onClose} className="m-press grid h-11 flex-1 place-items-center rounded-full bg-[#f2f2f5] text-[14px] font-bold">Team chat</Link>
            <Link to={`/projects/${task.project_id}`} onClick={onClose} className="m-press grid h-11 flex-1 place-items-center rounded-full bg-[#f2f2f5] text-[14px] font-bold">Open project</Link>
          </div>
          {((!waiting || redo) || tick) && (
            <div className={STICKY}>
              {(!waiting || redo) && (
                <button type="button" onClick={() => setView('upload')} className="m-press h-14 w-full rounded-[28px] bg-[#0b0b10] text-[16px] font-bold text-white">
                  {redo ? 'Upload the new version' : isClip ? 'Upload the clip' : 'Upload a file'}
                </button>
              )}
              {tick && (
                <button type="button" disabled={busy === 'done'} onClick={() => void done()} className="m-press mt-2 h-12 w-full rounded-[24px] text-[15px] font-bold text-[#0f6b4a] disabled:opacity-50">
                  {busy === 'done' ? 'Saving…' : 'Mark done'}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {view === 'upload' && (
        <>
          <input ref={input} type="file" accept={isClip ? 'video/*,image/*' : undefined} hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          {picked ? (
            <button type="button" onClick={() => input.current?.click()} className="m-press relative block h-[200px] w-full overflow-hidden rounded-[20px] bg-[#0b0b10] text-left">
              {preview && (picked.type.startsWith('video/')
                ? <video src={preview} muted playsInline autoPlay loop className="absolute inset-0 size-full object-cover opacity-90" />
                : <img src={preview} alt="" className="absolute inset-0 size-full object-cover" />)}
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-3 pt-10 text-white">
                <span className="block truncate text-[14px] font-extrabold">{picked.name}</span>
                <span className="block text-[12px] opacity-80">{sizeLabel(picked.size)} · tap to choose another</span>
              </span>
              <span className="absolute right-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-extrabold text-[#0b0b10]">v{nextV}</span>
            </button>
          ) : (
            <button type="button" onClick={() => input.current?.click()}
              className="m-press grid h-[200px] w-full place-items-center rounded-[20px] border-2 border-dashed border-[#d9d9df] bg-[#f7f7f9] text-center">
              <span><UploadCloud className="mx-auto mb-2 size-8 text-iris" /><span className="block text-[15px] font-extrabold">Choose the {isClip ? 'clip' : 'file'}</span>
                <span className="block text-[12px] text-[#6e6e76]">{isClip ? 'Video or image' : 'Any file'} · up to 50&nbsp;MB · it becomes v{nextV}</span></span>
            </button>
          )}
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#eeeef2]">
            {busy === 'upload'
              ? <motion.div className="h-full w-1/3 rounded-full bg-iris" animate={{ x: ['-100%', '300%'] }} transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }} />
              : <div className="h-full w-0 rounded-full bg-iris" />}
          </div>
          <p className="mt-1.5 text-[13px] font-bold text-[#6e6e76]">{busy === 'upload' ? `Uploading ${picked?.name}…` : picked ? `${picked.name} · ${sizeLabel(picked.size)} · ready` : 'Nothing chosen yet'}</p>
          <MSwitch paper className="mt-3" on={ask} onChange={setAsk} label={`Ask ${who} to review it`} sub={ask ? 'They get a red \u201cReview now\u201d alert' : 'It\u2019s shared with them, no review asked'} />
          <div className={STICKY}>
            <button type="button" disabled={!picked || busy === 'upload'} onClick={() => void send()}
              className="m-press h-14 w-full rounded-[28px] bg-[#0b0b10] text-[16px] font-bold text-white disabled:bg-[#c9c9d1]">
              {busy === 'upload' ? 'Uploading…' : ask ? 'Upload & ask for review' : 'Upload'}
            </button>
            <button type="button" onClick={() => setView('task')} className="mt-1 h-11 w-full text-[14px] font-bold text-[#6e6e76]">Back</button>
          </div>
        </>
      )}

      {view === 'sent' && (
        <>
          <div className="flex items-center gap-3.5 rounded-[20px] bg-[#e9fbf3] p-3.5">
            <span className="m-pop grid size-[46px] shrink-0 place-items-center rounded-full bg-mint">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            <span>
              <span className="block text-[16px] font-extrabold text-[#0b3d2a]">{sentAsk ? `With ${who} for review` : `Shared with ${who}`}</span>
              <span className="block text-[13px] text-[#2c6b52]">{`v${nextV} uploaded${sentAsk ? ' · they\u2019ve been told' : ''}`}</span>
            </span>
          </div>
          <button type="button" onClick={onClose} className="m-press mt-3 h-14 w-full rounded-[28px] bg-[#0b0b10] text-[16px] font-bold text-white">Back to Today</button>
          <button type="button" onClick={onFeed} className="mt-2 h-11 w-full text-[14px] font-bold text-[#4b2fd6]">See what clients said</button>
        </>
      )}
    </div>
  );
}

function usePeopleNames() {
  const projects = useProjects();
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const p of projects.data ?? []) for (const x of p.members) if (x.profile) m.set(x.profile_id, firstName(x.profile.full_name));
    return m;
  }, [projects.data]);
}
