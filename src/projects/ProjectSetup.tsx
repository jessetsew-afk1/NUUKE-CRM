/**
 * Won → new project (ProjectSetup board), the phone look. Straight after "Won" the closer lands here: pick what
 * we're doing for the new client (Build, Marketing, Books, mixed freely, with the services inside each), watch the
 * list of screens their app will show update as you tap, and hold to create. It saves the departments and services
 * the project editor saves, then carries on to planning the first month, as before.
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import clsx from 'clsx';
import { Check } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import type { ProjectWithTeam } from '@/data/projects';
import { celebrate } from '@/lib/celebrate';
import { firstName } from '@/lib/format';
import { must, supabase } from '@/lib/supabase';
import { DeptIcon, HoldButton } from '@/m/ui';
import { BackButton, Layer, MSwitch } from '@/m/sheet';
import { useToast } from '@/ui/toast';
import { ALWAYS, KINDS, TAB_WORDS, projectTabs, serviceLine, type Kind } from './kinds';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

/** The board's department colours, icons and order. */
const LOOK: Record<Kind, { color: string; icon: 'phone' | 'film' | 'book'; chip: [string, string] }> = {
  build: { color: '#7c5cff', icon: 'phone', chip: ['#2a1f66', '#d9d4ff'] },
  marketing: { color: '#ff9f0a', icon: 'film', chip: ['#3a2508', '#ffc46b'] },
  books: { color: '#34d3a0', icon: 'book', chip: ['#0d2a20', '#5fe3b6'] },
};
const ORDER: Kind[] = ['build', 'marketing', 'books'];
/** The tabs in the order the project shows them. */
const TAB_ORDER = ['overview', 'board', 'sprints', 'calendar', 'files', 'content', 'team', 'messages'];
/** Tabs every department has: shown in the neutral tint, like Home and Chat. */
const SHARED = new Set([...ALWAYS, 'calendar', 'files']);
/** The sample they said yes to, as the service to start ticked. */
const FROM_OFFER: Record<string, string> = { free_clips: 'Clips', free_cover: 'Cover', free_read: 'Editing', free_prototype: 'Mobile app' };

interface WonLead { id: number; name: string; business: string; email: string; offer: string; closer_id: string | null; stage_at: string; notes: string }

/** The prospect this project was won from (start_client_project writes "Project: /projects/<id>" into its notes). */
function useWonLead(projectId: number, on: boolean) {
  return useQuery({
    queryKey: ['samples', 'won-lead', projectId], enabled: on,
    queryFn: async () => {
      const { data } = await db.from('email_leads').select('id,name,business,email,offer,closer_id,stage_at,notes').like('notes', `%Project: /projects/${projectId}%`).limit(5);
      return ((data ?? []) as WonLead[]).find((l) => new RegExp(`Project: /projects/${projectId}(\\D|$)`).test(l.notes)) ?? null;
    },
  });
}

