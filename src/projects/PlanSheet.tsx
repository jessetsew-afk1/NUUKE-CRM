/**
 * Plan the work in one tap: a month of clips (a task for each, due the day before it posts, and
 * the posting calendar), or a ready-made checklist (Meta profile, Meta ads, monthly refresh).
 * Everything lands on the maker's Today page; one alert, not dozens.
 */
import { useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import clsx from 'clsx';
import { CalendarRange, ListChecks } from 'lucide-react';
import { PLATFORMS, useProjectRefresh, type ProjectWithTeam } from '@/data/projects';
import { addChecklist, CHECKLISTS, planClipMonth } from '@/data/work';
import { localISO } from '@/lib/format';
import { Button, DateField, Input, Sheet } from '@/ui/kit';
import { useToast } from '@/ui/toast';

const CHOICES = ['instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x'];

export function PlanSheet({ project, open, onClose, isNew }: { project: ProjectWithTeam; open: boolean; onClose: () => void; isNew?: boolean }) {
  const toast = useToast();
  const refresh = useProjectRefresh();
  const [count, setCount] = useState('30');
  const [start, setStart] = useState(() => localISO(addDays(new Date(), 2)));
  const [every, setEvery] = useState('1');
  const [platforms, setPlatforms] = useState<string[]>(['instagram', 'facebook']);
  const [busy, setBusy] = useState<string | null>(null);
  const n = Math.max(1, Math.min(120, Number(count) || 0));
  const gap = Math.max(1, Math.min(14, Number(every) || 1));
  const last = addDays(parseISO(start), (n - 1) * gap);

  const plan = async () => {
    setBusy('plan');
    try {
      await planClipMonth(project.id, { count: n, start, every: gap, platforms });
      refresh(project.id);
      toast({ title: `${n} clips planned`, body: `Ashar sees them on his Today page, one due the day before each post.`, tone: 'success' });
      onClose();
    } catch (e) { toast({ title: 'Not planned', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(null); }
  };
  const checklist = async (key: string, label: string) => {
    setBusy(key);
    try {
      const k = await addChecklist(project.id, key);
      refresh(project.id);
      toast({ title: `${label}: ${k} tasks added`, body: 'Client steps show on their home screen; the rest on the team\'s Today page.', tone: 'success' });
    } catch (e) { toast({ title: 'Not added', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(null); }
  };

  return (
    <Sheet open={open} onClose={onClose} width={560} title={isNew ? `New client: plan ${project.client_name ?? project.name}'s month` : 'Plan the work'}>
      <div className="space-y-6">
        <section>
          <div className="mb-3 flex items-center gap-2 text-[15px] font-extrabold"><CalendarRange className="size-4 text-iris" />Clips</div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1.4fr_1fr]">
            <Input label="How many" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 3))} />
            <DateField label="First post" className="order-last col-span-2 sm:order-none sm:col-span-1" value={start} onChange={(e) => setStart(e.target.value || start)} />
            <Input label="Every … days" inputMode="numeric" value={every} onChange={(e) => setEvery(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {CHOICES.map((k) => {
              const p = PLATFORMS.find((x) => x.key === k)!;
              const on = platforms.includes(k);
              return (
                <button key={k} type="button" onClick={() => setPlatforms((xs) => (on ? xs.filter((x) => x !== k) : [...xs, k]))}
                  className={clsx('h-9 rounded-full px-3.5 text-[13px] font-bold transition', on ? 'text-white' : 'fill-2 text-2')}
                  style={on ? { background: p.color } : undefined}>{p.label}</button>
              );
            })}
          </div>
          <p className="text-3 mt-3 text-[12.5px]">
            {n} clips, {gap === 1 ? 'one a day' : `one every ${gap} days`}, posting {format(parseISO(start), 'd MMM')} to {format(last, 'd MMM')}
            {platforms.length ? ` on ${platforms.map((k) => PLATFORMS.find((x) => x.key === k)?.label).join(', ')}` : ''}. Each is due the day before it posts.
          </p>
          <Button className="mt-3 w-full" size="lg" variant="iris" loading={busy === 'plan'} disabled={!platforms.length} onClick={plan}>Plan {n} clips</Button>
        </section>

        <section>
          <div className="mb-3 flex items-center gap-2 text-[15px] font-extrabold"><ListChecks className="size-4 text-iris" />Ready-made checklists</div>
          <div className="space-y-2">
            {CHECKLISTS.map((c) => (
              <div key={c.key} className="fill flex items-center gap-3 rounded-2xl p-3">
                <div className="min-w-0 flex-1"><div className="text-[14px] font-bold">{c.label}</div><div className="text-3 text-[12px]">{c.hint}</div></div>
                <Button size="sm" variant="glass" loading={busy === c.key} onClick={() => checklist(c.key, c.label)}>Add</Button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Sheet>
  );
}
