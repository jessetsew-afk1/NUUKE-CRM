/**
 * The client's Reviews tab in Midnight: the swipe deck for new clips, what else waits on them,
 * and every file as a tight gallery of rounded tiles. Sending the team a file is one button.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { ArrowRight, FileText, Film, Link2, UploadCloud } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useProjectRefresh, type ProjectWithTeam } from '@/data/projects';
import { reviewFile, useProjectFileUrls } from '@/data/work';
import type { ProjectFile } from '@/lib/types';
import { firstName } from '@/lib/format';
import { Skeleton } from '@/ui/kit';
import { UploadSheet } from '@/projects/Files';
import { BigTitle, Chips } from '@/m/ui';
import { RoundButton } from '@/m/sheet';
import { ReviewGlow, deckItems, useClientReviews } from './Home';
import { SwipeDeck } from './SwipeDeck';
import { isMedia } from './media';

type F = 'all' | 'waiting' | 'approved' | 'changes' | 'mine';
const BADGE: Record<string, [string, string]> = { pending: ['#ff453a', 'New'], approved: ['#34d3a0', 'Approved'], changes_requested: ['#ff9f0a', 'Changes'], rejected: ['#6e6e76', 'Not usable'] };

export function ClientReviews({ project }: { project: ProjectWithTeam }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const refresh = useProjectRefresh();
  const { files, groups, toSwipe, toOpen, pending } = useClientReviews(project);
  const [deck, setDeck] = useState(false);
  const [filter, setFilter] = useState<F>('all');
  const [upload, setUpload] = useState(false);
  const all = groups.map((g) => g.latest);
  const match = (f: ProjectFile, k: F) => k === 'all' || (k === 'waiting' ? f.review_status === 'pending' && !f.from_client
    : k === 'approved' ? f.review_status === 'approved' : k === 'changes' ? f.review_status === 'changes_requested' || f.review_status === 'rejected' : f.from_client);
  const shown = all.filter((f) => match(f, filter));
  const urls = useProjectFileUrls(useMemo(() => [...toSwipe, ...shown].filter((f) => isMedia(f.mime_type)).map((f) => f.storage_path), [toSwipe, shown]));
  const count = (k: F) => all.filter((f) => match(f, k)).length;

  return (
    <div className="mx-auto max-w-[760px] pb-6">
      <BigTitle sub={pending.length ? `${pending.length} waiting for you` : 'Nothing waiting for you'}
        right={<RoundButton label="Send the team a file" tone="white" onClick={() => setUpload(true)}><UploadCloud className="size-5" strokeWidth={2.3} /></RoundButton>}>Reviews</BigTitle>

      {files.isLoading ? <Skeleton className="h-44 rounded-[30px]" /> : (
        <>
          {toSwipe.length > 0 && (
            <div className="m-rise relative mb-2.5">
              <ReviewGlow />
              <button type="button" onClick={() => setDeck(true)} className="m-press relative flex w-full items-center gap-4 rounded-[30px] p-5 text-left text-white shadow-[0_18px_50px_rgba(124,92,255,0.35)]"
                style={{ background: 'linear-gradient(150deg, #8f74ff, #5a3be6)' }}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-extrabold text-[#e4dcff]">Ready for you</span>
                  <span className="m-display mt-1 block text-[28px] tracking-[-0.04em]">Review {toSwipe.length} new {toSwipe.length === 1 ? 'clip' : 'clips'}</span>
                </span>
                <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-[#0b0b10]"><ArrowRight className="size-5" strokeWidth={2.6} /></span>
              </button>
            </div>
          )}
          {toOpen.map((f) => (
            <button key={f.id} type="button" onClick={() => navigate(`/projects/${project.id}/files/${f.id}`)}
              className="m-rise m-press mb-2 flex w-full items-center gap-3 rounded-[22px] bg-white py-3.5 pl-4 pr-3.5 text-left text-[#0b0b10]">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#efeaff] text-[#4b2fd6]"><FileText className="size-[18px]" /></span>
              <span className="min-w-0 flex-1"><span className="block truncate font-extrabold">{f.title}</span><span className="block text-[13px] text-[#6e6e76]">Waiting for your review</span></span>
              <span className="flex h-9 items-center rounded-full bg-[#0b0b10] px-4 text-[13px] font-extrabold text-white">Open</span>
            </button>
          ))}

          <div className="mt-4">
            <Chips<F> label="Show" value={filter} onChange={setFilter} options={[
              { v: 'all', label: 'All', n: all.length }, { v: 'waiting', label: 'Waiting', n: count('waiting') }, { v: 'approved', label: 'Approved', n: count('approved') },
              { v: 'changes', label: 'Changes', n: count('changes') }, { v: 'mine', label: 'Sent by you', n: count('mine') },
            ]} />
          </div>
          {shown.length ? (
            <div className="mt-3 grid grid-cols-3 gap-1 overflow-hidden rounded-[22px] sm:grid-cols-4">
              {shown.map((f, i) => <Tile key={f.id} f={f} i={i} url={f.storage_path ? urls.data?.get(f.storage_path) ?? undefined : undefined} onOpen={() => navigate(`/projects/${project.id}/files/${f.id}`)} />)}
            </div>
          ) : (
            <p className="text-2 mt-3 rounded-[22px] bg-[var(--glass)] px-5 py-8 text-center text-[14px]">{filter === 'all' ? 'Designs, clips and documents the team shares with you appear here.' : 'Nothing here.'}</p>
          )}
        </>
      )}

      <SwipeDeck open={deck} items={deckItems(toSwipe, urls.data, project)} who={firstName(profile?.full_name)} team="the team"
        onClose={() => { setDeck(false); refresh(project.id); }}
        onDecide={(it, d, note) => reviewFile(it.id, d === 'changes' ? 'changes_requested' : d, note)} />
      <UploadSheet mode={upload ? 'file' : null} project={project} canEdit={false} isClient onClose={() => setUpload(false)}
        onDone={(id) => navigate(`/projects/${project.id}/files/${id}`)} />
    </div>
  );
}

/** What a tile's badge says: the client's view, or the team's ("With client", "Internal"). */
export function badgeFor(f: ProjectFile, team = false): [string, string] | undefined {
  if (f.from_client) return ['#5ab8ff', team ? 'From client' : 'From you'];
  if (team && !f.client_visible) return ['#9a9aa3', 'Internal'];
  if (team && f.review_status === 'pending') return ['#ff453a', 'With client'];
  return BADGE[f.review_status];
}

