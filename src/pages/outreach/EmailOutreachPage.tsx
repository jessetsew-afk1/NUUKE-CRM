/**
 * Outreach department: NUUKE's cold email in one place.
 * - Priorities: Ashar's board (P1 build now, P2 said yes) and what is ready to deliver.
 * - Replies: drafts waiting for approval, and every reply that came in.
 * - Leads: every person emailed, with the whole thread.
 * - Analytics: volume, reply and yes rates, by department, niche, inbox and source.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import {
  CalendarCheck, Check, CircleAlert, ExternalLink, FolderOpen, Hammer, Inbox, Mail, MailOpen, Search, Send, Sparkles, ThumbsUp, Trophy, X,
} from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '@/app/auth';
import {
  DAILY_QUOTA, PODS, STAGE, YES_STAGES, driveLink, pkDay, podLabel, reached, useDrafts, useEmailLeads, useEmailMessages,
  useEmailMutations, useEmailQueue, useThread, type EmailLead, type EmailMessage, type QueueRow, type Stage,
} from '@/data/emailOutreach';
import { BarList, ColumnChart } from '@/ui/charts';
import {
  Button, Empty, Input, PageHeader, Panel, PanelHeader, Picker, Pill, Segmented, Sheet, Skeleton, Stat, Textarea,
} from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { useLook } from '@/m/look';
import { MSeg } from '@/m/sheet';
import { ago, count, dateTime, pct } from '@/lib/format';

type Tab = 'priorities' | 'replies' | 'leads' | 'analytics';
const TABS: Tab[] = ['priorities', 'replies', 'leads', 'analytics'];
type Range = 'today' | '7' | '30' | '90' | 'all';

const todayPk = () => pkDay(new Date());
const daysAgoPk = (n: number) => pkDay(new Date(Date.now() - n * 86_400_000));
const isSend = (m: EmailMessage) => m.direction === 'out' && m.kind.startsWith('email');
const rate = (n: number, of: number) => (of ? pct(n / of, n / of < 0.1 ? 1 : 0) : '–');

export default function EmailOutreachPage({ embedded }: { embedded?: boolean } = {}) {
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => (TABS.includes(params.get('tab') as Tab) ? params.get('tab') as Tab : 'priorities'));
  const { midnight } = useLook();
  const [openId, setOpenId] = useState<number | null>(null);
  const leads = useEmailLeads();
  const messages = useEmailMessages();
  const queue = useEmailQueue();
  const drafts = useDrafts();

  const byEmail = useMemo(() => {
    const m = new Map<string, QueueRow>();
    for (const q of queue.data ?? []) m.set(q.email.toLowerCase(), q);
    return m;
  }, [queue.data]);

  const L = leads.data ?? [];
  const waiting = (drafts.data ?? []).filter((d) => !d.action);
  const p1 = L.filter((l) => l.stage === 'building');
  const p2 = L.filter((l) => l.stage === 'yes_1');
  const toDeliver = L.filter((l) => l.stage === 'built');
  const sentToday = (messages.data ?? []).filter((m) => isSend(m) && pkDay(m.at) === todayPk()).length;

  const open = L.find((l) => l.id === openId) ?? null;

  const repliesLabel = <>Replies{waiting.length ? <span className="ml-1.5 rounded-full bg-bad px-1.5 text-[11px] text-white">{waiting.length}</span> : null}</>;
  return (
    <>
      {embedded && midnight ? (
        // Inside Outreach on a phone: the hub's big "Email" is the title, so just the section switch.
        <MSeg id="email-tab" label="Email sections" className="mb-4" value={tab} onChange={setTab} options={[
          { v: 'priorities', label: 'Priorities' }, { v: 'replies', label: repliesLabel }, { v: 'leads', label: 'Leads' }, { v: 'analytics', label: 'Analytics' },
        ]} />
      ) : (
        <PageHeader
          eyebrow="Outreach department"
          title="Cold email"
          sub="Every email Sellbird sends from the 19 inboxes, every reply, Ashar's priorities and the numbers. Updates every 10 minutes."
          right={<Segmented value={tab} onChange={setTab} options={[
            { value: 'priorities', label: 'Priorities' },
            { value: 'replies', label: repliesLabel },
            { value: 'leads', label: 'Leads' },
            { value: 'analytics', label: 'Analytics' },
          ]} />}
        />
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Waiting on you" value={drafts.data ? waiting.length : '–'} sub="Replies to approve" icon={<CircleAlert className="size-4" />} accent="#FF453A" />
        <Stat label="P1 · build now" value={leads.data ? p1.length : '–'} sub={`${p1.filter(overdue).length} overdue`} icon={<Hammer className="size-4" />} accent="#FF9F0A" />
        <Stat label="P2 · said yes" value={leads.data ? p2.length : '–'} sub="Waiting on their answers" icon={<ThumbsUp className="size-4" />} accent="#7C5CFF" />
        <Stat label="Ready to deliver" value={leads.data ? toDeliver.length : '–'} sub="Send with 2 call times" icon={<Send className="size-4" />} accent="#30C46C" />
        <Stat label="Sent today" value={messages.data ? count(sentToday) : '–'} sub={`Target ${DAILY_QUOTA} a day`} icon={<Mail className="size-4" />} accent="#0A84FF" />
      </div>

      {tab === 'priorities' && <Priorities leads={L} loading={leads.isLoading} byEmail={byEmail} onOpen={setOpenId} />}
      {tab === 'replies' && <Replies drafts={drafts.data} messages={messages.data} leads={L} onOpen={setOpenId} />}
      {tab === 'leads' && <Leads leads={L} loading={leads.isLoading} byEmail={byEmail} onOpen={setOpenId} initialStage={params.get('stage')} />}
      {tab === 'analytics' && <Analytics leads={L} messages={messages.data} queue={queue.data} byEmail={byEmail} />}

      <LeadSheet lead={open} q={open ? byEmail.get(open.email.toLowerCase()) : undefined} onClose={() => setOpenId(null)} />
    </>
  );
}

const overdue = (l: EmailLead) => !!l.deadline && l.deadline < todayPk() && ['building', 'ready_to_build'].includes(l.stage);

/* ============================================================ Priorities */
function Priorities({ leads, loading, byEmail, onOpen }: { leads: EmailLead[]; loading: boolean; byEmail: Map<string, QueueRow>; onOpen: (id: number) => void }) {
  if (loading) return <Skeleton className="h-[420px]" />;
  const by = (s: Stage) => leads.filter((l) => l.stage === s);
  const p1 = by('building').sort((a, b) => (a.deadline ?? '9').localeCompare(b.deadline ?? '9'));
  const cols: { key: string; title: string; sub: string; tone: string; rows: EmailLead[] }[] = [
    { key: 'p1', title: 'Priority 1 · build now', sub: 'Approved, with a deadline. Soonest first.', tone: '#FF9F0A', rows: p1 },
    { key: 'p2', title: 'Priority 2 · said yes', sub: 'Questions sent, waiting on their answers. Start once P1 is clear.', tone: '#7C5CFF', rows: by('yes_1').sort((a, b) => a.stage_at.localeCompare(b.stage_at)) },
    { key: 'ans', title: 'Answered · approve the deadline', sub: 'Approve the deadline reply in Replies; it moves to P1.', tone: '#FF453A', rows: by('ready_to_build') },
    { key: 'built', title: 'Built · ready to deliver', sub: 'Send it from the same inbox thread with 2 call times.', tone: '#30C46C', rows: by('built') },
  ];
  const after: { key: string; title: string; sub: string; tone: string; rows: EmailLead[] }[] = [
    { key: 'del', title: 'Delivered · waiting to book', sub: 'Follow up if they go quiet for 3 days.', tone: '#0A84FF', rows: by('delivered') },
    { key: 'meet', title: 'Wants a meeting', sub: 'Give it to a closer on Outreach › Meetings.', tone: '#34D3A0', rows: by('meeting_requested') },
    { key: 'book', title: 'Calls booked', sub: 'Mark won or lost after the call.', tone: '#7C5CFF', rows: by('booked') },
  ];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-4">
        {cols.map(({ key, ...c }) => <Column key={key} {...c} byEmail={byEmail} onOpen={onOpen} />)}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {after.map(({ key, ...c }) => <Column key={key} {...c} byEmail={byEmail} onOpen={onOpen} />)}
      </div>
    </div>
  );
}

