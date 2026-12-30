/**
 * The content pipeline in Midnight: stage chips with counts, a two-up grid of posts that each
 * move on with one tap (and undo), a month calendar, and "Plan a month of clips" in a white
 * sheet with a live calendar preview and hold-to-add.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, eachDayOfInterval, endOfMonth, format, getISODay, parseISO, startOfMonth } from 'date-fns';
import clsx from 'clsx';
import { Megaphone, Minus, Plus } from 'lucide-react';
import {
  PLATFORMS, POST_STATUSES, platformMeta, postStatusMeta, useFiles, usePosts, useProjectRefresh, type ProjectWithTeam,
} from '@/data/projects';
import { planClipMonth, useProjectFileUrls } from '@/data/work';
import { supabase } from '@/lib/supabase';
import type { ContentPost, ProjectFile } from '@/lib/types';
import { celebrate } from '@/lib/celebrate';
import { localISO } from '@/lib/format';
import { Floating, Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { PostSheet } from '@/projects/Content';
import { MonthCalendar } from '@/projects/MonthCalendar';
import { FADE_X, HoldButton } from '@/m/ui';
import { MSeg, PaperSheet } from '@/m/sheet';

const DOTS: Record<string, string> = { idea: '#9a9aa3', drafting: '#ff9f0a', ready: '#7c5cff', scheduled: '#4fb4ff', posted: '#34d3a0' };
const HINTS: Record<string, string> = {
  idea: 'Rough ideas. Move one on when someone starts it.',
  drafting: 'Being written or filmed.',
  ready: 'Made and approved. Give it a date to schedule it.',
  scheduled: 'Dated and waiting to go live.',
  posted: 'Live. Nice work.',
};
export const GRADS = ['linear-gradient(160deg,#ffb36b,#ff5c8a)', 'linear-gradient(160deg,#7c5cff,#2d1b86)', 'linear-gradient(160deg,#34d3a0,#0c5a49)',
  'linear-gradient(160deg,#ffd54a,#ff7a45)', 'linear-gradient(160deg,#9fd6ff,#3a5bd9)', 'linear-gradient(160deg,#f3c4ff,#8f3bd6)'];
const when = (iso: string | null) => (iso ? format(new Date(iso), 'EEE d MMM · h:mm a') : 'No date yet');
const browserDay = (ts: string) => format(new Date(ts), 'yyyy-MM-dd');

export function MidnightContent({ project, canEdit }: { project: ProjectWithTeam; canEdit: boolean }) {
  const posts = usePosts(project.id);
  const files = useFiles(project.id);
  const refresh = useProjectRefresh();
  const toast = useToast();
  const [view, setView] = useState<'stages' | 'calendar'>('stages');
  const [stage, setStage] = useState<string | null>(null);
  const [open, setOpen] = useState<ContentPost | { new: true; day?: string } | null>(null);
  const [planning, setPlanning] = useState(false);
  const all = posts.data ?? [];
  const count = (k: string) => all.filter((p) => p.status === k).length;
  const st = stage ?? (POST_STATUSES.find((s) => s.key === 'scheduled' && count('scheduled')) ?? POST_STATUSES.find((s) => count(s.key)) ?? POST_STATUSES[0]).key;
  const list = all.filter((p) => p.status === st);
  const fileOf = useMemo(() => new Map((files.data ?? []).map((f) => [f.id, f])), [files.data]);
  const platforms = [...new Set(all.map((p) => platformMeta(p.platform).label))].slice(0, 2).join(' & ');
  // Keep the chosen stage's chip in view, sideways only.
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = chips.current;
    const on = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (box && on && (on.offsetLeft + on.offsetWidth > box.scrollLeft + box.clientWidth || on.offsetLeft < box.scrollLeft)) box.scrollTo({ left: on.offsetLeft - 16, behavior: 'smooth' });
  }, [st, view]);

  const setStatus = async (p: ContentPost, status: string) => {
    const { error } = await supabase.from('content_posts').update({ status }).eq('id', p.id);
    if (error) { toast({ title: error.message, tone: 'danger' }); return false; }
    refresh(project.id);
    return true;
  };
  const advance = async (p: ContentPost) => {
    const i = POST_STATUSES.findIndex((s) => s.key === p.status);
    const next = POST_STATUSES[Math.min(POST_STATUSES.length - 1, i + 1)];
    if (!(await setStatus(p, next.key))) return;
    if (next.key === 'posted') celebrate('small');
    toast({ title: `${p.title} → ${next.label}`, tone: 'success', duration: 4000, action: { label: 'Undo', onClick: () => void setStatus(p, p.status) } });
  };

  const items = all.filter((p) => p.scheduled_at).map((p) => {
    const pm = platformMeta(p.platform);
    return {
      id: `p${p.id}`, date: browserDay(p.scheduled_at!), title: p.title, color: pm.color, kind: pm.label,
      time: new Date(p.scheduled_at!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      sub: postStatusMeta(p.status).label, faded: p.status === 'posted', icon: <Megaphone className="size-4" />, onClick: () => setOpen(p),
    };
  });

  return (
    <div className="pb-24">
      {/* The count and platforms in full; on a phone the view switch runs full width under them. */}
      <div className="mb-3.5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <p className="text-2 mx-1 min-w-0 text-[14px] font-semibold leading-snug">{[platforms, `${all.length} post${all.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</p>
        <MSeg id="content-view" label="View" className="w-full shrink-0 sm:h-9 sm:w-[170px]" value={view} onChange={setView} options={[{ v: 'stages', label: 'Stages' }, { v: 'calendar', label: 'Calendar' }]} />
      </div>

      {posts.isLoading ? <div className="grid grid-cols-2 gap-2"><Skeleton className="h-64 rounded-[24px]" /><Skeleton className="h-64 rounded-[24px]" /></div>
        : view === 'calendar' ? (
          <div className="glass rounded-[26px] p-3 sm:p-5">
            <MonthCalendar items={items} legend={PLATFORMS.slice(0, 5).map((p) => ({ label: p.label, color: p.color }))}
              onAdd={canEdit ? (day) => setOpen({ new: true, day }) : undefined} addLabel="Plan a post" />
          </div>
        ) : (
          <>
            <div ref={chips} role="tablist" aria-label="Stage" className={clsx('no-scrollbar relative -mx-4 flex gap-1.5 overflow-x-auto pl-4 pr-6 sm:mx-0 sm:pl-0 sm:pr-0', FADE_X)}>
              {POST_STATUSES.map((s) => {
                const on = s.key === st;
                return (
                  <button key={s.key} type="button" role="tab" aria-selected={on} onClick={() => setStage(s.key)}
                    className={clsx('m-press flex h-10 flex-none items-center gap-2 rounded-full px-3.5 text-[14px] font-bold', on ? 'bg-white text-[#0b0b10]' : 'bg-[var(--glass)]')}>
                    <span className="size-2 rounded-full" style={{ background: DOTS[s.key] }} />{s.label}
                    <span className={clsx('grid h-[22px] min-w-[22px] place-items-center rounded-full px-1.5 text-[12px] font-extrabold', on ? 'bg-[#efeff3]' : 'bg-[#26262b]')}>{count(s.key)}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-2 mx-1 mb-2.5 mt-3.5 text-[14px]">{HINTS[st]}</p>
            {list.length ? (
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {list.map((p, i) => (
                  <PostTile key={p.id} p={p} i={i} file={p.file_id ? fileOf.get(p.file_id) : undefined} canEdit={canEdit}
                    onOpen={() => setOpen(p)} onAdvance={() => void advance(p)} />
                ))}
              </div>
            ) : (
              <div className="m-rise glass rounded-[24px] px-5 py-8 text-center">
                <div className="font-extrabold">Nothing in {postStatusMeta(st).label.toLowerCase()}</div>
                <div className="text-2 mt-1 text-[13px]">{canEdit ? 'Plan a whole month of clips, or a single post.' : 'The team will add posts here.'}</div>
              </div>
            )}
          </>
        )}

      {canEdit && (
        <Floating>
          {/* One centred action, as in the design. A single post is planned from its sheet, or from the calendar. */}
          <div className="pointer-events-none fixed inset-x-0 z-[25] flex justify-center px-4" style={{ bottom: 'calc(max(14px, env(safe-area-inset-bottom) + 4px) + 80px)' }}>
            <button type="button" onClick={() => setPlanning(true)}
              className="m-press pointer-events-auto flex h-[58px] items-center gap-3 whitespace-nowrap rounded-full bg-white pl-[18px] pr-6 text-[17px] font-extrabold text-[#0b0b10] shadow-[0_18px_40px_rgba(0,0,0,0.6)]">
              <span className="grid size-[34px] place-items-center rounded-full bg-iris text-white"><Plus className="size-[18px]" strokeWidth={3} /></span>Plan a month of clips
            </button>
          </div>
        </Floating>
      )}

      <PostSheet post={open} project={project} canEdit={canEdit} onClose={() => setOpen(null)} />
      <PlanMonth project={project} open={planning} onClose={() => setPlanning(false)} onDone={() => setStage('idea')}
        onOne={() => { setPlanning(false); setOpen({ new: true }); }} />
    </div>
  );
}

function PostTile({ p, i, file, canEdit, onOpen, onAdvance }: { p: ContentPost; i: number; file?: ProjectFile; canEdit: boolean; onOpen: () => void; onAdvance: () => void }) {
  const urls = useProjectFileUrls([file?.storage_path]);
  const url = file?.storage_path ? urls.data?.get(file.storage_path) : undefined;
  const at = POST_STATUSES.findIndex((s) => s.key === p.status);
  const next = POST_STATUSES[at + 1];
  return (
    <article className="m-rise overflow-hidden rounded-[24px] bg-[var(--glass)]" style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}>
      <button type="button" onClick={onOpen} className="relative block aspect-[9/13] w-full text-left" style={{ background: GRADS[p.id % GRADS.length] }}>
        {url && (file?.mime_type?.startsWith('image/') ? <img src={url} alt="" className="absolute inset-0 size-full object-cover" />
          : file?.mime_type?.startsWith('video/') ? <video src={`${url}#t=0.5`} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover" /> : null)}
        <span className="absolute left-2.5 top-2.5 flex h-6 items-center rounded-full bg-black/45 px-2.5 text-[11px] font-extrabold text-white backdrop-blur-md">{platformMeta(p.platform).label}</span>
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent p-2.5 pt-8 text-[15px] font-extrabold leading-tight text-white">{p.title}</span>
      </button>
      <div className="flex flex-col gap-2 p-2.5">
        <span className="text-2 truncate px-0.5 text-[12px] font-semibold">{p.status === 'posted' ? `Posted ${p.scheduled_at ? format(new Date(p.scheduled_at), 'd MMM') : ''}` : when(p.scheduled_at)}</span>
        {canEdit && next && (
          <button type="button" onClick={onAdvance} aria-label={`Move ${p.title} to ${next.label}`}
            className={clsx('m-press h-[34px] w-full rounded-full text-[12px] font-extrabold text-white', p.status === 'ready' ? 'bg-iris' : 'bg-[#26262b]')}>{next.label} →</button>
        )}
      </div>
    </article>
  );
}

/* ------------------------------------------------------------- plan a month */
const CHOICES = ['instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x'];

function PlanMonth({ project, open, onClose, onDone, onOne }: { project: ProjectWithTeam; open: boolean; onClose: () => void; onDone: () => void; onOne: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh();
  const [count, setCount] = useState(12);
  const [start, setStart] = useState(() => localISO(addDays(new Date(), 2)));
  const [every, setEvery] = useState(2);
  const [platforms, setPlatforms] = useState<string[]>(['instagram', 'facebook']);
  const [busy, setBusy] = useState(false);
  const dates = useMemo(() => Array.from({ length: count }, (_, k) => format(addDays(parseISO(start), k * every), 'yyyy-MM-dd')), [count, start, every]);
  const months = useMemo(() => [...new Set(dates.map((d) => d.slice(0, 7)))].slice(0, 3), [dates]);
  const last = dates[dates.length - 1];

  const plan = async () => {
    if (!platforms.length) { toast({ title: 'Pick at least one platform', tone: 'warning' }); return; }
    setBusy(true);
    try {
      await planClipMonth(project.id, { count, start, every, platforms });
      refresh(project.id);
      toast({ title: `${count} clips added to Idea`, body: 'Each has a task due the day before it posts.', tone: 'success' });
      onDone();
      onClose();
    } catch (e) { toast({ title: 'Not planned', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };

  return (
    <PaperSheet open={open} onClose={onClose} label="Plan a month of clips" footer={(
      <>
        <HoldButton tone="ink" ms={1000} busy={busy} disabled={!platforms.length} onDone={() => void plan()}>Hold to add {count} clips</HoldButton>
        <button type="button" onClick={onOne} className="m-press mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-full text-[15px] font-bold text-[#4b2fd6]">
          <Megaphone className="size-4" />Or plan a single post
        </button>
      </>
    )}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">Plan a month</h2>
      <p className="mb-3.5 mt-1 text-[14px] text-[#6e6e76]">Adds clips with post dates and a task for each. You fill them in later.</p>
      <div className="mb-2 text-[13px] font-extrabold text-[#6e6e76]">How many clips</div>
      <div className="flex gap-1.5">
        {[4, 8, 12, 30].map((n) => (
          <button key={n} type="button" aria-pressed={n === count} onClick={() => setCount(n)}
            className={clsx('m-press h-11 flex-1 rounded-full text-[16px] font-extrabold', n === count ? 'bg-[#0b0b10] text-white' : 'bg-[#f2f2f5]')}>{n}</button>
        ))}
      </div>
      <div className="mt-3.5 flex gap-2.5">
        <label className="min-w-0 flex-1">
          <span className="mb-2 block text-[13px] font-extrabold text-[#6e6e76]">First post</span>
          {/* The day reads "Mon 4 Jan" in a capsule; the browser's own date picker sits invisibly on top of it. */}
          <span className="relative block rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-iris">
            <span aria-hidden className="grid h-12 place-items-center rounded-full bg-[#f2f2f5] px-3 text-[15px] font-extrabold">{format(parseISO(start), 'EEE d MMM')}</span>
            <input type="date" value={start} aria-label="First post" onChange={(e) => e.target.value && setStart(e.target.value)}
              onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* the field still takes typing */ } }}
              className="absolute inset-0 size-full cursor-pointer appearance-none rounded-full opacity-0" />
          </span>
        </label>
        <div className="min-w-0 flex-1">
          <div className="mb-2 text-[13px] font-extrabold text-[#6e6e76]">Every</div>
          <div className="flex h-12 items-center rounded-full bg-[#f2f2f5]">
            <button type="button" aria-label="Fewer days" onClick={() => setEvery((g) => Math.max(1, g - 1))} className="m-press grid size-12 place-items-center rounded-full"><Minus className="size-4" strokeWidth={2.8} /></button>
            <span className="flex-1 text-center text-[15px] font-extrabold">{every === 1 ? 'day' : `${every} days`}</span>
            <button type="button" aria-label="More days" onClick={() => setEvery((g) => Math.min(14, g + 1))} className="m-press grid size-12 place-items-center rounded-full"><Plus className="size-4" strokeWidth={2.8} /></button>
          </div>
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap gap-1.5">
        {CHOICES.map((k) => {
          const p = PLATFORMS.find((x) => x.key === k)!;
          const on = platforms.includes(k);
          return (
            <button key={k} type="button" aria-pressed={on} onClick={() => setPlatforms((xs) => (on ? xs.filter((x) => x !== k) : [...xs, k]))}
              className={clsx('m-press h-9 rounded-full px-3.5 text-[13px] font-bold', on ? 'bg-[#0b0b10] text-white' : 'bg-[#f2f2f5] text-[#45454d]')}>{p.label}</button>
          );
        })}
      </div>
      <div className="mt-4 grid gap-2">
        {months.map((m) => <MiniMonth key={m} month={m} hits={dates} />)}
      </div>
      <p className="mx-0.5 mt-2.5 text-[13px] font-semibold text-[#6e6e76]">
        {`${count} posts · ${format(parseISO(start), 'd MMM')} → ${format(parseISO(last), 'd MMM')}. Each lands in Idea with its date.`}
      </p>
    </PaperSheet>
  );
}

function MiniMonth({ month, hits }: { month: string; hits: string[] }) {
  const first = startOfMonth(parseISO(`${month}-01`));
  const days = eachDayOfInterval({ start: first, end: endOfMonth(first) });
  const lead = getISODay(first) - 1;
  const set = new Set(hits);
  const n = days.filter((d) => set.has(format(d, 'yyyy-MM-dd'))).length;
  return (
    <div className="rounded-[22px] bg-[#f7f7f9] p-3">
      <div className="mb-2 flex justify-between text-[13px] font-extrabold"><span>{format(first, 'MMMM')}</span><span className="text-[#6e6e76]">{n} post{n === 1 ? '' : 's'}</span></div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={`w${i}`} className="text-[11px] font-bold text-[#9a9aa3]">{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`p${i}`} />)}
        {days.map((d) => {
          const hit = set.has(format(d, 'yyyy-MM-dd'));
          return (
            <span key={d.toISOString()} className={clsx('grid h-7 place-items-center rounded-full text-[12px] font-bold transition-colors duration-300', hit ? 'bg-iris text-white' : 'text-[#0b0b10]')}>
              {format(d, 'd')}
            </span>
          );
        })}
      </div>
    </div>
  );
}
