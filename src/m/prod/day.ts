/**
 * How a maker's open tasks fall into the day: what the client sent back, what's late, due today,
 * tomorrow, this week, with the client, and later. Shared by the classic Today page and Midnight.
 */
import { differenceInCalendarDays, parseISO } from 'date-fns';
import type { WorkFile, WorkTask } from '@/data/work';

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