function Column({ title, sub, tone, rows, byEmail, onOpen }: { title: string; sub: string; tone: string; rows: EmailLead[]; byEmail: Map<string, QueueRow>; onOpen: (id: number) => void }) {
  return (
    <Panel className="flex min-h-[220px] min-w-0 flex-col">
      <PanelHeader
        title={<span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: tone }} />{title}<span className="text-3 tabular">{rows.length}</span></span>}
        sub={sub}
      />
      <div className="-mx-1 max-h-[640px] space-y-2 overflow-y-auto px-1">
        {rows.length === 0 && <p className="text-3 py-6 text-center text-[13px]">Nothing here.</p>}
        {rows.map((l) => <LeadCard key={l.id} l={l} q={byEmail.get(l.email.toLowerCase())} onOpen={() => onOpen(l.id)} />)}
      </div>
    </Panel>
  );
}

function LeadCard({ l, q, onOpen }: { l: EmailLead; q?: QueueRow; onOpen: () => void }) {
  const { update } = useEmailMutations();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const drive = driveLink(l.notes);
  const move = async (stage: Stage, extra: Partial<EmailLead> = {}) => {
    setBusy(true);
    try { await update(l.id, { stage, ...extra }); toast({ title: `${l.name || l.email}: ${STAGE[stage].label}`, tone: 'success' }); }
    catch (e) { toast({ title: 'Could not save', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); setLink(null); }
  };
  const due = l.deadline ? differenceInCalendarDays(parseISO(l.deadline), parseISO(todayPk())) : null;
  return (
    <div className="fill min-w-0 rounded-2xl p-3 [overflow-wrap:anywhere]">
      <button type="button" onClick={onOpen} className="block w-full text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-bold">{l.name || l.email}</div>
            <div className="text-2 truncate text-[12px]">{q?.business || l.business || l.email}</div>
          </div>
          {due != null && ['building', 'ready_to_build'].includes(l.stage) && (
            <Pill tone={due < 0 ? 'bad' : due === 0 ? 'warn' : 'neutral'}>{due < 0 ? `${-due}d overdue` : due === 0 ? 'Due today' : `Due ${format(parseISO(l.deadline!), 'd MMM')}`}</Pill>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 font-semibold"><span className="size-1.5 rounded-full" style={{ background: PODS[l.pod]?.color }} />{podLabel(l.pod)}</span>
          {q?.niche && <span className="text-3">· {q.niche}</span>}
          <span className="text-3">· {ago(l.stage_at)}</span>
        </div>
        {q?.start_with && <div className="mt-2 text-[12px]"><b>Start with:</b> {q.start_with}</div>}
        {l.last_reply && <div className="text-2 mt-1.5 line-clamp-2 text-[12px] italic">“{l.last_reply}”</div>}
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {q?.website && <LinkBtn href={q.website.startsWith('http') ? q.website : `https://${q.website}`}>Site</LinkBtn>}
        {drive && <LinkBtn href={drive} icon={<FolderOpen className="size-3.5" />}>Drive</LinkBtn>}
        {l.deliverable_url && <LinkBtn href={l.deliverable_url}>File</LinkBtn>}
        {l.stage === 'building' && link == null && <Button size="sm" variant="success" icon={<Check className="size-3.5" />} loading={busy} onClick={() => setLink(drive ?? '')}>Mark built</Button>}
        {l.stage === 'built' && <Button size="sm" variant="success" loading={busy} onClick={() => move('delivered')}>Delivered</Button>}
        {l.stage === 'delivered' && <>
          <Button size="sm" variant="iris" loading={busy} onClick={() => move('booked')}>Booked</Button>
          <Button size="sm" variant="ghost" loading={busy} onClick={() => move('nurture')}>Went quiet</Button>
        </>}
        {l.stage === 'booked' && <>
          <Button size="sm" variant="success" loading={busy} onClick={() => move('won')}>Won</Button>
          <Button size="sm" variant="ghost" loading={busy} onClick={() => move('lost')}>Lost</Button>
        </>}
      </div>
      {link != null && (
        <div className="mt-2 flex gap-1.5">
          <Input autoFocus placeholder="Link to the file or folder" value={link} onChange={(e) => setLink(e.target.value)} className="h-8 text-[13px]" />
          <Button size="sm" variant="success" loading={busy} disabled={!/^https?:\/\//.test(link.trim())} onClick={() => move('built', { deliverable_url: link.trim() })}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setLink(null)}><X className="size-3.5" /></Button>
        </div>
      )}
    </div>
  );
}

function LinkBtn({ href, children, icon }: { href: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="fill-2 inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-[12px] font-semibold hover:brightness-110">
      {icon ?? <ExternalLink className="size-3.5" />}{children}
    </a>
  );
}

/* =============================================================== Replies */
type Draft = EmailMessage & { action: { action: string; done_at: string | null; result: string | null } | null };

function Replies({ drafts, messages, leads, onOpen }: { drafts?: Draft[]; messages?: EmailMessage[]; leads: EmailLead[]; onOpen: (id: number) => void }) {
  const byId = useMemo(() => new Map(leads.map((l) => [l.id, l])), [leads]);
  const inbound = (messages ?? []).filter((m) => m.direction === 'in').slice(0, 1000);
  return (
    <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
      <Panel>
        <PanelHeader title="Replies waiting for approval" sub="Sellbird drafted these. Approve, edit or reject; the server sends within 10 minutes. The first-yes questions go out on their own and never show here." />
        {!drafts ? <Skeleton className="h-[300px]" /> : drafts.length === 0 ? (
          <Empty title="Nothing waiting" body="New drafts show up here and in your hourly notification." art={<MailOpen className="text-3 size-10" />} />
        ) : (
          <div className="space-y-4">{drafts.map((d) => <DraftCard key={d.ext_id} d={d} lead={d.email_lead_id ? byId.get(d.email_lead_id) : undefined} onOpen={onOpen} />)}</div>
        )}
      </Panel>
      <Panel>
        <PanelHeader title="Every reply" sub="Newest first. Tap one for the whole thread." />
        {!messages ? <Skeleton className="h-[300px]" /> : inbound.length === 0 ? (
          <Empty title="No replies yet" art={<Inbox className="text-3 size-10" />} />
        ) : (
          <div className="divide-y divide-[var(--fill-2)]">
            {inbound.map((m) => {
              const l = m.email_lead_id ? byId.get(m.email_lead_id) : undefined;
              return (
                <button key={m.id} type="button" onClick={() => l && onOpen(l.id)} className="flex w-full items-start justify-between gap-3 py-2.5 text-left">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-bold">{l?.name || m.counterpart}</div>
                    <div className="text-3 truncate text-[12px]">{podLabel(m.pod)} · {m.inbox}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    {l && <Pill tone={STAGE[l.stage].tone}>{STAGE[l.stage].label}</Pill>}
                    <div className="text-3 mt-1 text-[11px]">{ago(m.at)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

function DraftCard({ d, lead, onOpen }: { d: Draft; lead?: EmailLead; onOpen: (id: number) => void }) {
  const { act } = useEmailMutations();
  const { profile } = useAuth();
  const toast = useToast();
  const [body, setBody] = useState(d.body ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const edited = body.trim() !== (d.body ?? '').trim();
  const go = async (action: 'approve' | 'edit' | 'reject') => {
    setBusy(action);
    try {
      await act(d, action, body, profile?.full_name ?? 'crm');
      toast({ title: action === 'reject' ? 'Rejected' : 'Queued to send', body: action === 'reject' ? null : 'The server sends it within 10 minutes.', tone: 'success' });
    } catch (e) { toast({ title: 'Could not queue it', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(null); }
  };
  return (
    <div className="fill rounded-2xl p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="min-w-0 text-left" onClick={() => lead && onOpen(lead.id)}>
          <div className="truncate font-bold">{lead?.name || d.counterpart}</div>
          <div className="text-3 text-[12px]">{podLabel(d.pod)} · from {d.inbox} · {ago(d.at)}</div>
        </button>
        {lead && <Pill tone={STAGE[lead.stage].tone}>{STAGE[lead.stage].label}</Pill>}
      </div>
      {lead?.last_reply && <div className="text-2 mb-3 rounded-xl bg-[var(--fill-2)] p-3 text-[13px]"><b>They wrote:</b> {lead.last_reply}</div>}
      {lead?.stage === 'ready_to_build' && (
        <p className="mb-2 text-[12px] font-semibold text-warn">This is the deadline reply. Approving moves them to Ashar's Priority 1 (the hourly desk sends him the brief and makes the Drive folder).</p>
      )}
      {d.action ? (
        <div className="text-2 whitespace-pre-wrap text-[13px]">{d.body}
          <div className="mt-3"><Pill tone={d.action.action === 'reject' ? 'bad' : 'good'}>{d.action.action === 'reject' ? 'Rejected' : d.action.done_at ? 'Sent' : 'Queued to send'}</Pill></div>
        </div>
      ) : (
        <>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={Math.min(14, Math.max(5, body.split('\n').length + 1))} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="success" size="sm" icon={<Check className="size-4" />} loading={busy === 'approve' || busy === 'edit'} disabled={!!busy || !body.trim()} onClick={() => go(edited ? 'edit' : 'approve')}>
              {edited ? 'Send my edit' : 'Approve'}
            </Button>
            <Button variant="ghost" size="sm" icon={<X className="size-4" />} loading={busy === 'reject'} disabled={!!busy} onClick={() => go('reject')}>Reject</Button>
          </div>
        </>
      )}
    </div>
  );
}

/* ================================================================= Leads */
function Leads({ leads, loading, byEmail, onOpen, initialStage }: { leads: EmailLead[]; loading: boolean; byEmail: Map<string, QueueRow>; onOpen: (id: number) => void; initialStage?: string | null }) {
  const [q, setQ] = useState('');
  const [pod, setPod] = useState<string>('all');
  // ?tab=leads&stage=question (Admin Today's "Questions for you") opens on that stage.
  const [stage, setStage] = useState<string>(() => (initialStage && initialStage in STAGE ? initialStage : 'all'));
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return leads
      .filter((l) => (pod === 'all' || l.pod === pod) && (stage === 'all' || l.stage === stage))
      .filter((l) => !s || [l.name, l.email, l.business, byEmail.get(l.email.toLowerCase())?.business, l.inbox].some((v) => v?.toLowerCase().includes(s)))
      .sort((a, b) => (b.last_message_at ?? b.stage_at).localeCompare(a.last_message_at ?? a.stage_at));
  }, [leads, q, pod, stage, byEmail]);
  if (loading) return <Skeleton className="h-[420px]" />;
  return (
    <Panel>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-72"><Input leading={<Search className="size-4" />} placeholder="Name, email, business or inbox" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Picker value={pod} onChange={setPod} options={[{ value: 'all', label: 'All departments' }, ...Object.entries(PODS).map(([k, v]) => ({ value: k, label: v.label, dot: v.color }))]} />
        <Picker value={stage} onChange={setStage} options={[{ value: 'all', label: 'Every stage' }, ...Object.entries(STAGE).map(([k, v]) => ({ value: k, label: v.label }))]} />
        <span className="text-3 ml-auto text-[13px]">{count(rows.length)} {rows.length === 1 ? 'person' : 'people'}</span>
      </div>
      {rows.length === 0 ? <Empty title="No one matches" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead className="text-3 text-left text-[11px] uppercase tracking-wide [.midnight_&]:normal-case [.midnight_&]:tracking-normal">
              <tr><th className="pb-2 font-semibold">Person</th><th className="pb-2 font-semibold">Department · niche</th><th className="pb-2 font-semibold">Stage</th><th className="pb-2 font-semibold">Inbox</th><th className="pb-2 text-right font-semibold">Last activity</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--fill-2)]">
              {rows.slice(0, 400).map((l) => {
                const qr = byEmail.get(l.email.toLowerCase());
                return (
                  <tr key={l.id} className="cursor-pointer hover:bg-[var(--fill)]" onClick={() => onOpen(l.id)}>
                    <td className="py-2 pr-3"><div className="font-semibold">{l.name || '—'}</div><div className="text-3 text-[12px]">{qr?.business || l.email}</div></td>
                    <td className="py-2 pr-3"><span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full" style={{ background: PODS[l.pod]?.color }} />{podLabel(l.pod)}</span><div className="text-3 text-[12px]">{qr?.niche}</div></td>
                    <td className="py-2 pr-3"><Pill tone={STAGE[l.stage].tone}>{STAGE[l.stage].label}</Pill></td>
                    <td className="text-2 py-2 pr-3">{l.inbox}</td>
                    <td className="text-2 py-2 text-right">{ago(l.last_message_at ?? l.stage_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > 400 && <p className="text-3 mt-3 text-[12px]">Showing the 400 most recent. Search or filter to find others.</p>}
        </div>
      )}
    </Panel>
  );
}

/* ============================================================= Lead sheet */
function LeadSheet({ lead, q, onClose }: { lead: EmailLead | null; q?: QueueRow; onClose: () => void }) {
  const thread = useThread(lead?.id ?? null);
  const { update } = useEmailMutations();
  const toast = useToast();
  const [notes, setNotes] = useState<string | null>(null);
  const save = async (patch: Partial<EmailLead>) => {
    if (!lead) return;
    try { await update(lead.id, patch); toast({ title: 'Saved', tone: 'success' }); }
    catch (e) { toast({ title: 'Could not save', body: (e as Error).message, tone: 'danger' }); }
  };
  return (
    <Sheet open={!!lead} onClose={() => { setNotes(null); onClose(); }} width={720} title={lead ? (lead.name || lead.email) : ''}>
      {lead && (
        <div className="space-y-4">
          <div className="grid gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-2">
            <Info k="Email" v={lead.email} />
            <Info k="Business" v={q?.business || lead.business} />
            <Info k="Department" v={podLabel(lead.pod)} />
            <Info k="Niche" v={q?.niche} />
            <Info k="Came from" v={q ? (q.source === 'research' ? `Research (${q.found_on ?? ''})` : 'Our CRM') : ''} />
            <Info k="Country" v={q?.country} />
            <Info k="Sent from" v={lead.inbox} />
            <Info k="First emailed" v={lead.first_sent_at ? dateTime(lead.first_sent_at) : ''} />
            <Info k="Deadline" v={lead.deadline ? format(parseISO(lead.deadline), 'EEE d MMM') : ''} />
            <Info k="Website" v={q?.website} link={q?.website ? (q.website.startsWith('http') ? q.website : `https://${q.website}`) : undefined} />
            <Info k="Free item file" v={lead.deliverable_url} link={lead.deliverable_url || undefined} />
            <Info k="Drive folder" v={driveLink(lead.notes) ?? ''} link={driveLink(lead.notes) ?? undefined} />
          </div>
          {(q?.hook_text || q?.start_with) && (
            <div className="fill rounded-2xl p-3 text-[13px]">
              {q.hook_text && <div><b>Hook:</b> {q.hook_text} {q.hook_url && <a className="text-iris underline" href={q.hook_url} target="_blank" rel="noreferrer noopener">source</a>}</div>}
              {q.start_with && <div className="mt-1"><b>Start with:</b> {q.start_with}</div>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2 text-[13px] font-semibold">Stage</span>
            <Picker<Stage> value={lead.stage} onChange={(s) => save({ stage: s })} options={Object.entries(STAGE).map(([k, v]) => ({ value: k as Stage, label: v.label }))} />
          </div>
          <div>
            <Textarea label="Notes" rows={3} value={notes ?? lead.notes} onChange={(e) => setNotes(e.target.value)} />
            {notes != null && notes !== lead.notes && <Button className="mt-2" size="sm" variant="primary" onClick={() => save({ notes }).then(() => setNotes(null))}>Save notes</Button>}
          </div>
          <div>
            <h4 className="mb-2 text-[14px] font-bold">The whole thread</h4>
            {thread.isLoading ? <Skeleton className="h-40" /> : (
              <div className="space-y-2.5">
                {(thread.data ?? []).map((m) => (
                  <div key={m.id} className={clsx('rounded-2xl p-3 text-[13px]', m.direction === 'in' ? 'mr-8 bg-[var(--fill-2)]' : 'ml-8 bg-[rgba(124,92,255,0.10)]')}>
                    <div className="text-3 mb-1 flex justify-between gap-2 text-[11px] font-semibold">
                      <span>{m.direction === 'in' ? 'They wrote' : m.kind === 'reply waiting for approval' ? 'Draft · waiting for approval' : `We sent (${m.kind}) from ${m.inbox}`}</span>
                      <span>{dateTime(m.at)}</span>
                    </div>
                    {m.subject && <div className="mb-1 font-semibold">{m.subject}</div>}
                    <div className="whitespace-pre-wrap">{m.body}</div>
                  </div>
                ))}
                {thread.data?.length === 0 && <p className="text-3 text-[13px]">No emails stored yet.</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

function Info({ k, v, link }: { k: string; v?: string | null; link?: string }) {
  if (!v) return null;
  return (
    <div className="flex min-w-0 gap-2">
      <span className="text-3 w-28 shrink-0">{k}</span>
      {link ? <a href={link} target="_blank" rel="noreferrer noopener" className="truncate font-semibold text-iris underline">{v}</a> : <span className="truncate font-semibold">{v}</span>}
    </div>
  );
}

/* ============================================================= Analytics */
interface Agg { people: number; sent: number; replied: number; yes: number; answered: number; built: number; delivered: number; booked: number; won: number; no: number }
const zero = (): Agg => ({ people: 0, sent: 0, replied: 0, yes: 0, answered: 0, built: 0, delivered: 0, booked: 0, won: 0, no: 0 });

function Analytics({ leads, messages, queue, byEmail }: { leads: EmailLead[]; messages?: EmailMessage[]; queue?: QueueRow[]; byEmail: Map<string, QueueRow> }) {
  const [range, setRange] = useState<Range>('30');
  const days = range === 'today' ? 1 : range === 'all' ? 3650 : Number(range);
  const from = range === 'all' ? '0000' : daysAgoPk(days - 1);

  const a = useMemo(() => {
    if (!messages || !queue) return null;
    const inRange = messages.filter((m) => pkDay(m.at) >= from);
    const sends = inRange.filter(isSend);
    const replies = inRange.filter((m) => m.direction === 'in');
    const cohort = leads.filter((l) => l.first_sent_at && pkDay(l.first_sent_at) >= from);
    const repliedIds = new Set(messages.filter((m) => m.direction === 'in').map((m) => m.email_lead_id));

    const tally = (rows: EmailLead[]) => {
      const t = zero();
      for (const l of rows) {
        t.people += 1;
        if (repliedIds.has(l.id) || l.last_reply_at) t.replied += 1;
        if (l.stage === 'replied_no') t.no += 1;
        if (YES_STAGES.includes(l.stage)) t.yes += 1;
        if (reached(l.stage, 'ready_to_build')) t.answered += 1;
        if (reached(l.stage, 'built')) t.built += 1;
        if (reached(l.stage, 'delivered')) t.delivered += 1;
        if (reached(l.stage, 'booked')) t.booked += 1;
        if (l.stage === 'won') t.won += 1;
      }
      return t;
    };
    const total = tally(cohort);
    total.sent = sends.length;

    // Per day
    const nDays = Math.min(days, 60);
    const dayKeys = Array.from({ length: nDays }, (_, i) => daysAgoPk(nDays - 1 - i));
    const perDay = new Map(dayKeys.map((d) => [d, { sent: 0, first: 0, replies: 0 }]));
    for (const m of messages) {
      const d = perDay.get(pkDay(m.at)); if (!d) continue;
      if (isSend(m)) { d.sent += 1; if (m.kind === 'email 1') d.first += 1; }
      if (m.direction === 'in') d.replies += 1;
    }

    // By department
    const dept = new Map<string, Agg & { queued: number; loaded: number }>();
    const dg = (p: string) => { if (!dept.has(p)) dept.set(p, { ...zero(), queued: 0, loaded: 0 }); return dept.get(p)!; };
    for (const p of Object.keys(PODS)) dg(p);
    for (const q of queue) { const d = dg(q.pod); if (q.status === 'queued') d.queued += 1; if (q.status === 'loaded') d.loaded += 1; }
    for (const [p, rows] of group(cohort, (l) => l.pod)) Object.assign(dg(p), tally(rows), { queued: dg(p).queued, loaded: dg(p).loaded });
    for (const m of sends) dg(m.pod).sent += 1;

    // By niche, inbox, source
    const niche = [...group(cohort, (l) => { const q = byEmail.get(l.email.toLowerCase()); return `${l.pod}|${q?.niche || q?.department || 'Unknown'}`; })]
      .map(([k, rows]) => ({ key: k, pod: k.split('|')[0], niche: k.split('|')[1], ...tally(rows) })).sort((x, y) => y.people - x.people);
    const inboxSends = new Map<string, number>();
    for (const m of sends) inboxSends.set(m.inbox, (inboxSends.get(m.inbox) ?? 0) + 1);
    const inbox = [...group(cohort, (l) => l.inbox || '—')].map(([k, rows]) => ({ key: k, ...tally(rows), sent: inboxSends.get(k) ?? 0 }))
      .sort((x, y) => y.sent - x.sent);
    const source = [...group(cohort, (l) => byEmail.get(l.email.toLowerCase())?.source ?? 'unknown')].map(([k, rows]) => ({ key: k, ...tally(rows) }));

    // Replies by intent
    const intents = [...group(replies, (m) => m.intent || 'other')].map(([k, rows]) => ({ key: k, value: rows.length })).sort((x, y) => y.value - x.value);

    // Speed: hours from first email to their reply
    const hrs = cohort.filter((l) => l.first_sent_at && l.last_reply_at)
      .map((l) => (new Date(l.last_reply_at!).getTime() - new Date(l.first_sent_at!).getTime()) / 3.6e6).filter((h) => h >= 0).sort((x, y) => x - y);
    const median = hrs.length ? hrs[Math.floor(hrs.length / 2)] : null;

    // Research added per night
    const research = Array.from({ length: 14 }, (_, i) => daysAgoPk(13 - i)).map((d) => ({
      d, n: queue.filter((q) => q.source === 'research' && q.found_on === d).length,
    }));
    const queuedLeft = queue.filter((q) => q.status === 'queued').length;
    const overdueNow = leads.filter(overdue).length;
    return { total, replies: replies.length, perDay: [...perDay.entries()], dept: [...dept.entries()], niche, inbox, source, intents, median, research, queuedLeft, overdueNow };
  }, [messages, queue, leads, byEmail, from, days]);

  if (!a) return <Skeleton className="h-[600px]" />;
  const t = a.total;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-2 text-[13px]">People are counted by the day they were first emailed (Pakistan time). Emails sent and replies are counted by the day they happened.</p>
        <Segmented value={range} onChange={setRange} options={[
          { value: 'today', label: 'Today' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: 'all', label: 'All time' },
        ]} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Emails sent" value={count(t.sent)} sub={`${count(t.people)} new people`} icon={<Mail className="size-4" />} accent="#0A84FF" />
        <Stat label="Replied" value={count(t.replied)} sub={`${rate(t.replied, t.people)} reply rate`} icon={<Inbox className="size-4" />} accent="#5AB8FF" />
        <Stat label="Said yes" value={count(t.yes)} sub={`${rate(t.yes, t.people)} of people`} icon={<ThumbsUp className="size-4" />} accent="#7C5CFF" />
        <Stat label="Answered" value={count(t.answered)} sub={`${rate(t.answered, t.yes)} of yeses`} icon={<Sparkles className="size-4" />} accent="#FF9F0A" />
        <Stat label="Built" value={count(t.built)} sub={`${a.overdueNow} overdue now`} icon={<Hammer className="size-4" />} accent="#F08A4B" />
        <Stat label="Delivered" value={count(t.delivered)} sub={`${rate(t.delivered, t.yes)} of yeses`} icon={<Send className="size-4" />} accent="#2FB98C" />
        <Stat label="Calls booked" value={count(t.booked)} sub={`${rate(t.booked, t.delivered)} of delivered`} icon={<CalendarCheck className="size-4" />} accent="#30C46C" />
        <Stat label="Won" value={count(t.won)} sub={`${rate(t.won, t.booked)} of calls`} icon={<Trophy className="size-4" />} accent="#E5508F" />
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.6fr_1fr]">
        <Panel>
          <PanelHeader title="Emails sent per day" sub={`Target ${DAILY_QUOTA} a day across the 6 departments. Hover a day for first emails, follow-ups and replies.`} />
          <ColumnChart ariaLabel="Emails sent per day" height={240} reference={{ value: DAILY_QUOTA, label: `Target ${DAILY_QUOTA}` }}
            data={a.perDay.map(([d, v]) => ({
              key: d, label: format(parseISO(d), 'EEE d MMM'), value: v.sent,
              detail: [{ name: 'First emails', value: String(v.first) }, { name: 'Follow-ups', value: String(v.sent - v.first) }, { name: 'Replies in', value: String(v.replies) }],
            }))} />
        </Panel>
        <Panel>
          <PanelHeader title="The path to a call" sub="People first emailed in the range. % = share of the step above." />
          <BarList max={Math.max(1, t.people)} rows={[
            { key: 'e', label: 'Emailed', value: t.people },
            { key: 'r', label: 'Replied', value: t.replied, sub: rate(t.replied, t.people) },
            { key: 'y', label: 'Said yes to the free item', value: t.yes, sub: rate(t.yes, t.replied) },
            { key: 'a', label: 'Answered the questions', value: t.answered, sub: rate(t.answered, t.yes) },
            { key: 'b', label: 'Free item built', value: t.built, sub: rate(t.built, t.answered) },
            { key: 'd', label: 'Delivered', value: t.delivered, sub: rate(t.delivered, t.built) },
            { key: 'k', label: 'Call booked', value: t.booked, sub: rate(t.booked, t.delivered) },
            { key: 'w', label: 'Won', value: t.won, sub: rate(t.won, t.booked) },
          ]} />
        </Panel>
      </div>

      <Panel>
        <PanelHeader title="By department" sub="Queue left and runway are live; the rest is for the range." />
        <Table head={['Department', 'Queue left', 'Runway', 'Emails sent', 'People', 'Replied', 'Reply %', 'Yes', 'Yes %', 'Built', 'Delivered', 'Booked', 'Won']}
          rows={a.dept.map(([p, d]) => [
            <span key="n" className="inline-flex items-center gap-1.5 font-semibold"><span className="size-2 rounded-full" style={{ background: PODS[p]?.color }} />{podLabel(p)}</span>,
            count(d.queued), runway(d.queued, PODS[p]?.quota), count(d.sent), count(d.people), count(d.replied), rate(d.replied, d.people), count(d.yes), rate(d.yes, d.people),
            count(d.built), count(d.delivered), count(d.booked), count(d.won),
          ])} />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel>
          <PanelHeader title="By niche" sub="Which niches say yes. Decide the day-30 and day-60 cuts from here." />
          <Table head={['Niche', 'Department', 'People', 'Reply %', 'Yes', 'Yes %', 'Booked']}
            rows={a.niche.slice(0, 40).map((n) => [n.niche, podLabel(n.pod), count(n.people), rate(n.replied, n.people), count(n.yes), rate(n.yes, n.people), count(n.booked)])} />
        </Panel>
        <Panel>
          <PanelHeader title="By inbox" sub="A sudden drop in replies from one inbox can mean it's landing in spam." />
          <Table head={['Inbox', 'Emails sent', 'People', 'Reply %', 'Yes', 'Said no']}
            rows={a.inbox.map((n) => [n.key, count(n.sent), count(n.people), rate(n.replied, n.people), count(n.yes), count(n.no)])} />
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel>
          <PanelHeader title="Where the leads came from" sub="Our own CRM vs the nightly research" />
          <Table head={['Source', 'People', 'Reply %', 'Yes %', 'Booked']}
            rows={a.source.map((s) => [s.key === 'crm' ? 'Our CRM' : s.key === 'research' ? 'Research' : 'Unknown', count(s.people), rate(s.replied, s.people), rate(s.yes, s.people), count(s.booked)])} />
          <div className="text-2 mt-4 text-[13px]">Still queued: <b>{count(a.queuedLeft)}</b> · Median time to a reply: <b>{a.median == null ? '–' : a.median < 48 ? `${Math.round(a.median)} h` : `${Math.round(a.median / 24)} days`}</b></div>
        </Panel>
        <Panel>
          <PanelHeader title="What the replies were" sub="As Sellbird read them" />
          {a.intents.length ? <BarList rows={a.intents.map((i) => ({ key: i.key, label: i.key.replace(/_/g, ' '), value: i.value, sub: rate(i.value, a.replies) }))} /> : <p className="text-3 text-[13px]">No replies in this range.</p>}
        </Panel>
        <Panel>
          <PanelHeader title="New leads from research" sub="Added each night, last 14 days" />
          <ColumnChart ariaLabel="Research leads added per night" height={200}
            data={a.research.map((r) => ({ key: r.d, label: format(parseISO(r.d), 'EEE d MMM'), value: r.n }))} />
        </Panel>
      </div>
    </div>
  );
}

function group<T>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k)!.push(r); }
  return m;
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  if (!rows.length) return <p className="text-3 text-[13px]">No data in this range yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead className="text-3 text-[11px] uppercase tracking-wide [.midnight_&]:normal-case [.midnight_&]:tracking-normal">
          <tr>{head.map((h, i) => <th key={h} className={clsx('pb-2 font-semibold', i ? 'text-right' : 'text-left')}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-[var(--fill-2)]">
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={clsx('tabular py-2', j ? 'pl-3 text-right' : 'pr-3')}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function runway(queued: number, quota = 1) {
  const d = Math.floor(queued / Math.max(1, quota));
  return d === 1 ? '1 day' : `${count(d)} days`;
}
