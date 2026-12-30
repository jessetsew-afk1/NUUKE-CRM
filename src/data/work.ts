/**
 * The day's work across projects (Ashar and the production team), the client's reviews, and
 * the one-tap planners. Uploads hang off a task: the file goes to the client for review and the
 * task follows its answer (the database moves it to Review, Done, or back with the client's note).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, must, supabase } from '@/lib/supabase';
import type { ProjectFile, Task } from '@/lib/types';
import { uploadToProject } from '@/projects/Files';

export interface WorkTask extends Pick<Task, 'id' | 'project_id' | 'title' | 'description' | 'status' | 'priority' | 'due_on' | 'labels' | 'client_visible'> {
  project: { id: number; name: string; color: string; client_name: string | null; archived_at: string | null } | null;
}
export type WorkFile = Pick<ProjectFile, 'id' | 'group_id' | 'version' | 'title' | 'storage_path' | 'mime_type' | 'review_status' | 'review_note' | 'created_at'>
  & Partial<Pick<ProjectFile, 'reviewed_by' | 'reviewed_at'>> & { task_id: number | null };

/** Open tasks given to this person, with the newest version of anything uploaded for each. */
export function useMyDay(uid: string | undefined) {
  return useQuery({
    queryKey: ['my-day', uid],
    enabled: !!uid,
    refetchInterval: 30_000,
    queryFn: async () => {
      const tasks = must(await supabase.from('tasks')
        .select('id, project_id, title, description, status, priority, due_on, labels, client_visible, project:projects(id, name, color, client_name, archived_at)')
        .eq('assignee_id', uid!).neq('status', 'done').order('due_on', { ascending: true, nullsFirst: false }).limit(500)) as unknown as WorkTask[];
      const live = tasks.filter((t) => !t.project?.archived_at);
      const ids = live.map((t) => t.id);
      const files = ids.length ? must(await supabase.from('project_files')
        .select('id, group_id, version, title, storage_path, mime_type, review_status, review_note, reviewed_by, reviewed_at, created_at, task_id')
        .in('task_id', ids).order('version', { ascending: false })) as unknown as WorkFile[] : [];
      const latest = new Map<number, WorkFile>();
      const seenGroups = new Set<number>();
      for (const f of files) {
        const g = f.group_id ?? f.id;
        if (seenGroups.has(g)) continue;
        seenGroups.add(g);
        if (f.task_id && (!latest.has(f.task_id) || Date.parse(f.created_at) > Date.parse(latest.get(f.task_id)!.created_at))) latest.set(f.task_id, f);
      }
      const { count } = await supabase.from('tasks').select('id', { count: 'exact', head: true })
        .eq('assignee_id', uid!).eq('status', 'done').gte('completed_at', new Date(Date.now() - 7 * 86_400_000).toISOString());
      return { tasks: live, latest, doneThisWeek: count ?? 0 };
    },
  });
}

/** Short-lived links for files in the private project bucket, fetched in one go. */
export function useProjectFileUrls(paths: (string | null | undefined)[]) {
  const list = [...new Set(paths.filter(Boolean) as string[])].sort();
  return useQuery({
    queryKey: ['project-file-urls', list.join('|')],
    enabled: list.length > 0,
    staleTime: 45 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('project-files').createSignedUrls(list, 3600);
      if (error) throw error;
      return new Map((data ?? []).map((d) => [d.path ?? '', d.signedUrl]));
    },
  });
}

const kindOf = (f: File) => (f.type.startsWith('video/') ? 'video' : f.type.startsWith('image/') ? 'design' : 'document');

/**
 * Uploads a deliverable for a task and sends it to the client for review (a new version if one exists).
 * `review: false` shares it with the client without asking for a review.
 */
export async function uploadDeliverable(task: Pick<WorkTask, 'id' | 'project_id' | 'title'>, file: File, previous?: WorkFile | null, title?: string, opts?: { review?: boolean }) {
  const path = await uploadToProject(task.project_id, file);
  const row = {
    project_id: task.project_id, title: title?.trim() || task.title, kind: kindOf(file), storage_path: path,
    mime_type: file.type || null, size_bytes: file.size, client_visible: true, review_status: opts?.review === false ? 'none' : 'pending', task_id: task.id,
    group_id: previous ? (previous.group_id ?? previous.id) : null,
  };
  must(await supabase.from('project_files').insert(row as never).select('id'));
}

export const setTaskStatus = async (id: number, status: Task['status']) =>
  must(await supabase.from('tasks').update({ status }).eq('id', id).select('id'));

export type ReviewDecision = 'approved' | 'changes_requested' | 'rejected';
export const reviewFile = (fileId: number, decision: ReviewDecision, note?: string) =>
  call<ProjectFile>('review_file', { p_file: fileId, p_decision: decision, p_note: note?.trim() || null });

export const planClipMonth = (projectId: number, o: { count: number; start: string; every: number; platforms: string[]; assignee?: string | null; title?: string }) =>
  call<number>('plan_clip_month', {
    p_project: projectId, p_count: o.count, p_start: o.start, p_every: o.every, p_platforms: o.platforms,
    p_assignee: o.assignee ?? null, p_title: o.title?.trim() || 'Clip',
  });

export const CHECKLISTS = [
  { key: 'meta_profile', label: 'Facebook & Instagram profile setup', hint: '6 tasks over 4 days: access, profile visuals, bio, first 9 posts, client sign-off' },
  { key: 'meta_ads', label: 'Meta ads setup', hint: '9 tasks over 9 days: Business Suite access, pixel, audiences, ads, launch, first check' },
  { key: 'monthly_ads', label: 'Monthly ads refresh', hint: '4 tasks: results, client report, new creatives, budget' },
] as const;
export const addChecklist = (projectId: number, key: string, start?: string) =>
  call<number>('add_checklist', { p_project: projectId, p_key: key, p_start: start ?? null });

/** Everything that changes when work moves: refresh it all at once. */
export function useWorkRefresh() {
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: ['my-day'] }),
    qc.invalidateQueries({ queryKey: ['p'] }),
    qc.invalidateQueries({ queryKey: ['pending-reviews'] }),
    qc.invalidateQueries({ queryKey: ['task-index'] }),
  ]);
}
