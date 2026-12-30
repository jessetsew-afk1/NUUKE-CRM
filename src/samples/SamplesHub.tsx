/**
 * Outreach, in one place: the samples queue, meetings to give out, what was sent, the email
 * department and the appointment setters, plus the house rules. Which tabs show depends on the job.
 */
import { lazy, Suspense, useMemo } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Eye } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { ago } from '@/lib/format';
import { PKT, fmtIn, zoneMeta } from '@/lib/timezones';
import { Skeleton } from '@/ui/kit';
import { BigTitle, Chips, Initial } from '@/m/ui';
import { OFFER, offerOf, useMyProspects, useSamples, who } from './data';
import Queue from './Queue';

const MeetingsBoard = lazy(() => import('./MeetingsBoard'));
const RulesPage = lazy(() => import('./RulesPage'));
const EmailOutreachPage = lazy(() => import('@/pages/outreach/EmailOutreachPage'));
const OutreachPage = lazy(() => import('@/pages/outreach/OutreachPage'));

type Tab = 'queue' | 'meetings' | 'sent' | 'mine' | 'email' | 'setters' | 'rules';
const TITLE: Record<Tab, string> = { queue: 'Samples', meetings: 'Meetings', sent: 'Sent', mine: 'My prospects', email: 'Email', setters: 'Setters', rules: 'House rules' };

export default function SamplesHub() {
  const { tab = 'queue' } = useParams();
  const { profile } = useAuth();
  const navigate = useNavigate();
  const role = profile?.role;
  const lead = !!profile?.is_sales_lead;
  const tabs = useMemo<Tab[]>(() => {
    if (role === 'admin') return ['queue', 'meetings', 'sent', 'email', 'setters', 'rules'];
    if (role === 'production' || profile?.is_project_manager) return ['queue', 'sent', 'rules'];
    if (role === 'sales') return lead ? ['queue', 'mine', 'sent', 'email', 'rules'] : ['mine'];
    return [];
  }, [role, lead, profile?.is_project_manager]);
  const current = tab as Tab;
  if (!tabs.includes(current)) return <Navigate to={tabs[0] === 'queue' ? '/samples' : `/samples/${tabs[0] ?? ''}`} replace />;

  return (
    <div className="mx-auto max-w-[760px]">
      <BigTitle>{TITLE[current]}</BigTitle>
      {tabs.length > 1 && (
        <div className="mb-4">
          <Chips label="Outreach" value={current} onChange={(t) => navigate(t === 'queue' ? '/samples' : `/samples/${t}`)}
            options={tabs.map((t) => ({ v: t, label: t === 'queue' ? 'Samples' : TITLE[t] }))} />
        </div>
      )}
      <Suspense fallback={<div className="grid gap-2"><Skeleton className="h-24 rounded-[24px]" /><Skeleton className="h-24 rounded-[24px]" /></div>}>
        {current === 'queue' && <Queue />}
        {current === 'meetings' && <MeetingsBoard />}
        {current === 'sent' && <SentList />}
        {current === 'mine' && <Mine />}
        {current === 'rules' && <RulesPage />}
        {current === 'email' && <div className="-mx-4 sm:mx-0"><EmailOutreachPage /></div>}
        {current === 'setters' && <div className="-mx-4 sm:mx-0"><OutreachPage /></div>}
      </Suspense>
    </div>
  );
}

function SentList() {
  const board = useSamples();
  const sent = (board.data?.samples ?? []).filter((s) => s.sent_at && ['built', 'delivered', 'meeting_requested', 'booked'].includes(s.stage))
    .sort((a, b) => Date.parse(b.sent_at!) - Date.parse(a.sent_at!));
  if (board.isLoading) return <Skeleton className="h-24 rounded-[24px]" />;
  if (!sent.length) return <p className="text-2 glass rounded-[24px] px-5 py-8 text-center text-[14px]">Samples you send show up here, with who opened them.</p>;
  const label = { built: 'With the engine', delivered: 'Sent', meeting_requested: 'Wants a meeting', booked: 'Meeting booked' } as Record<string, string>;
  return (
    <div className="grid gap-1.5">
      {sent.map((s) => (
        <Link key={s.id} to={`/samples/card/${s.id}`} className="m-press glass flex items-center gap-3 rounded-[22px] px-3.5 py-3">
          <Initial name={s.name || s.email} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-extrabold">{who(s)}</span>
            <span className="text-2 block truncate text-[13px]">{`${OFFER[offerOf(s)].label} · ${label[s.stage] ?? s.stage} · ${ago(s.sent_at)}`}</span>
          </span>
          <span className="text-2 flex flex-none items-center gap-1 text-[13px] font-extrabold"><Eye className="size-4" />{s.views}</span>
        </Link>
      ))}
    </div>
  );
}

function Mine() {
  const { profile } = useAuth();
  const q = useMyProspects(profile?.id);
  if (q.isLoading) return <Skeleton className="h-24 rounded-[24px]" />;
  const list = q.data ?? [];
  if (!list.length) return <p className="text-2 glass rounded-[24px] px-5 py-8 text-center text-[14px]">When an admin gives you a meeting from outreach, the prospect's card shows up here.</p>;
  return (
    <div className="grid gap-1.5">
      {list.map((s) => {
        const tz = s.meeting_tz || 'America/New_York';
        return (
          <Link key={s.id} to={`/samples/prospect/${s.id}`} className="m-press glass flex items-center gap-3 rounded-[22px] px-3.5 py-3">
            <Initial name={s.name || s.email} size={40} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold">{who(s)}</span>
              <span className="text-2 block truncate text-[13px]">{s.meeting_time ? `${fmtIn(s.meeting_time, tz, 'full')} ${zoneMeta(tz).short}` : 'No time yet'}</span>
            </span>
            <span className="text-3 flex-none text-[12px] font-bold">{s.meeting_time ? `${fmtIn(s.meeting_time, PKT, 'time')} PKT` : ''}</span>
          </Link>
        );
      })}
    </div>
  );
}
