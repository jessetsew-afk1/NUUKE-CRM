/**
 * The calendar of every project I'm on. Day is the day plan (a timeline with my deadlines to tick),
 * Month the whole month. The choice is remembered; production starts on Day, everyone else on Month.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/auth';
import { useAllSprints, useEvents, usePosts, useProjects, useTaskIndex } from '@/data/projects';
import { useMeetingsWithLeads } from '@/data/sales';
import { dayIn, fmtIn, zoneMeta } from '@/lib/timezones';
import { Video } from 'lucide-react';
import { Chip, PageHeader, Panel, Segmented, Switch } from '@/ui/kit';
import { CAL_LEGEND, calendarItems } from '@/projects/Calendar';
import { MonthCalendar } from '@/projects/MonthCalendar';
import { taskLink } from '@/projects/kinds';
import { useLook } from '@/m/look';
import MidnightDayPlan from '@/m/prod/DayPlan';
import { DayView } from './DayView';

export default function WorkCalendarPage() {
  const { midnight } = useLook();
  return midnight ? <MidnightDayPlan /> : <ClassicCalendar />;
}

type View = 'day' | 'month';
const VIEW_KEY = 'nuuke-calendar-view';
const readView = (): View | null => { try { const v = localStorage.getItem(VIEW_KEY); return v === 'day' || v === 'month' ? v : null; } catch { return null; } };

function ClassicCalendar() {
  const { profile } = useAuth();
  const projects = useProjects();
  const tasks = useTaskIndex();
  const events = useEvents();
  const posts = usePosts();
  const sprints = useAllSprints();
  const clientMeetings = useMeetingsWithLeads('tm', !!profile?.is_technical_manager);
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const navigate = useNavigate();
  const [only, setOnly] = useState<number | null>(null);
  const [mineOnly, setMineOnly] = useState(true);
  const [picked, setPicked] = useState<View | null>(readView);
  const view: View = picked ?? (profile?.role === 'production' ? 'day' : 'month');
  const pick = (v: View) => { setPicked(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
  const [day, setDay] = useState(() => new Date());

  const live = (projects.data ?? []).filter((p) => !p.archived_at);
  const ok = (id: number) => live.some((p) => p.id === id) && (!only || only === id);
  const names = useMemo(() => new Map((projects.data ?? []).map((p) => [p.id, p.name])), [projects.data]);

  const items = calendarItems({
    tasks: (tasks.data ?? []).filter((t) => ok(t.project_id) && (!mineOnly || t.assignee_id === profile?.id)),
    events: (events.data ?? []).filter((e) => ok(e.project_id)),
    posts: (posts.data ?? []).filter((p) => ok(p.project_id)),
    sprints: (sprints.data ?? []).filter((s) => ok(s.project_id)),
    onTask: (t) => navigate(taskLink(t.project_id, t.id, live.find((p) => p.id === t.project_id)?.kinds)),
    onEvent: (e) => navigate(`/projects/${e.project_id}/calendar`),
    onPost: (p) => navigate(`/projects/${p.project_id}/content`),
    onSprint: (s) => navigate(`/projects/${s.project_id}/sprints`),
    projectName: (id) => names.get(id),
  });
  // Client meetings this person joins as technical manager.
  for (const m of clientMeetings.data ?? []) {
    if (m.status === 'cancelled') continue;
    const z = zoneMeta(m.timezone);
    items.push({
      id: `cm${m.id}`, date: dayIn(m.starts_at, browserTz), title: `Client: ${m.leads?.name || m.title}`, color: z.color,
      kind: 'Client meeting', time: fmtIn(m.starts_at, browserTz, 'time'),
      sub: m.timezone ? `${fmtIn(m.starts_at, m.timezone, 'time')} ${z.label} for them` : null,
      icon: <Video className="size-4" />, onClick: () => navigate(`/meetings/tech?meeting=${m.id}`),
    });
  }

  return (
    <>
      <PageHeader title="Calendar" sub="Meetings, milestones, deadlines, posts and sprints from every project you are on."
        right={<Segmented<View> value={view} onChange={pick} options={[{ value: 'day', label: 'Day' }, { value: 'month', label: 'Month' }]} />} />
      <Panel className="mb-5 !p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Chip active={!only} onClick={() => setOnly(null)}>All projects</Chip>
          {live.map((p) => <Chip key={p.id} active={only === p.id} dot={p.color} onClick={() => setOnly(only === p.id ? null : p.id)}>{p.name}</Chip>)}
          <span className="flex-1" />
          <Switch checked={mineOnly} onChange={setMineOnly} label="Only my task deadlines" />
        </div>
      </Panel>
      {view === 'day' ? <DayView day={day} setDay={setDay} mine={mineOnly} only={only} /> : (
        <Panel className="!p-5"><MonthCalendar items={items} initialMonth={day} legend={profile?.is_technical_manager ? [...CAL_LEGEND, { label: 'Client meetings', color: '#0A84FF' }] : CAL_LEGEND} /></Panel>
      )}
    </>
  );
}
