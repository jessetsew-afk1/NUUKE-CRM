/**
 * The client's project home in Midnight: where the work is, the clips ready for them (a swipe
 * deck), what the team needs from them, what posts next and what they've approved.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import { ArrowRight, ChevronDown, FileText, MessageCircle, Receipt } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useNotifications } from '@/app/notifications';
import {
  clientTaskStatus, latestVersions, platformMeta, progressOf, projectStatusMeta, teamOf, useFiles, usePosts, useProjectRefresh, useSprints, useTasks, useUnread, type ProjectWithTeam,
} from '@/data/projects';
import { reviewFile, useProjectFileUrls } from '@/data/work';
import { isDue, useMyInvoices } from '@/data/invoices';
import { money } from '@/payments/brands';
import type { ProjectFile } from '@/lib/types';
import { firstName } from '@/lib/format';
import { PushBell, PushReminderCard, usePushBellLabel } from '@/app/PushReminder';
import { Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { SectionTitle, useOffscreenPause } from '@/m/ui';
import { RoundButton } from '@/m/sheet';
import { ProjectSwitcher } from '@/m/prod/Switcher';
import { ClientMenu } from './Menu';
import { NotificationsPanel } from '@/shell/NotificationsPanel';
import { SwipeDeck, type DeckItem } from './SwipeDeck';
import { Welcome, useWelcome } from './Welcome';
import { isMedia } from './media';

const GRADS = ['linear-gradient(160deg,#ffb36b,#ff5c8a)', 'linear-gradient(160deg,#7c5cff,#2d1b86)', 'linear-gradient(160deg,#34d3a0,#0c5a49)',
  'linear-gradient(160deg,#ffd54a,#ff7a45)', 'linear-gradient(160deg,#9fd6ff,#3a5bd9)', 'linear-gradient(160deg,#f3c4ff,#8f3bd6)'];

/** The client's swipe-ready clips and the rest of what's waiting on them. */
export function useClientReviews(project: ProjectWithTeam) {
  const files = useFiles(project.id);
  const groups = useMemo(() => latestVersions(files.data ?? []), [files.data]);
  const pending = groups.map((g) => g.latest).filter((f) => f.review_status === 'pending' && f.client_visible && !f.from_client);
  const toSwipe = pending.filter((f) => isMedia(f.mime_type) && f.storage_path);
  const toOpen = pending.filter((f) => !toSwipe.includes(f));
  return { files, groups, pending, toSwipe, toOpen };
}

/** The deck's cards. `project` gives each card the first name of the team member who made it, when known. */
export function deckItems(files: ProjectFile[], urls: Map<string, string | null> | undefined, project?: ProjectWithTeam): DeckItem[] {
  const team = new Map(teamOf(project).map((m) => [m.profile_id, firstName(m.profile?.full_name)]));
  return files.map((f) => ({
    id: f.id, url: f.storage_path ? urls?.get(f.storage_path) : undefined, title: f.title, image: !!f.mime_type?.startsWith('image/'),
    meta: [f.version > 1 ? `New version · v${f.version}` : 'New', f.kind === 'video' ? 'Clip' : null].filter(Boolean).join(' · '),
    by: (f.uploaded_by && team.get(f.uploaded_by)) || undefined,
  }));
}

/** The purple "Review N new clips" card's slow glow: an overlay behind it that fades in and out. */
export function ReviewGlow() {
  const ref = useOffscreenPause<HTMLSpanElement>();
  return <span ref={ref} aria-hidden className="m-glow pointer-events-none absolute inset-0 rounded-[30px]" />;
}