export function ProjectSetup({ project, open, onDone, onSkip }: { project: ProjectWithTeam; open: boolean; onDone: () => void; onSkip: () => void }) {
  const { profile } = useAuth();
  const people = usePeople();
  const qc = useQueryClient();
  const toast = useToast();
  const lead = useWonLead(project.id, open);
  const l = lead.data;
  const [kinds, setKinds] = useState<Kind[]>(() => ((project.kinds ?? []) as Kind[]).filter((k) => k in KINDS));
  const [services, setServices] = useState<string[] | null>(project.services?.length ? project.services : null);
  const [prelaunch, setPrelaunch] = useState(!!project.prelaunch);
  const [busy, setBusy] = useState(false);
  // Until someone taps a service, the sample they said yes to is the one ticked.
  const picked = services ?? (l?.offer && FROM_OFFER[l.offer] ? [FROM_OFFER[l.offer]] : []);
  const pre = prelaunch && kinds.includes('build') && !kinds.includes('marketing');
  const tabs = useMemo(() => {
    const set = projectTabs({ kinds, prelaunch: pre });
    return set ? TAB_ORDER.filter((t) => set.has(t)) : [];
  }, [kinds, pre]);

  const closer = people.data?.find((p) => p.id === l?.closer_id);
  const wonDay = l ? (new Date(l.stage_at).toDateString() === new Date().toDateString() ? 'today'
    : new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(l.stage_at))) : '';
  const client = l?.name.trim() || project.client_name || project.name;
  const first = firstName(l?.name) || project.client_name || 'the client';
  const canManage = profile?.role === 'admin' || !!profile?.is_project_manager;

  const flip = (k: Kind) => {
    const on = kinds.includes(k);
    setKinds(on ? kinds.filter((x) => x !== k) : [...kinds, k]);
    if (on) setServices(picked.filter((x) => !KINDS[k].services.includes(x)));
  };
  const tint = (t: string): [string, string] => {
    if (SHARED.has(t)) return ['#1c1c21', '#ffffff'];
    const k = t === 'content' && !kinds.includes('marketing') ? 'build' : ORDER.find((x) => kinds.includes(x) && KINDS[x].tabs.includes(t));
    return k ? LOOK[k].chip : ['#1c1c21', '#ffffff'];
  };

  const save = async () => {
    const chosen = picked.filter((x) => kinds.some((k) => KINDS[k].services.includes(x)));
    const row = { kinds, services: chosen, prelaunch: pre, service: project.service?.trim() || serviceLine(kinds, chosen, pre) || null };
    setBusy(true);
    try {
      // Admins and project managers: the project editor's own update. The closer who won it: the same columns, by RPC.
      if (canManage) must(await supabase.from('projects').update(row).eq('id', project.id).select().single());
      else {
        const { error } = await db.rpc('setup_won_project', { p_project: project.id, p_kinds: row.kinds, p_services: row.services, p_prelaunch: row.prelaunch, p_service: row.service });
        if (error) throw new Error(/schema cache|does not exist/i.test(error.message) ? 'Setting it up from here needs the latest database update. A project manager can pick these on the project.' : error.message);
      }
      await qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['p', project.id] });
      celebrate('small');
      toast({ title: `${first === 'the client' ? 'The' : `${first}'s`} project is ready`, body: `${tabs.length} screens set up from your picks. Next: plan the first month.`, tone: 'success' });
      onDone();
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layer open={open} label="New project" z={76} onClose={onSkip}>
      <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-4" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}>
        <div className="flex items-center gap-2.5">
          <BackButton label="Not now" onClick={onSkip} />
          <span className="flex-1" />
          <span className="flex h-9 items-center rounded-full bg-[#0d2a20] px-3.5 text-[13px] font-extrabold text-[#5fe3b6]">
            {closer ? `Won by ${firstName(closer.full_name)} · ${wonDay}` : l ? `Won · ${wonDay}` : 'New client'}
          </span>
        </div>
        <h1 className="m-display m-word mx-1 mt-[18px] text-[38px]" style={{ letterSpacing: '-0.045em' }}>New project</h1>
        <p className="mx-1 mb-3.5 mt-0.5 truncate font-semibold text-[#9a9aa3]">{[client, l?.business || (project.client_name !== client ? project.client_name : ''), l?.email].filter(Boolean).join(' · ')}</p>

        <div className="mx-1 mb-2 text-[13px] font-extrabold text-[#9a9aa3]">{`What are we doing for ${first}? Pick all that apply.`}</div>
        <div className="grid gap-2">
          {ORDER.map((k, i) => {
            const d = KINDS[k];
            const c = LOOK[k];
            const on = kinds.includes(k);
            return (
              <div key={k} className={clsx('m-rise overflow-hidden rounded-[24px] transition-[background-color,color,box-shadow] duration-300', on ? 'bg-white text-[#0b0b10]' : 'bg-[#121215] text-white')}
                style={{ animationDelay: `${i * 0.05}s`, boxShadow: on ? `0 0 0 3px ${c.color}` : 'none' }}>
                <button type="button" role="checkbox" aria-checked={on} onClick={() => flip(k)} className="m-press flex w-full items-center gap-3.5 p-4 text-left [--press:.97]">
                  <span className="grid size-11 flex-none place-items-center rounded-[14px] transition-colors duration-300" style={{ background: on ? c.color : '#1c1c21', color: on ? '#fff' : '#9a9aa3' }}>
                    <DeptIcon kind={c.icon} size={22} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[20px] font-black tracking-[-0.02em]">{d.label}</span>
                    <span className="block text-[13px] opacity-65">{d.blurb}</span>
                  </span>
                  <span className="grid size-[26px] flex-none place-items-center rounded-full border-2" style={{ borderColor: on ? c.color : '#3a3a42', background: on ? c.color : 'transparent' }}>
                    <Check className={clsx('size-[13px] text-white', on ? 'opacity-100' : 'opacity-0')} strokeWidth={3.6} />
                  </span>
                </button>
                {on && (
                  <div className="m-rise flex flex-wrap gap-1.5 px-4 pb-4">
                    {d.services.map((x) => {
                      const sel = picked.includes(x);
                      return (
                        <button key={x} type="button" aria-pressed={sel} onClick={() => setServices(sel ? picked.filter((y) => y !== x) : [...picked, x])}
                          className={clsx('m-press h-9 rounded-full px-[13px] text-[13px] font-bold', sel ? 'bg-[#0b0b10] text-white' : 'bg-[#f2f2f5] text-[#0b0b10]')}>{x}</button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {kinds.includes('build') && !kinds.includes('marketing') && (
          <MSwitch className="m-rise mt-2 !bg-[#121215]" on={prelaunch} onChange={setPrelaunch} label="Pre-launch marketing" sub="Adds the content calendar for the launch" />
        )}

        <div className="m-rise mt-4 rounded-[26px] border border-[#1c1c21] bg-[#0b0b10] p-4">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-extrabold">{`${first === 'the client' ? 'Their' : `${first}'s`} app will show`}</span>
            <span className="text-[12px] font-bold text-[#9a9aa3]">{tabs.length ? `${tabs.length} screens` : 'Pick a department'}</span>
          </div>
          <div className="mt-2.5 flex min-h-8 flex-wrap gap-1.5">
            {tabs.map((t) => {
              const [bg, ink] = tint(t);
              return <span key={t} className="m-pop flex h-8 items-center rounded-full px-3 text-[13px] font-extrabold" style={{ background: bg, color: ink }}>{TAB_WORDS[t] ?? t}</span>;
            })}
          </div>
          <div className="mt-2.5 text-[12px] text-[#6e6e76]">The team sees the same screens, plus internal tasks and the team chat. Every project manager can open every project.</div>
        </div>

        <div className="flex-1" />
        <div className="sticky bottom-0 -mx-4 mt-4 bg-gradient-to-b from-transparent to-black to-35% px-4 pt-3.5" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 18px)' }}>
          <HoldButton tone="white" disabled={!kinds.length} busy={busy} onDone={() => void save()} holding="Keep holding…" ms={1000}
            buttonClassName="h-[62px] rounded-[31px] text-[17px] disabled:!opacity-100 disabled:bg-[#26262b] disabled:text-[#8a8a93]">
            {kinds.length ? 'Hold to create project' : 'Pick at least one'}
          </HoldButton>
        </div>
      </div>
    </Layer>
  );
}
