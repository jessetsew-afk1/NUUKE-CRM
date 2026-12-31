/**
 * How a maker's open tasks fall into the day: what the client sent back, what's late, due today,
 * tomorrow, this week, with the client, and later. Shared by the classic Today page and Midnight.
 */
import { differenceInCalendarDays, parseISO } from 'date-fns';
import { setTaskStatus, useWorkRefresh, type WorkFile, type WorkTask } from '@/data/work';
import { useToast } from '@/ui/toast';

export type DayKey = 'changes' | 'late' | 'today' | 'tomorrow' | 'week' | 'waiting' | 'later';

export const changed = (f?: WorkFile) => !!f && (f.review_status === 'changes_requested' || f.review_status === 'rejected');

export function groupOf(t: WorkTask, f: WorkFile | undefined, today: string): DayKey {
  if (changed(f)) return 'changes';
  if (t.status === 'review' || f?.review_status === 'pending') return 'waiting';
  if (!t.due_on) return 'later';
  const d = differenceInCalendarDays(parseISO(t.due_on), parseISO(today));
  return d < 0 ? 'late' : d === 0 ? 'today' : d === 1 ? 'tomorrow' : d <= 7 ? 'week' : 'later';
}

/** Tasks the maker can tick off themselves (clips are done when the client approves them). */
export const canTick = (t: WorkTask, f?: WorkFile) => !t.labels?.includes('clip') && t.status !== 'review' && f?.review_status !== 'pending';

/**
 * Ticking a task off a Today list: done at once, with Undo on the toast that puts back the status it had.
 * `onTicked` shows the tick, and takes it away again on Undo or when it doesn't save. The list
 * refreshes a moment later, so the done task leaves it.
 */
export function useTickTask() {
  const toast = useToast();
  const refresh = useWorkRefresh();
  const untick = (t: Pick<WorkTask, 'id'>, was: WorkTask['status'], onTicked: (on: boolean) => void) => {
    onTicked(false);
    void setTaskStatus(t.id, was).then(() => refresh());
  };
  const tick = async (t: Pick<WorkTask, 'id' | 'title' | 'status'>, onTicked: (on: boolean) => void) => {
    const was = t.status;
    onTicked(true);
    try {
      await setTaskStatus(t.id, 'done');
      navigator.vibrate?.(12);
      toast({ title: `Done · ${t.title}`, tone: 'success', duration: 4000, action: { label: 'Undo', onClick: () => untick(t, was, onTicked) } });
      window.setTimeout(() => void refresh(), 1600);
    } catch (e) { onTicked(false); toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); }
  };
  return { tick, untick };
}
