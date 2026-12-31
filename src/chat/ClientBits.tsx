/**
 * The client's chat in the phone look (board C6): the team's stacked faces, role tags, the quick
 * replies, and a review card for a message that links a file waiting on the client.
 * Everything here only reads what the client can already see (their files, their project's team).
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { Users } from 'lucide-react';
import { latestVersions, useFiles, type ProjectWithTeam } from '@/data/projects';
import { useProjectFileUrls } from '@/data/work';
import type { Profile, ProjectFile } from '@/lib/types';
import { Initial, pastelOf } from '@/m/ui';

export const CLIENT_CHIPS = ['Looks great!', 'Can we talk?', 'Thanks!'];

/** What the client sees next to a team member's name: Account lead, their title (Editor…), or Team. */
export function clientRoleOf(project: ProjectWithTeam | undefined, p: Pick<Profile, 'id' | 'role' | 'title' | 'is_project_manager'> | undefined) {
  if (!p || p.role === 'client') return null;
  if (project?.members.some((m) => m.profile_id === p.id && m.is_lead)) return 'Account lead';
  return p.title?.trim() || (p.is_project_manager ? 'Project manager' : 'Team');
}

/**
 * The client's chat gives each of the project's team a colour of their own, in team order (lead first): blue, pink,
 * mint, then the rest, as on the board. Anyone else (an admin dropping in) keeps the colour their name gives them.
 */
const TEAM_TONES = [3, 5, 2, 0, 1, 4];
export const teamTones = (team: Pick<Profile, 'id'>[]) => new Map(team.map((p, i) => [p.id, TEAM_TONES[i % TEAM_TONES.length]]));

export function RoleTag({ name, role, tone }: { name: string; role: string; tone?: number }) {
  const c = pastelOf(name, tone);
  return <span className="inline-flex h-[18px] shrink-0 items-center rounded-full px-[7px] text-[10px] font-extrabold" style={{ background: c.deep, color: c.pastel }}>{role}</span>;
}

/** The team's initials, stacked (the first three, then +N). */
export function TeamStack({ people, size = 36, tones }: { people: Pick<Profile, 'id' | 'full_name'>[]; size?: number; tones?: Map<string, number> }) {
  if (!people.length) {
    return <span aria-hidden className="grid shrink-0 place-items-center rounded-full bg-[#1c1c21]" style={{ width: size, height: size }}><Users className="size-[18px]" /></span>;
  }
  const shown = people.slice(0, 3);
  const more = people.length - shown.length;
  return (
    <span aria-hidden className="flex shrink-0">
      {shown.map((p, i) => <Initial key={p.id} name={p.full_name} size={size} tone={tones?.get(p.id)} className={clsx('ring-2 ring-black', i > 0 && '-ml-3')} />)}
      {more > 0 && (
        <span className="-ml-3 grid shrink-0 place-items-center rounded-full bg-[#1c1c21] text-[12px] font-extrabold text-white ring-2 ring-black" style={{ width: size, height: size }}>+{more}</span>
      )}
    </span>
  );
}

/* ================================================================ review card */
/**
 * Links to this project's files in a message: https://nuuke.space/projects/1/files/302 (or the same
 * path on this site). Links to other sites or other projects are left alone.
 */
const FILE_LINK = /(^|\s)((?:https?:\/\/([a-z0-9.-]+(?::\d+)?))?\/projects\/(\d+)\/files\/(\d+)(?:[/?#][^\s<>"']*)?)/gi;
export function fileLinks(body: string, projectId: number) {
  const hosts = new Set(['nuuke.space', 'www.nuuke.space', typeof window === 'undefined' ? '' : window.location.host]);
  const out: { url: string; file: number }[] = [];
  for (const m of body.matchAll(FILE_LINK)) {
    if (m[3] && !hosts.has(m[3].toLowerCase())) continue;
    if (Number(m[4]) !== projectId) continue;
    out.push({ url: m[2], file: Number(m[5]) });
  }
  return out;
}

/** The message's text without the links its review card stands for. */
export function withoutLinks(body: string, urls: string[]) {
  if (!urls.length) return body;
  let out = body;
  for (const u of urls) out = out.split(u).join('');
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}

export interface Awaiting { files: ProjectFile[]; urls: string[] }

/**
 * For each message: the files it links that are waiting on the client's review (the newest version of
 * each, so a link to v1 still finds v2). `on` is false outside the client's phone-look chat.
 */
export function useAwaiting(projectId: number, on: boolean) {
  const files = useFiles(on ? projectId : undefined);
  return useMemo(() => {
    const latestOf = new Map<number, ProjectFile>();
    for (const g of latestVersions(files.data ?? [])) for (const v of g.versions) latestOf.set(v.id, g.latest);
    return (body: string): Awaiting | null => {
      if (!on || !body.includes('/files/')) return null;
      const out: Awaiting = { files: [], urls: [] };
      for (const l of fileLinks(body, projectId)) {
        const f = latestOf.get(l.file);
        if (!f || f.review_status !== 'pending' || !f.client_visible || f.from_client) continue;
        out.urls.push(l.url);
        if (!out.files.some((x) => x.id === f.id)) out.files.push(f);
      }
      return out.files.length ? out : null;
    };
  }, [files.data, projectId, on]);
}

const GRADS = ['linear-gradient(160deg,#9fd6ff,#3a5bd9)', 'linear-gradient(160deg,#ffd54a,#ff7a45)', 'linear-gradient(160deg,#f3c4ff,#8f3bd6)'];
const KIND: Record<string, string> = { video: 'Clip', design: 'Design', document: 'Document' };
const shortTitle = (t: string) => t.split(' · ')[0].trim() || t;
const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** "3 clips ready for you": up to three previews and an iris Review now (one file opens it; several open Reviews). */
export function ReviewCard({ files, projectId }: { files: ProjectFile[]; projectId: number }) {
  const shown = files.slice(0, 3);
  const urls = useProjectFileUrls(shown.map((f) => f.storage_path));
  const one = files.length === 1 ? files[0] : null;
  const clips = files.every((f) => f.kind === 'video');
  const title = one ? one.title : `${files.length} ${clips ? 'clips' : 'files'} ready for you`;
  const sub = one ? [KIND[one.kind] ?? 'File', one.version > 1 ? `v${one.version}` : null, 'waiting for your review'].filter(Boolean).join(' · ')
    : listOf(files.map((f) => shortTitle(f.title)));
  return (
    <span className="block w-[236px] max-w-full">
      <span className="flex gap-1">
        {shown.map((f, i) => {
          const u = f.storage_path ? urls.data?.get(f.storage_path) : undefined;
          return (
            <span key={f.id} className={clsx('relative block min-w-0 flex-1 overflow-hidden rounded-xl', one ? 'h-[132px]' : 'h-24')} style={{ background: GRADS[i % GRADS.length] }}>
              {u && f.mime_type?.startsWith('image/') && <img src={u} alt="" draggable={false} className="size-full object-cover" />}
              {u && f.mime_type?.startsWith('video/') && <video src={`${u}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />}
            </span>
          );
        })}
      </span>
      <span className="mt-2.5 block font-extrabold leading-snug">{title}</span>
      <span className="block text-[13px] leading-snug text-[#6e6e76]">{sub}</span>
      <Link to={one ? `/projects/${projectId}/files/${one.id}` : `/projects/${projectId}/files`} onClick={(e) => e.stopPropagation()}
        className="m-press mt-2.5 grid h-10 place-items-center rounded-[20px] bg-iris text-[14px] font-extrabold text-white !no-underline">Review now</Link>
    </span>
  );
}
