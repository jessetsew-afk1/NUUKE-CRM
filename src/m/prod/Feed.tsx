/**
 * "From clients": what clients decided on the files of the projects I work on, newest first.
 * Approvals open a small celebration; changes open the file with its notes. Each piece has a
 * classic face too (glass rows and the kit's Sheet), worn whenever the phone look is off.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, isToday, isYesterday } from 'date-fns';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { Check, PenLine, X } from 'lucide-react';
import { must, supabase } from '@/lib/supabase';
import type { ProjectFile } from '@/lib/types';
import { useProjects } from '@/data/projects';
import { useProjectFileUrls } from '@/data/work';
import { ago, firstName } from '@/lib/format';
import { usePeopleMap } from '@/projects/bits';
import { AgentAvatar } from '@/shell/AgentAvatar';
import { Button, Sheet, toneColor, useMidnight } from '@/ui/kit';
import { Initial } from '@/m/ui';
import { BackButton, Burst, Layer } from '@/m/sheet';

export type FeedFile = Pick<ProjectFile, 'id' | 'project_id' | 'title' | 'version' | 'review_status' | 'review_note' | 'reviewed_by' | 'reviewed_at' | 'mime_type' | 'storage_path'> & { task_id: number | null };

export function useClientFeed(enabled = true) {
  return useQuery({
    queryKey: ['client-feed'],
    enabled,
    refetchInterval: 60_000,
    queryFn: async () => must(await supabase.from('project_files')
      .select('id, project_id, title, version, review_status, review_note, reviewed_by, reviewed_at, mime_type, storage_path, task_id')
      .not('reviewed_at', 'is', null).in('review_status', ['approved', 'changes_requested', 'rejected'])
      .order('reviewed_at', { ascending: false }).limit(40)) as unknown as FeedFile[],
  });
}

const VERB = { approved: 'approved', changes_requested: 'asked for changes on', rejected: 'marked not usable:' } as Record<string, string>;
const BADGE = { approved: '#34d3a0', changes_requested: '#ff453a', rejected: '#ff453a' } as Record<string, string>;
const when = (iso: string) => {
  const d = new Date(iso);
  return isToday(d) ? format(d, 'h:mm') : isYesterday(d) ? 'Yesterday' : format(d, 'd MMM');
};

export function useFeedRows(files: FeedFile[] | undefined) {
  const people = usePeopleMap();
  const projects = useProjects();
  return useMemo(() => {
    const byId = new Map((projects.data ?? []).map((p) => [p.id, p]));
    return (files ?? []).map((f) => {
      const who = f.reviewed_by ? people.get(f.reviewed_by)?.full_name ?? 'The client' : 'The client';
      const p = byId.get(f.project_id);
      return { f, who, person: f.reviewed_by ? people.get(f.reviewed_by) : undefined, first: firstName(who) || 'The client', project: p?.client_name || p?.name || 'Project' };
    });
  }, [files, people, projects.data]);
}
export type FeedRow = ReturnType<typeof useFeedRows>[number];

/** What clients said in the last two days: the part Today shows. */
export const recentRows = (rows: FeedRow[]) => rows.filter((r) => r.f.reviewed_at && Date.now() - Date.parse(r.f.reviewed_at) < 48 * 3600_000);

