/**
 * A project in Midnight. The team gets a back button, a progress ring, the client above a big
 * title and capsule chips for the tools. Clients get their own screens (home, reviews,
 * progress) and move between them with the tab bar.
 */
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { CalendarRange, ChevronDown, Pencil } from 'lucide-react';
import { progressOf, useTasks, type ProjectWithTeam } from '@/data/projects';
import { ProjectCalendar } from '@/projects/PlanCalendar';
import { Messages } from '@/projects/Messages';
import { Overview } from '@/projects/Overview';
import { Team } from '@/projects/Team';
import { Content as ClassicContent } from '@/projects/Content';
import { BackButton, RoundButton } from '@/m/sheet';
import { ProjectSwitcher } from './Switcher';
import { MidnightBoard } from './Board';
import { MidnightContent } from './Content';
import { MidnightFiles } from './Files';
import { MidnightSprint } from './Sprint';
import { ClientHome } from '@/m/client/Home';
import { ClientReviews } from '@/m/client/Reviews';
import { ClientProgress } from '@/m/client/Progress';

export interface ProjectViewProps {
  project: ProjectWithTeam;
  tabs: { key: string; label: string }[];
  active: string;
  pending: number;
  unread: number;
  isClient: boolean;
  canManage: boolean;
  mine: ProjectWithTeam[];
  onPlan: () => void;
  onEdit: () => void;
}

export function MidnightProject(p: ProjectViewProps) {
  return p.isClient ? <ClientProject {...p} /> : <TeamProject {...p} />;
}

/* ================================================================== the team */
function TeamProject({ project, tabs, active, pending, unread, canManage, mine, onPlan, onEdit }: ProjectViewProps) {
  const navigate = useNavigate();
  const tasks = useTasks(project.id);
  const prog = progressOf(tasks.data ?? []);
  const pct = Math.round(prog.ratio * 100);
  const [switching, setSwitching] = useState(false);
  const go = (k: string) => navigate(`/projects/${project.id}${k === 'overview' ? '' : `/${k}`}`, { replace: true });

  return (
    <div className="mx-auto max-w-[1100px]">
      <div className="flex items-center gap-2.5">
        <BackButton label="All projects" onClick={() => navigate('/projects')} />
        <span className="flex-1" />
        <span className="flex h-8 items-center gap-2 rounded-full bg-[var(--glass)] px-3 text-[13px] font-bold" title={`${prog.done} of ${prog.total} tasks done`}>
          <svg width="22" height="22" viewBox="0 0 36 36" aria-hidden>
            <circle cx="18" cy="18" r="14" fill="none" stroke="#2a2a30" strokeWidth="5" />
            <motion.circle cx="18" cy="18" r="14" fill="none" stroke="#34d3a0" strokeWidth="5" strokeLinecap="round" strokeDasharray="88" transform="rotate(-90 18 18)"
              initial={{ strokeDashoffset: 88 }} animate={{ strokeDashoffset: Math.round(88 * (1 - prog.ratio)) }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }} />
          </svg>
          {pct}% done
        </span>
        <RoundButton label="Plan the work" tone="iris" onClick={onPlan}><CalendarRange className="size-[19px]" strokeWidth={2.2} /></RoundButton>
        {canManage && <RoundButton label="Edit project" onClick={onEdit}><Pencil className="size-[18px]" strokeWidth={2.2} /></RoundButton>}
      </div>

      <button type="button" onClick={() => mine.length > 1 && setSwitching(true)} className={clsx('mt-[18px] block max-w-full text-left', mine.length > 1 && 'm-press')}
        aria-label={mine.length > 1 ? 'Switch project' : undefined}>
        <p className="text-2 mx-1 flex items-center gap-1 text-[14px] font-bold">
          <span className="min-w-0 truncate">{project.client_name || project.service || 'Internal'}</span>
          {mine.length > 1 && <ChevronDown className="size-3.5 shrink-0" strokeWidth={2.6} />}
        </p>
        {/* Long names drop to 30 px and stop at two lines; the switcher and the tab title show the rest. */}
        <h1 title={project.name} className={clsx('m-display mx-1 mt-0.5 line-clamp-2 break-words leading-[1.02]', project.name.length > 26 ? 'text-[30px]' : 'text-[38px]')}>{project.name}</h1>
      </button>

      <nav aria-label="Project" className="no-scrollbar -mx-4 mt-2.5 flex gap-2 overflow-x-auto px-4 pb-1.5 pt-1 sm:mx-0 sm:px-0">
        {tabs.map((t) => {
          const on = t.key === active;
          const badge = t.key === 'files' && pending ? pending : t.key === 'messages' && unread ? unread : 0;
          return (
            <button key={t.key} type="button" aria-current={on ? 'page' : undefined} onClick={() => go(t.key)}
              className={clsx("m-press relative flex h-9 flex-none items-center gap-1.5 rounded-full px-3.5 text-[14px] font-bold after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']",
                on ? 'bg-white text-[#0b0b10]' : 'border-[1.5px] border-white/20')}>
              {t.label}
              {badge > 0 && <span className={clsx('grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-extrabold text-white', t.key === 'files' ? 'bg-bad' : 'bg-iris')}>{badge}</span>}
            </button>
          );
        })}
      </nav>

      <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.32, 0.72, 0, 1] }} className="mt-3">
        {active === 'overview' && <Overview project={project} isClient={false} />}
        {active === 'board' && <MidnightBoard project={project} canEdit />}
        {active === 'sprints' && <MidnightSprint project={project} canEdit />}
        {active === 'calendar' && <ProjectCalendar project={project} canEdit />}
        {active === 'files' && <MidnightFiles project={project} />}
        {active === 'content' && <MidnightContent project={project} canEdit />}
        {active === 'team' && <Team project={project} isClient={false} onManage={canManage ? onEdit : undefined} />}
        {active === 'messages' && <Messages project={project} isClient={false} />}
      </motion.div>

      <ProjectSwitcher open={switching} onClose={() => setSwitching(false)} mine={mine} current={project.id} tab={active} />
    </div>
  );
}

/* =============================================================== the client */
function ClientProject({ project, active, mine }: ProjectViewProps) {
  const navigate = useNavigate();
  const home = () => navigate(`/projects/${project.id}`);
  const page = (title: string, body: ReactNode) => (
    <div className="mx-auto max-w-[760px]">
      <BackButton label="Home" onClick={home} />
      <h1 className="m-display mx-1 mb-4 mt-5 text-[42px]">{title}</h1>
      {body}
    </div>
  );
  switch (active) {
    case 'files': return <ClientReviews project={project} />;
    case 'board': return <ClientProgress project={project} />;
    case 'messages': return <Messages project={project} isClient />;
    case 'calendar': return page('Calendar', <ProjectCalendar project={project} canEdit={false} />);
    case 'content': return page('Content', <ClassicContent project={project} canEdit={false} />);
    case 'sprints': return <ClientProgress project={project} />;
    case 'team': return page('Your team', <Team project={project} isClient />);
    default: return <ClientHome project={project} mine={mine} />;
  }
}
