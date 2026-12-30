/**
 * A project's files for the team in Midnight: what the client said lately, then every
 * deliverable as a tight gallery with its state. Upload or add a link from the top.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Link2, UploadCloud } from 'lucide-react';
import { latestVersions, useFiles, type ProjectWithTeam } from '@/data/projects';
import { useProjectFileUrls } from '@/data/work';
import type { ProjectFile } from '@/lib/types';
import { Skeleton } from '@/ui/kit';
import { UploadSheet } from '@/projects/Files';
import { Chips, SectionTitle } from '@/m/ui';
import { RoundButton } from '@/m/sheet';
import { Tile } from '@/m/client/Reviews';
import { isMedia } from '@/m/client/media';
import { FeedItem, Loved, useClientFeed, useFeedRows, type FeedRow } from './Feed';

type F = 'all' | 'waiting' | 'changes' | 'approved' | 'client' | 'internal';
const match = (f: ProjectFile, k: F) => k === 'all' || (k === 'waiting' ? f.review_status === 'pending'
  : k === 'changes' ? f.review_status === 'changes_requested' || f.review_status === 'rejected'
    : k === 'approved' ? f.review_status === 'approved' : k === 'client' ? f.from_client : !f.client_visible);

export function MidnightFiles({ project }: { project: ProjectWithTeam }) {
  const files = useFiles(project.id);
  const navigate = useNavigate();
  const feed = useClientFeed();
  const rows = useFeedRows(useMemo(() => (feed.data ?? []).filter((f) => f.project_id === project.id).slice(0, 3), [feed.data, project.id]));
  const [filter, setFilter] = useState<F>('all');
  const [upload, setUpload] = useState<'file' | 'link' | null>(null);
  const [loved, setLoved] = useState<FeedRow | null>(null);
  const all = useMemo(() => latestVersions(files.data ?? []).map((g) => g.latest), [files.data]);
  const shown = all.filter((f) => match(f, filter));
  const urls = useProjectFileUrls(shown.filter((f) => isMedia(f.mime_type)).map((f) => f.storage_path));
  const n = (k: F) => all.filter((f) => match(f, k)).length;

  return (
    <div className="pb-4">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 [&>div]:mr-0 [&>div]:pr-1">
          <Chips<F> label="Show" value={filter} onChange={setFilter} options={[
            { v: 'all', label: 'All', n: all.length }, { v: 'waiting', label: 'With client', n: n('waiting') }, { v: 'changes', label: 'Changes', n: n('changes') },
            { v: 'approved', label: 'Approved', n: n('approved') }, { v: 'client', label: 'From client', n: n('client') }, { v: 'internal', label: 'Internal', n: n('internal') },
          ]} />
        </div>
        <RoundButton label="Add a link" onClick={() => setUpload('link')}><Link2 className="size-[18px]" /></RoundButton>
        <RoundButton label="Upload a file" tone="white" onClick={() => setUpload('file')}><UploadCloud className="size-5" strokeWidth={2.3} /></RoundButton>
      </div>

      {rows.length > 0 && filter === 'all' && (
        <>
          <SectionTitle>From the client</SectionTitle>
          <div className="grid gap-2">
            {rows.map((r, i) => <FeedItem key={r.f.id} r={r} i={i} onOpen={() => (r.f.review_status === 'approved' ? setLoved(r) : navigate(`/projects/${project.id}/files/${r.f.id}`))} />)}
          </div>
          <SectionTitle right={`${all.length}`}>Every file</SectionTitle>
        </>
      )}

      {files.isLoading ? <Skeleton className="mt-3 h-64 rounded-[22px]" /> : shown.length ? (
        <div className="mt-3 grid grid-cols-3 gap-1 overflow-hidden rounded-[22px] sm:grid-cols-4 lg:grid-cols-6">
          {shown.map((f, i) => <Tile key={f.id} f={f} i={i} team url={f.storage_path ? urls.data?.get(f.storage_path) ?? undefined : undefined} onOpen={() => navigate(`/projects/${project.id}/files/${f.id}`)} />)}
        </div>
      ) : (
        <p className="text-2 mt-3 rounded-[22px] bg-[var(--glass)] px-5 py-8 text-center text-[14px]">{filter === 'all' ? 'Upload designs, clips, documents or links, and share them with the client for review.' : 'Nothing here.'}</p>
      )}

      <UploadSheet mode={upload} project={project} canEdit isClient={false} onClose={() => setUpload(null)} onDone={(id) => navigate(`/projects/${project.id}/files/${id}`)} />
      <Loved r={loved} onClose={() => setLoved(null)} />
    </div>
  );
}