export function FeedItem({ r, i, onOpen }: { r: FeedRow; i: number; onOpen: () => void }) {
  if (!useMidnight()) return <ClassicFeedItem r={r} i={i} onOpen={onOpen} />;
  const fresh = !!r.f.reviewed_at && Date.now() - Date.parse(r.f.reviewed_at) < 36 * 3600_000;
  const white = fresh && r.f.review_status !== 'rejected';
  return (
    <button type="button" onClick={onOpen}
      className={clsx('m-rise m-press flex w-full gap-3.5 rounded-[24px] p-4 text-left', white ? 'bg-white text-[#0b0b10]' : 'bg-[var(--glass)]')}
      style={{ animationDelay: `${Math.min(i, 8) * 0.05}s` }}>
      <span className="relative shrink-0 self-start">
        <Initial name={r.who} size={44} />
        <span className="absolute -bottom-0.5 -right-0.5 size-[15px] rounded-full border-[2.5px]"
          style={{ background: BADGE[r.f.review_status] ?? '#7c5cff', borderColor: white ? '#fff' : 'var(--glass)' }} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-extrabold leading-[1.3]">{r.first} {VERB[r.f.review_status] ?? 'reviewed'} {r.f.title}</span>
        <span className="mt-1 block text-[13px] leading-[1.3] opacity-65">{[r.project, r.f.review_note ? `\u201c${r.f.review_note}\u201d` : r.f.version > 1 ? `v${r.f.version}` : null].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="shrink-0 text-[12px] font-bold opacity-55">{r.f.reviewed_at ? when(r.f.reviewed_at) : ''}</span>
    </button>
  );
}

/** The whole feed, full screen, plus the approval moment. */
export function FeedLayer({ open, onClose, rows }: { open: boolean; onClose: () => void; rows: FeedRow[] }) {
  const navigate = useNavigate();
  const midnight = useMidnight();
  const [loved, setLoved] = useState<FeedRow | null>(null);
  const today = rows.filter((r) => r.f.reviewed_at && isToday(new Date(r.f.reviewed_at))).length;
  const openRow = (r: FeedRow) => {
    if (r.f.review_status === 'approved') setLoved(r);
    else { onClose(); navigate(`/projects/${r.f.project_id}/files/${r.f.id}`); }
  };
  if (!midnight) {
    return (
      <>
        <Sheet open={open && !loved} onClose={onClose} width={560} title="From clients">
          <p className="text-2 -mt-1 mb-3 text-[13.5px]">{today ? `Today · ${today} update${today === 1 ? '' : 's'}` : 'Nothing new today'}</p>
          <div className="-mx-2 space-y-0.5">
            {rows.map((r, i) => <ClassicFeedItem key={r.f.id} r={r} i={i} onOpen={() => openRow(r)} />)}
          </div>
          {!rows.length && <p className="text-3 py-8 text-center text-[13.5px]">When a client approves something or asks for changes, it shows up here.</p>}
        </Sheet>
        <Loved r={loved} onClose={() => setLoved(null)} />
      </>
    );
  }
  return (
    <>
      <Layer open={open && !loved} onClose={onClose} label="From clients" z={74}>
        <div className="mx-auto h-full max-w-[560px] overflow-y-auto px-4" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}>
          <BackButton onClick={onClose} label="Back to Today" />
          <h1 className="m-display mx-1 mt-5 text-[42px]">From clients</h1>
          <p className="mx-1 mb-4 mt-1 font-semibold text-[#9a9aa3]">{today ? `Today · ${today} update${today === 1 ? '' : 's'}` : 'Nothing new today'}</p>
          <div className="grid gap-2">
            {rows.map((r, i) => <FeedItem key={r.f.id} r={r} i={i} onOpen={() => openRow(r)} />)}
            {!rows.length && <p className="rounded-[24px] bg-[#121215] px-5 py-8 text-center text-[#9a9aa3]">When a client approves something or asks for changes, it shows up here.</p>}
          </div>
        </div>
      </Layer>
      <Loved r={loved} onClose={() => setLoved(null)} />
    </>
  );
}

export function Loved({ r, onClose }: { r: FeedRow | null; onClose: () => void }) {
  const urls = useProjectFileUrls([r?.f.storage_path]);
  const url = r?.f.storage_path ? urls.data?.get(r.f.storage_path) : undefined;
  const midnight = useMidnight();
  if (!midnight) return <ClassicLoved r={r} url={url ?? undefined} onClose={onClose} />;
  return (
    <Layer open={!!r} onClose={onClose} label="Approved" z={76}>
      {r && (
        <div className="mx-auto flex min-h-full max-w-[480px] flex-col items-center px-6 text-center" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 24px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
          <div className="relative flex flex-1 flex-col items-center justify-center">
            <Burst />
            <div className="m-pop relative h-[230px] w-[150px] -rotate-[4deg] overflow-visible rounded-[24px] shadow-[0_30px_60px_rgba(255,92,138,0.35)]"
              style={{ background: 'linear-gradient(160deg, #ffb36b, #ff5c8a 55%, #7c5cff)' }}>
              {url && (r.f.mime_type?.startsWith('image/')
                ? <img src={url} alt="" className="size-full rounded-[24px] object-cover" />
                : r.f.mime_type?.startsWith('video/') ? <video src={`${url}#t=0.5`} muted playsInline preload="metadata" className="size-full rounded-[24px] object-cover" /> : null)}
              <span className="absolute bottom-3 left-3 right-3 truncate text-left text-[13px] font-extrabold text-white drop-shadow">{r.f.title}</span>
              <span className="absolute -right-3.5 -top-3.5 grid size-[46px] place-items-center rounded-full border-4 border-black bg-mint">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </span>
            </div>
            <h1 className="m-rise m-display mt-9 text-[40px]" style={{ animationDelay: '.12s' }}>{r.first} loved it.</h1>
            <p className="m-rise mt-2 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.18s' }}>
              {r.f.title} is approved{r.f.task_id ? ' and its task is done' : ''}.
            </p>
            {r.f.review_note && <p className="m-rise mt-4 rounded-[18px] bg-[#121215] px-4 py-3 text-[15px] leading-snug" style={{ animationDelay: '.24s' }}>{`\u201c${r.f.review_note}\u201d`}</p>}
          </div>
          <button type="button" onClick={onClose} className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Nice</button>
        </div>
      )}
    </Layer>
  );
}