export function Tile({ f, i, url, onOpen, team }: { f: ProjectFile; i: number; url?: string; onOpen: () => void; team?: boolean }) {
  const badge = badgeFor(f, team);
  const Icon = f.external_url ? Link2 : f.mime_type?.startsWith('video/') ? Film : FileText;
  return (
    <button type="button" onClick={onOpen} aria-label={f.title}
      className="m-pop relative block aspect-[3/4] overflow-hidden bg-[#121215] text-left" style={{ animationDelay: `${Math.min(i, 12) * 0.025}s` }}>
      {url ? (f.mime_type?.startsWith('image/') ? <img src={url} alt="" className="size-full object-cover" loading="lazy" />
        : <video src={`${url}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />)
        : <span className="grid size-full place-items-center text-iris-soft"><Icon className="size-8" strokeWidth={1.8} /></span>}
      {badge && (
        <span className={clsx('absolute left-1.5 top-1.5 flex h-5 items-center gap-1 rounded-full bg-black/55 pl-1.5 pr-2 text-[10px] font-extrabold text-white backdrop-blur-md')}>
          <span className={clsx('size-1.5 rounded-full', f.review_status === 'pending' && !f.from_client && 'animate-pulse')} style={{ background: badge[0] }} />{badge[1]}
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-2 pt-7">
        <span className="line-clamp-2 text-[11px] font-extrabold leading-tight text-white">{f.title}</span>
        {f.version > 1 && <span className="text-[10px] font-bold text-white/70">v{f.version}</span>}
      </span>
    </button>
  );
}
