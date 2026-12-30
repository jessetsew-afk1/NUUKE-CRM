/**
 * "From clients": what clients decided on the files of the projects I work on, newest first.
 * Approvals open a small celebration; changes open the file with its notes.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, isToday, isYesterday } from 'date-fns';
import clsx from 'clsx';
import { must, supabase } from '@/lib/supabase';
import type { ProjectFile } from '@/lib/types';
import { useProjects } from '@/data/projects';
import { useProjectFileUrls } from '@/data/work';
import { firstName } from '@/lib/format';
import { usePeopleMap } from '@/projects/bits';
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
      return { f, who, first: firstName(who) || 'The client', project: p?.client_name || p?.name || 'Project' };
    });
  }, [files, people, projects.data]);
}
export type FeedRow = ReturnType<typeof useFeedRows>[number];

export function FeedItem({ r, i, onOpen }: { r: FeedRow; i: number; onOpen: () => void }) {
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
  const [loved, setLoved] = useState<FeedRow | null>(null);
  const today = rows.filter((r) => r.f.reviewed_at && isToday(new Date(r.f.reviewed_at))).length;
  const openRow = (r: FeedRow) => {
    if (r.f.review_status === 'approved') setLoved(r);
    else { onClose(); navigate(`/projects/${r.f.project_id}/files/${r.f.id}`); }
  };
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