/* ------------------------------------------------------------------ the classic faces */
const ICON = { approved: <Check className="size-3" strokeWidth={3.4} />, changes_requested: <PenLine className="size-2.5" strokeWidth={3} />, rejected: <X className="size-3" strokeWidth={3.4} /> } as Record<string, React.ReactNode>;

/** A feed row in the glass CRM: who, what they decided, their note, and when. */
function ClassicFeedItem({ r, i, onOpen }: { r: FeedRow; i: number; onOpen: () => void }) {
  const ok = r.f.review_status === 'approved';
  return (
    <motion.button type="button" onClick={onOpen} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.03 }}
      className="flex w-full items-start gap-3 rounded-2xl px-2 py-2.5 text-left transition-colors hover:bg-[var(--fill)]">
      <span className="relative shrink-0">
        {r.person ? <AgentAvatar who={r.person} size={36} /> : <Initial name={r.who} size={36} />}
        <span className="absolute -bottom-1 -right-1 grid size-[18px] place-items-center rounded-full text-white ring-2 ring-[var(--canvas)]"
          style={{ background: ok ? toneColor.good : toneColor.bad }}>{ICON[r.f.review_status] ?? ICON.approved}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] leading-snug"><b className="font-bold">{r.first}</b> {VERB[r.f.review_status] ?? 'reviewed'} <b className="font-bold">{r.f.title}</b></span>
        {r.f.review_note && <span className="text-2 mt-0.5 line-clamp-2 block text-[13px] leading-snug">{`\u201c${r.f.review_note}\u201d`}</span>}
        <span className="text-3 mt-0.5 block truncate text-[12px]">{[r.project, r.f.version > 1 ? `v${r.f.version}` : null, r.f.reviewed_at ? ago(r.f.reviewed_at) : null].filter(Boolean).join(' · ')}</span>
      </span>
    </motion.button>
  );
}

/** The approval moment in the glass CRM: the file, a burst, and the client's words. */
function ClassicLoved({ r, url, onClose }: { r: FeedRow | null; url?: string; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <Sheet open={!!r} onClose={onClose} width={460}
      footer={r && (
        <>
          <Button variant="ghost" onClick={() => { onClose(); navigate(`/projects/${r.f.project_id}/files/${r.f.id}`); }}>Open the file</Button>
          <Button variant="primary" onClick={onClose}>Nice</Button>
        </>
      )}>
      {r && (
        <div className="relative flex flex-col items-center px-2 pb-2 pt-6 text-center">
          <Burst />
          <motion.div initial={{ scale: 0.85, rotate: 0, opacity: 0 }} animate={{ scale: 1, rotate: -4, opacity: 1 }} transition={{ type: 'spring', stiffness: 320, damping: 20 }}
            className="relative h-[200px] w-[132px] rounded-[22px] shadow-[0_24px_50px_-12px_rgba(255,92,138,0.45)]"
            style={{ background: 'linear-gradient(160deg, #ffb36b, #ff5c8a 55%, #7c5cff)' }}>
            {url && (r.f.mime_type?.startsWith('image/')
              ? <img src={url} alt="" className="size-full rounded-[22px] object-cover" />
              : r.f.mime_type?.startsWith('video/') ? <video src={`${url}#t=0.5`} muted playsInline preload="metadata" className="size-full rounded-[22px] object-cover" /> : null)}
            <span className="absolute -right-3 -top-3 grid size-10 place-items-center rounded-full bg-ok text-white ring-4 ring-[var(--canvas)]"><Check className="size-5" strokeWidth={3} /></span>
          </motion.div>
          <h2 className="mt-7 text-[26px] font-extrabold leading-tight">{r.first} loved it.</h2>
          <p className="text-2 mt-1 text-[14px]">{r.f.title} is approved{r.f.task_id ? ' and its task is done' : ''}.</p>
          {r.f.review_note && <p className="fill mt-4 w-full rounded-2xl p-4 text-[14px] leading-snug">{`\u201c${r.f.review_note}\u201d`}</p>}
        </div>
      )}
    </Sheet>
  );
}
