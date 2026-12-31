/**
 * The client's home in their project: one screen, the things that need them first.
 * Review new clips with a swipe, tick off what we asked them for, see what posts next,
 * and message the team. Everything else (all files) is one tap away.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { format, parseISO } from 'date-fns';
import { Check, ChevronRight, FileText, MessagesSquare, Play, Share, Sparkles } from 'lucide-react';
import { useAuth } from '@/app/auth';
import {
  clientTaskStatus, latestVersions, platformMeta, useFiles, usePosts, useProjectRefresh, useTasks, useUnread, type ProjectWithTeam,
} from '@/data/projects';
import { reviewFile, useProjectFileUrls } from '@/data/work';
import { firstName } from '@/lib/format';
import { Button, Panel, Pill } from '@/ui/kit';
import { SwipeReview, type SwipeItem } from '@/ui/SwipeReview';
import { useToast } from '@/ui/toast';
import { isNativeApp, PushToggle } from '@/app/push';

const isMedia = (m?: string | null) => !!m && (m.startsWith('video/') || m.startsWith('image/'));

export function ClientHome({ project }: { project: ProjectWithTeam }) {
  const { profile } = useAuth();
  const files = useFiles(project.id);
  const tasks = useTasks(project.id);
  const posts = usePosts(project.id);
  const unread = useUnread();
  const refresh = useProjectRefresh();
  const toast = useToast();
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  const groups = useMemo(() => latestVersions(files.data ?? []), [files.data]);
  const pending = groups.map((g) => g.latest).filter((f) => f.review_status === 'pending' && f.client_visible && !f.from_client);
  const toSwipe = pending.filter((f) => isMedia(f.mime_type) && f.storage_path);
  const toOpen = pending.filter((f) => !toSwipe.includes(f));
  const approved = groups.map((g) => g.latest).filter((f) => f.review_status === 'approved' && isMedia(f.mime_type) && f.storage_path).slice(0, 8);
  const urls = useProjectFileUrls([...toSwipe, ...approved].map((f) => f.storage_path));
  const mine = (tasks.data ?? []).filter((t) => t.client_visible && t.status !== 'done' && ((t as { side?: string }).side === 'client' || (t as { side?: string }).side === 'both'))
    .sort((a, b) => (a.due_on ?? '9').localeCompare(b.due_on ?? '9'));
  const next = (posts.data ?? []).filter((p) => p.client_visible && p.scheduled_at && p.status !== 'posted' && Date.parse(p.scheduled_at) > Date.now() - 86_400_000).slice(0, 5);
  const chatUnread = Number(unread.data?.find((u) => u.project_id === project.id)?.unread ?? 0);

  const items: SwipeItem[] = toSwipe.map((f) => ({
    id: f.id, url: urls.data?.get(f.storage_path!), title: f.title, subtitle: f.version > 1 ? `New version (v${f.version})` : undefined, image: f.mime_type?.startsWith('image/'),
  }));

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <div className="text-3 text-[13px] font-bold">{format(new Date(), 'EEEE d MMMM')}</div>
        <h2 className="text-[26px] font-extrabold leading-tight">Hi {firstName(profile?.full_name)} 👋</h2>
      </div>

      {/* The one thing to do */}
      {toSwipe.length > 0 ? (
        <button type="button" onClick={() => setReviewing(true)}
          className="flex w-full items-center gap-4 rounded-[26px] bg-[linear-gradient(135deg,#7C5CFF,#5AB8FF)] p-5 text-left text-white shadow-[0_18px_40px_-18px_rgba(124,92,255,.9)] transition active:scale-[0.99]">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-white/20"><Play className="size-7 fill-white" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[20px] font-extrabold">Review {toSwipe.length} new {toSwipe.length === 1 ? 'clip' : 'clips'}</span>
            <span className="block text-[13px] opacity-90">Swipe right if you love it, left if it won't work, up for changes</span>
          </span>
          <ChevronRight className="size-6 shrink-0" />
        </button>
      ) : (
        <Panel className="flex items-center gap-3 !p-4">
          <span className="grid size-10 place-items-center rounded-full bg-ok/15 text-ok"><Check className="size-5" /></span>
          <div><div className="text-[15px] font-extrabold">You're all caught up</div><div className="text-3 text-[13px]">New clips show up here the moment they're ready.</div></div>
        </Panel>
      )}

      {toOpen.length > 0 && (
        <Section title="Also waiting for your review">
          {toOpen.map((f) => (
            <Link key={f.id} to={`/projects/${project.id}/files/${f.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--fill)]">
              <FileText className="size-5 text-iris" /><span className="min-w-0 flex-1 truncate text-[15px] font-bold">{f.title}</span>
              <Pill tone="warn">Review</Pill><ChevronRight className="text-3 size-4" />
            </Link>
          ))}
        </Section>
      )}

      {mine.length > 0 && (
        <Section title="We need from you">
          {mine.map((t) => (
            <div key={t.id} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold">{t.title}</span>
                {t.due_on && <span className="text-3 block text-[12.5px]">By {format(parseISO(t.due_on), 'EEE d MMM')}</span>}
              </span>
              <Button size="sm" variant="success" loading={busy === t.id} icon={<Check className="size-3.5" />} onClick={async () => {
                setBusy(t.id);
                try { await clientTaskStatus(t.id, 'done'); await refresh(project.id); toast({ title: 'Thanks! The team has been told.', tone: 'success' }); }
                catch (e) { toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); }
                finally { setBusy(null); }
              }}>Done</Button>
            </div>
          ))}
        </Section>
      )}

      <Link to={`/projects/${project.id}/messages`} className="glass flex items-center gap-3 rounded-[22px] p-4 transition active:scale-[0.99]">
        <span className="grid size-10 place-items-center rounded-2xl bg-iris/15 text-iris"><MessagesSquare className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-extrabold">Message the team</span>
          <span className="text-3 block text-[12.5px]">Questions, ideas, feedback. We reply fast.</span>
        </span>
        {chatUnread > 0 && <span className="grid min-w-[22px] place-items-center rounded-full bg-bad px-1.5 text-[12px] font-bold leading-[22px] text-white">{chatUnread}</span>}
        <ChevronRight className="text-3 size-5" />
      </Link>

      {next.length > 0 && (
        <Section title="Posting next">
          {next.map((p) => (
            <div key={p.id} className="flex items-center gap-3 px-4 py-3">
              <span className="size-2.5 rounded-full" style={{ background: platformMeta(p.platform).color }} />
              <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{p.title}</span>
              <span className="text-2 text-[13px]">{platformMeta(p.platform).label} · {format(parseISO(p.scheduled_at!), 'EEE d MMM')}</span>
            </div>
          ))}
        </Section>
      )}

      {approved.length > 0 && (
        <div>
          <h3 className="mb-2 px-1 text-[15px] font-extrabold">Approved</h3>
          <div className="grid grid-cols-4 gap-2">
            {approved.map((f) => (
              <Link key={f.id} to={`/projects/${project.id}/files/${f.id}`} className="block aspect-[9/16] overflow-hidden rounded-xl bg-black">
                {urls.data?.get(f.storage_path!) && (f.mime_type?.startsWith('image/')
                  ? <img src={urls.data.get(f.storage_path!) ?? undefined} alt={f.title} className="size-full object-cover" />
                  : <video src={`${urls.data.get(f.storage_path!)}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />)}
              </Link>
            ))}
          </div>
        </div>
      )}

      <GetTheApp />
      <div className="flex justify-center pb-4">
        <Link to={`/projects/${project.id}/files`} className="text-iris text-[14px] font-bold">See all files</Link>
      </div>

      <AnimatePresence>
        {reviewing && (
          <SwipeReview key="review" items={items} changesTo="the team" onClose={() => { setReviewing(false); void refresh(project.id); }}
            doneBody="Thank you! The team has your notes and gets to work on them straight away."
            onDecide={(it, d, note) => reviewFile(it.id, d === 'changes' ? 'changes_requested' : d, note)} />
        )}
      </AnimatePresence>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 px-1 text-[15px] font-extrabold">{title}</h3>
      <div className="glass divide-y divide-[var(--fill-2)] overflow-hidden rounded-[22px]">{children}</div>
    </div>
  );
}

/** On an iPhone in Safari: how to put NUUKE on the home screen. Once installed: turn on notifications. */
function GetTheApp() {
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone);
  const ios = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (standalone || !ios || isNativeApp()) return <PushToggle variant="card" />;
  return (
    <Panel className="!p-4">
      <div className="flex items-center gap-2 text-[15px] font-extrabold"><Sparkles className="size-4 text-iris" />Get the NUUKE app</div>
      <p className="text-2 mt-1 text-[13.5px]">
        Tap <Share className="mx-0.5 inline size-4 -translate-y-0.5" /> <b>Share</b> at the bottom of Safari, then <b>Add to Home Screen</b>.
        Open NUUKE from your home screen and allow notifications, so you know the moment there’s something for you.
      </p>
    </Panel>
  );
}