export function ClientHome({ project, mine }: { project: ProjectWithTeam; mine: ProjectWithTeam[] }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const tasks = useTasks(project.id);
  const posts = usePosts(project.id);
  const sprints = useSprints(project.id);
  const unread = useUnread();
  const refresh = useProjectRefresh();
  const toast = useToast();
  const { files, groups, toSwipe, toOpen } = useClientReviews(project);
  const [deck, setDeck] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const { unread: alerts } = useNotifications();
  const bellLabel = usePushBellLabel(alerts ? `Notifications, ${alerts} unread` : 'Notifications');
  const [sent, setSent] = useState<Set<number>>(new Set());
  const welcome = useWelcome();
  const dueInvoices = (useMyInvoices().data ?? []).filter(isDue);

  const approved = groups.map((g) => g.latest).filter((f) => f.review_status === 'approved' && isMedia(f.mime_type) && f.storage_path).slice(0, 9);
  const next = (posts.data ?? []).filter((p) => p.client_visible && p.scheduled_at && p.status !== 'posted' && Date.parse(p.scheduled_at) > Date.now() - 3600_000).slice(0, 8);
  const fileOf = new Map((files.data ?? []).map((f) => [f.id, f]));
  const urls = useProjectFileUrls([...toSwipe, ...approved, ...next.map((p) => (p.file_id ? fileOf.get(p.file_id) : undefined))].map((f) => f?.storage_path));
  const needs = (tasks.data ?? []).filter((t) => t.client_visible && t.status !== 'done' && (t.side === 'client' || t.side === 'both'))
    .sort((a, b) => (a.due_on ?? '9').localeCompare(b.due_on ?? '9'));
  const left = needs.filter((t) => !sent.has(t.id)).length;
  const chatUnread = Number(unread.data?.find((u) => u.project_id === project.id)?.unread ?? 0);
  const clientName = project.client_name || project.name;

  const done = async (id: number) => {
    setSent((s) => new Set(s).add(id));
    try { await clientTaskStatus(id, 'done'); toast({ title: 'Sent to the team', tone: 'success', duration: 1800 }); window.setTimeout(() => refresh(project.id), 1500); }
    catch (e) { setSent((s) => { const n = new Set(s); n.delete(id); return n; }); toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); }
  };

  if (files.isLoading || tasks.isLoading) return <div className="mx-auto grid max-w-[640px] gap-2.5"><Skeleton className="h-16 rounded-[22px]" /><Skeleton className="h-36 rounded-[28px]" /><Skeleton className="h-44 rounded-[30px]" /></div>;

  return (
    <div className="mx-auto max-w-[640px] pb-6">
      <div className="flex items-center gap-3">
        <button type="button" aria-label="Your menu" onClick={() => setMenu(true)}
          className="m-press grid size-11 shrink-0 place-items-center rounded-full font-display text-[17px] font-black text-[#1a1a1f]" style={{ background: project.color }}>{clientName.slice(0, 1).toUpperCase()}</button>
        <button type="button" onClick={() => mine.length > 1 && setSwitching(true)} className="min-w-0 flex-1 text-left">
          <span className="text-2 flex items-center gap-1 text-[13px] font-semibold"><span className="min-w-0 truncate">{[project.client_name, project.name].filter(Boolean).join(' · ')}</span>{mine.length > 1 && <ChevronDown className="size-3.5 shrink-0" />}</span>
          <span className="block truncate text-[17px] font-extrabold">Hi {firstName(profile?.full_name)}</span>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          <span className="relative">
            <RoundButton label={bellLabel} onClick={() => setBell(true)}>
              <PushBell className="size-5" strokeWidth={2.2} />
            </RoundButton>
            {alerts > 0 && <span className="absolute right-[10px] top-2 size-[9px] rounded-full border-2 border-[var(--fill)] bg-bad" />}
          </span>
          <span className="relative">
            <RoundButton label={chatUnread ? `Messages, ${chatUnread} unread` : 'Messages'} onClick={() => navigate(`/projects/${project.id}/messages`)}>
              <MessageCircle className="size-5" strokeWidth={2.2} />
            </RoundButton>
            {chatUnread > 0 && <span className="absolute right-[9px] top-2 size-[9px] rounded-full border-2 border-[var(--fill)] bg-bad" />}
          </span>
        </div>
      </div>

      <PushReminderCard className="mt-[18px]" />

      <Tracker project={project} sprints={sprints.data ?? []} tasks={tasks.data ?? []} />

      {toSwipe.length > 0 && (
        <div className="m-rise relative mt-2.5" style={{ animationDelay: '.08s' }}>
          <ReviewGlow />
          <button type="button" onClick={() => setDeck(true)}
            className="m-press relative block w-full overflow-hidden rounded-[30px] p-5 text-left shadow-[0_18px_50px_rgba(124,92,255,0.35)]"
            style={{ background: 'linear-gradient(150deg, #8f74ff, #5a3be6)' }}>
            <span aria-hidden className="absolute right-0.5 top-3.5 flex origin-top-right scale-[0.8]">
              {toSwipe.slice(0, 3).map((f, k) => {
                const u = f.storage_path ? urls.data?.get(f.storage_path) : undefined;
                return (
                  <span key={f.id} className="block h-[104px] w-[62px] overflow-hidden rounded-[14px] shadow-[0_10px_24px_rgba(0,0,0,0.3)]"
                    style={{ background: GRADS[(k + 4) % 6], rotate: `${[-10, 2, 12][k]}deg`, translate: `${[22, 6, -10][k]}px ${[6, 0, 8][k]}px` }}>
                    {u && (f.mime_type?.startsWith('image/') ? <img src={u} alt="" className="size-full object-cover" /> : <video src={`${u}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />)}
                  </span>
                );
              })}
            </span>
            <span className="relative block text-[13px] font-extrabold text-[#e4dcff]">Ready for you</span>
            <span className="m-display relative mt-1.5 block max-w-[190px] text-[32px] tracking-[-0.04em] text-white">Review {toSwipe.length} new {toSwipe.length === 1 ? 'clip' : 'clips'}</span>
            <span className="relative mt-2.5 block max-w-[230px] text-[14px] leading-snug text-[#e4dcff]">Swipe right if you love it, left if it won't work, up for changes.</span>
            <span className="relative mt-4 inline-flex h-11 items-center gap-2 rounded-full bg-white px-[18px] text-[15px] font-extrabold text-[#0b0b10]">Start reviewing <ArrowRight className="size-4" strokeWidth={2.6} /></span>
          </button>
        </div>
      )}
      {!toSwipe.length && !toOpen.length && (
        <div className="m-rise mt-2.5 flex items-center gap-3 rounded-[22px] bg-[var(--glass)] p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#0d2a20] text-mint">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          </span>
          <span><span className="block font-extrabold">You're all caught up</span><span className="text-2 block text-[13px]">New work shows up here the moment it's ready.</span></span>
        </div>
      )}
      {toOpen.map((f, i) => (
        <Link key={f.id} to={`/projects/${project.id}/files/${f.id}`} className="m-rise m-press mt-2.5 flex items-center gap-3 rounded-[22px] bg-white py-3.5 pl-4 pr-3.5 text-[#0b0b10]" style={{ animationDelay: `${0.1 + i * 0.04}s` }}>
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#efeaff] text-[#4b2fd6]"><FileText className="size-[18px]" /></span>
          <span className="min-w-0 flex-1"><span className="block truncate font-extrabold">{f.title}</span><span className="block text-[13px] text-[#6e6e76]">{f.version > 1 ? `v${f.version} · ` : ''}Waiting for your review</span></span>
          <span className="flex h-9 items-center rounded-full bg-[#0b0b10] px-4 text-[13px] font-extrabold text-white">Review</span>
        </Link>
      ))}

      {dueInvoices.length > 0 && (
        <Link to={dueInvoices.length === 1 ? `/invoices?invoice=${dueInvoices[0].id}` : '/invoices'} className="m-rise m-press mt-2.5 flex items-center gap-3 rounded-[22px] bg-[var(--glass)] py-3.5 pl-4 pr-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#2a1f08] text-[#ffc46b]"><Receipt className="size-[18px]" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-extrabold">{dueInvoices.length === 1 ? `Invoice ${dueInvoices[0].number}` : `${dueInvoices.length} invoices to pay`}</span>
            <span className="text-2 block truncate text-[13px]">
              {dueInvoices.length === 1 ? [money(dueInvoices[0].currency, dueInvoices[0].total), dueInvoices[0].due_on ? `due ${format(parseISO(dueInvoices[0].due_on), 'EEE d MMM')}` : 'due now'].join(' · ') : 'Tap to see them'}
            </span>
          </span>
          <span className="flex h-9 items-center rounded-full bg-white px-4 text-[13px] font-extrabold text-[#0b0b10]">Pay</span>
        </Link>
      )}

      {needs.length > 0 && (
        <>
          <SectionTitle right={left ? `${left} left` : 'All done'}>We need from you</SectionTitle>
          <div className="grid gap-1.5">
            {needs.map((t, i) => {
              const d = sent.has(t.id);
              return (
                <div key={t.id} className={clsx('m-rise flex items-center gap-3 rounded-[22px] py-3.5 pl-4 pr-3.5 transition-colors duration-300', d ? 'bg-[#0b0b10] text-[#6e6e76]' : 'bg-white text-[#0b0b10]')}
                  style={{ animationDelay: `${0.12 + i * 0.04}s` }}>
                  <span className="min-w-0 flex-1">
                    <span className={clsx('block font-extrabold leading-tight', d && 'line-through')}>{t.title}</span>
                    <span className="mt-1 block text-[13px] leading-tight opacity-60">{d ? 'Done · the team has it' : t.description?.split('\n')[0] || (t.due_on ? `By ${format(parseISO(t.due_on), 'EEE d MMM')}` : 'When you can')}</span>
                  </span>
                  <button type="button" disabled={d} onClick={() => void done(t.id)}
                    className={clsx('m-press h-9 shrink-0 rounded-full px-3.5 text-[13px] font-extrabold', d ? 'bg-[#0d2a20] text-mint' : 'bg-[#0b0b10] text-white')}>{d ? 'Done' : 'Mark done'}</button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {next.length > 0 && (
        <>
          <SectionTitle right={<Link to={`/projects/${project.id}/board?view=calendar`} className="font-bold text-iris-soft">Calendar</Link>}>Posting next</SectionTitle>
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            {next.map((p, i) => {
              const f = p.file_id ? fileOf.get(p.file_id) : undefined;
              const u = f?.storage_path ? urls.data?.get(f.storage_path) : undefined;
              return (
                <div key={p.id} className="m-rise w-[150px] flex-none overflow-hidden rounded-[22px] bg-[var(--glass)]" style={{ animationDelay: `${0.2 + i * 0.05}s` }}>
                  <div className="relative h-[120px]" style={{ background: GRADS[p.id % 6] }}>
                    {u && (f?.mime_type?.startsWith('image/') ? <img src={u} alt="" className="size-full object-cover" /> : <video src={`${u}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />)}
                    <span className="absolute left-2.5 top-2.5 flex h-6 items-center rounded-full bg-black/45 px-2.5 text-[11px] font-extrabold text-white">{format(new Date(p.scheduled_at!), 'EEE · h a')}</span>
                  </div>
                  <div className="px-3 pb-3 pt-2.5"><span className="line-clamp-2 text-[14px] font-bold leading-snug">{p.title}</span><span className="text-3 text-[12px] font-semibold">{platformMeta(p.platform).label}</span></div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {approved.length > 0 && (
        <>
          <SectionTitle right={`${approved.length} ${approved.length === 1 ? 'file' : 'files'}`}>Approved</SectionTitle>
          <div className="grid grid-cols-3 gap-1 overflow-hidden rounded-[22px]">
            {approved.map((f, i) => {
              const u = urls.data?.get(f.storage_path!);
              return (
                <Link key={f.id} to={`/projects/${project.id}/files/${f.id}`} aria-label={f.title} className="m-pop relative block aspect-[9/16] overflow-hidden" style={{ background: GRADS[i % 6], animationDelay: `${0.25 + i * 0.03}s` }}>
                  {u && (f.mime_type?.startsWith('image/') ? <img src={u} alt="" className="size-full object-cover" /> : <video src={`${u}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />)}
                  <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-mint">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  </span>
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/60 to-transparent px-2 pb-2 pt-6 text-[11px] font-extrabold text-white">{f.title}</span>
                </Link>
              );
            })}
          </div>
        </>
      )}

      <div className="mt-6 flex justify-center"><Link to={`/projects/${project.id}/files`} className="text-[14px] font-bold text-iris-soft">See all files</Link></div>

      <SwipeDeck open={deck} items={deckItems(toSwipe, urls.data, project)} who={firstName(profile?.full_name)} team="the team"
        onClose={() => { setDeck(false); refresh(project.id); }}
        onDecide={(it, d, note) => reviewFile(it.id, d === 'changes' ? 'changes_requested' : d, note)} />
      <ProjectSwitcher open={switching} onClose={() => setSwitching(false)} mine={mine} current={project.id} tab="overview" />
      <ClientMenu open={menu} onClose={() => setMenu(false)} projectId={project.id} onSwitch={mine.length > 1 ? () => setSwitching(true) : undefined} />
      <NotificationsPanel open={bell} onClose={() => setBell(false)} />
      {welcome.show && <Welcome project={project} onDone={welcome.done} />}
    </div>
  );
}

/** Where the work is: the current phase (sprint) and a bar per phase. */
function Tracker({ project, sprints, tasks }: { project: ProjectWithTeam; sprints: { id: number; name: string; status: string; goal: string | null }[]; tasks: { sprint_id: number | null; status: string }[] }) {
  const prog = progressOf(tasks);
  const cur = sprints.find((s) => s.status === 'active') ?? sprints.find((s) => s.status === 'planned') ?? sprints.at(-1);
  const at = cur ? sprints.indexOf(cur) : -1;
  const win = sprints.length > 5 ? sprints.slice(Math.max(0, Math.min(at - 2, sprints.length - 5)), Math.max(0, Math.min(at - 2, sprints.length - 5)) + 5) : sprints;
  const track = win.length ? win.map((s) => {
    const p = progressOf(tasks.filter((t) => t.sprint_id === s.id));
    const share = s.status === 'done' ? 1 : s.status === 'active' ? Math.max(0.08, p.ratio) : 0;
    return { k: s.id, label: s.name, share, c: s.status === 'done' ? '#34d3a0' : '#7c5cff', on: s.id === cur?.id };
  }) : [{ k: 0, label: 'Overall', share: prog.ratio, c: '#7c5cff', on: true }];
  const title = cur && cur.status !== 'done' ? cur.name : projectStatusMeta(project.status).label;
  const kicker = cur?.status === 'active' ? 'Now' : cur?.status === 'planned' ? 'Next' : null;
  const sub = cur?.goal || (prog.total ? `${prog.done} of ${prog.total} steps done` : 'The team is planning the work.');
  return (
    <Link to={`/projects/${project.id}/board`} className="m-rise m-press mt-[18px] block rounded-[28px] bg-[var(--glass)] p-[18px]" style={{ animationDelay: '.04s' }}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="m-display min-w-0 truncate text-[22px] tracking-[-0.03em]">{title}</span>
        {sprints.length > 0 && at >= 0 && <span className="text-2 shrink-0 text-[13px] font-semibold">{[kicker, `${at + 1} of ${sprints.length}`].filter(Boolean).join(' · ')}</span>}
      </div>
      <div className="text-2 mt-1 line-clamp-2 text-[14px]">{sub}</div>
      <div className="mt-4 grid gap-1" style={{ gridTemplateColumns: `repeat(${track.length}, minmax(0, 1fr))` }}>
        {track.map((t, i) => (
          <div key={t.k} className="min-w-0">
            <div className="h-1.5 overflow-hidden rounded-full bg-[#26262b]">
              <motion.div className="h-full rounded-full" style={{ background: t.c }} initial={{ width: 0 }} animate={{ width: `${Math.round(t.share * 100)}%` }}
                transition={{ type: 'spring', stiffness: 60, damping: 16, delay: 0.2 + i * 0.08 }} />
            </div>
            <div className={clsx('mt-1.5 truncate text-[11px] font-bold', t.on ? 'text-white' : t.share >= 1 ? 'text-[#9a9aa3]' : 'text-[#6e6e76]')}>{t.label}</div>
          </div>
        ))}
      </div>
    </Link>
  );
}
