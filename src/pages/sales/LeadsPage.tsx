import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LayoutGroup, motion } from 'framer-motion';
import clsx from 'clsx';
import { ChevronRight, Clock, Phone, PhoneCall, Search } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useSettings } from '@/data/common';
import {
  logLeadAction, OUTCOME_TONE, outcomeMap, useFilterOptions, useLeadList, useOutcomes, useSalesRefresh, type LeadListFilters,
} from '@/data/sales';
import { contactsOf, zoomCallHref } from '@/lib/phones';
import { useZoomLink } from '@/lib/zoomLaunch';
import type { Lead } from '@/lib/types';
import { Agent } from '@/agent/Agent';
import { Button, Empty, Input, PageHeader, Panel, Picker, Pill, Segmented, Sheet, Skeleton, Spinner, type Tone } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { LeadCard } from '@/sales/LeadCard';
import { OutreachPanel } from '@/sales/OutreachPanel';
import { OutcomeForm, type OutcomePayload } from '@/sales/OutcomeForm';
import { ago, count, dayShort, friendly } from '@/lib/format';
import { celebrate } from '@/lib/celebrate';
import { useOpenLeadFromLink } from '@/data/search';
import { useLook } from '@/m/look';
import { MidnightLeads } from '@/m/sales/Leads';
import { useLater } from '@/sales/later';
import { LocalTime } from '@/sales/LocalTime';

export default function LeadsPage() {
  const { midnight } = useLook();
  // The phone look triages leads on a swipe deck; its list view and lead sheet are this page's own.
  return midnight ? <MidnightLeads Row={LeadRow} Detail={LeadDetail} /> : <ClassicLeadsPage />;
}

function ClassicLeadsPage() {
  const { agent } = useAuth();
  const [f, setF] = useState<LeadListFilters>({ q: '', stage: 'all', service: null, platform: null });
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Lead | null>(null);
  useOpenLeadFromLink(setOpen); // ?lead=<id>, from Search
  const list = useLeadList(f);
  const options = useFilterOptions();
  const outcomes = useOutcomes();
  const settings = useSettings();
  const zoomLink = useZoomLink();
  const map = useMemo(() => outcomeMap(outcomes.data), [outcomes.data]);
  // Leads put off with "Later" leave the list for this visit (Undo brings them back), as on the phone look's deck.
  const [gone, setGone] = useState<Set<number>>(new Set());
  const unGone = useCallback((id: number) => setGone((s) => { const n = new Set(s); n.delete(id); return n; }), []);
  const skip = useLater(unGone);
  const later = (lead: Lead) => { setGone((s) => new Set(s).add(lead.id)); skip.later(lead); };
  const loaded = useMemo(() => list.data?.pages.flatMap((p) => p.rows) ?? [], [list.data]);
  const rows = useMemo(() => loaded.filter((l) => !gone.has(l.id)), [loaded, gone]);
  // The count leaves out the leads put off with Later while they're off the list, as the phone look's deck does.
  const total = Math.max(0, (list.data?.pages[0]?.total ?? 0) - (loaded.length - rows.length));
  const sentinel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [params, setParams] = useSearchParams();
  // A waiting Later is saved before a call is logged, so the writes keep their order.
  const openLead = (l: Lead) => { skip.flush(); setOpen(l); };
  // Call from the row: Zoom opens, and so does the lead's card, ready to log how it went.
  const call = (l: Lead, number: string) => { zoomLink('call', number); openLead(l); };

  // Search as you type, without a request per keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => setF((cur) => ({ ...cur, q })), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  // The Dialer's "Search my leads" lands here with ?find=1.
  useEffect(() => {
    if (!params.get('find')) return;
    search.current?.focus();
    setParams((p) => { p.delete('find'); return p; }, { replace: true });
  }, [params, setParams]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [list]);

  return (
    <>
      <PageHeader
        title="My leads"
        sub={list.isLoading ? 'Loading your leads…' : `${count(total)} leads${f.stage !== 'all' || f.service || f.platform || f.q ? ' match' : ' assigned to you'}. Tap one to open its card.`}
      />

      <Panel className="mb-5 !p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            ref={search}
            className="min-w-[220px] flex-1"
            placeholder="Search name, number, email or service"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            leading={<Search className="size-4" />}
          />
          <Segmented
            value={f.stage}
            onChange={(stage) => setF({ ...f, stage })}
            options={[
              { value: 'all', label: 'All' },
              { value: 'due', label: 'Due now' },
              { value: 'queue', label: 'In queue' },
              { value: 'pipeline', label: 'Pipeline' },
              { value: 'closed', label: 'Closed' },
            ]}
          />
          <Picker
            className="w-[200px]"
            value={f.service ?? '__all'}
            onChange={(v) => setF({ ...f, service: v === '__all' ? null : v })}
            options={[{ value: '__all', label: 'All services' }, ...(options.data?.services ?? []).map((s) => ({ value: s.value, label: s.value, hint: `${s.count} leads` }))]}
          />
          <Picker
            className="w-[170px]"
            align="right"
            value={f.platform ?? '__all'}
            onChange={(v) => setF({ ...f, platform: v === '__all' ? null : v })}
            options={[{ value: '__all', label: 'All platforms' }, ...(options.data?.platforms ?? []).map((s) => ({ value: s.value, label: s.value, hint: `${s.count} leads` }))]}
          />
        </div>
      </Panel>

      <LayoutGroup>
        {list.isLoading ? (
          <div className="space-y-2">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[72px] rounded-[22px]" />)}</div>
        ) : rows.length === 0 ? (
          <Panel><Empty art={<Agent config={agent} size={120} mood="sleepy" />} title="No leads here" body="Try another filter, or ask your admin to assign you more." /></Panel>
        ) : (
          <div className="space-y-2">
            {rows.map((l, i) => (
              <ClassicLeadRow key={l.id} lead={l} index={i} statusLabel={map.get(l.status)?.short_label} statusTone={OUTCOME_TONE[map.get(l.status)?.tone ?? 'neutral']} maxAttempts={settings.data?.max_attempts ?? 4}
                onOpen={() => openLead(l)} onCall={(n) => call(l, n)} onLater={() => later(l)} />
            ))}
            <div ref={sentinel} className="grid place-items-center py-6">{list.isFetchingNextPage && <Spinner />}</div>
          </div>
        )}

        <Sheet open={!!open} onClose={() => setOpen(null)} layoutId={open ? `lead-${open.id}` : undefined} width={1040}>
          {open && <LeadDetail lead={open} onDone={() => setOpen(null)} onLater={() => { setOpen(null); later(open); }} />}
        </Sheet>
      </LayoutGroup>
    </>
  );
}

/** The list row (also the phone look's list view): name, number, service, calls so far and where it stands. */
function LeadRow({
  lead, index, statusLabel, statusTone, maxAttempts, onOpen,
}: { lead: Lead; index: number; statusLabel?: string; statusTone?: Tone; maxAttempts: number; onOpen: () => void }) {
  return (
    <motion.button
      layoutId={`lead-${lead.id}`}
      type="button"
      onClick={onOpen}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index % 40, 12) * 0.018 }}
      whileTap={{ scale: 0.985 }}
      className="glass flex w-full items-center gap-4 rounded-[22px] px-4 py-3 text-left hover:bg-[var(--glass-strong)]"
    >
      <RowBody lead={lead} statusLabel={statusLabel} statusTone={statusTone} maxAttempts={maxAttempts} />
      <ChevronRight className="text-3 size-4 shrink-0" />
    </motion.button>
  );
}

/**
 * The classic list's row: the same row, with their time next to the number, and Call (Zoom) and Later at the end,
 * the phone look's swipe-deck buttons. Leads off the dialer (closed) get neither.
 */
function ClassicLeadRow({
  lead, index, statusLabel, statusTone, maxAttempts, onOpen, onCall, onLater,
}: { lead: Lead; index: number; statusLabel?: string; statusTone?: Tone; maxAttempts: number; onOpen: () => void; onCall: (number: string) => void; onLater: () => void }) {
  const phone = contactsOf(lead).phones[0];
  const dialing = lead.stage !== 'closed';
  return (
    <motion.div
      layoutId={`lead-${lead.id}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index % 40, 12) * 0.018 }}
      className="glass flex w-full items-center gap-2 rounded-[22px] pr-3 hover:bg-[var(--glass-strong)] sm:gap-3"
    >
      <motion.button type="button" onClick={onOpen} whileTap={{ scale: 0.985 }} className="flex min-w-0 flex-1 items-center gap-4 rounded-[22px] py-3 pl-4 text-left">
        {/* Below a wide screen the call count gives its room to the buttons, which keep only their icons. */}
        <RowBody lead={lead} statusLabel={statusLabel} statusTone={statusTone} maxAttempts={maxAttempts} time={<LocalTime lead={lead} />} attemptsClassName="hidden w-[140px] shrink-0 xl:block" />
      </motion.button>
      <div className="flex shrink-0 items-center gap-1.5">
        {dialing && phone ? (
          <a href={zoomCallHref(phone, lead.country)} onClick={() => onCall(phone)} aria-label={`Call ${lead.name || 'this lead'} in Zoom`} title={`Call ${phone} in Zoom`}
            className="inline-flex h-8 w-9 items-center justify-center gap-1.5 rounded-xl bg-[#0B5CFF] text-[13px] font-bold text-white hover:brightness-110 xl:w-[76px]">
            <PhoneCall className="size-3.5" /><span className="max-xl:sr-only">Call</span>
          </a>
        ) : <span aria-hidden className="w-9 xl:w-[76px]" />}
        {dialing ? (
          <Button size="sm" variant="glass" icon={<Clock className="size-3.5" />} onClick={onLater} aria-label={`Later: skip ${lead.name || 'this lead'} for now`}
            title="Later: skip for now, it comes back after your other cards" className="w-9 !px-0 xl:w-[84px]">
            <span className="max-xl:sr-only">Later</span>
          </Button>
        ) : <span aria-hidden className="w-9 xl:w-[84px]" />}
      </div>
    </motion.div>
  );
}

function RowBody({ lead, statusLabel, statusTone, maxAttempts, time, attemptsClassName = 'hidden w-[140px] shrink-0 sm:block' }:
  { lead: Lead; statusLabel?: string; statusTone?: Tone; maxAttempts: number; time?: ReactNode; attemptsClassName?: string }) {
  const due = lead.next_action_at && Date.parse(lead.next_action_at) <= Date.now() && lead.stage !== 'closed';
  return (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-[15px] font-bold">{lead.name || 'Unnamed lead'}</span>
          {due && <Pill tone="warn" solid>Due</Pill>}
        </div>
        <div className="text-2 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
          {contactsOf(lead).phones[0] && <span className="tabular inline-flex items-center gap-1 font-mono"><Phone className="size-3" />{contactsOf(lead).phones[0]}</span>}
          {time}
          {lead.service && <span className="max-w-[260px] truncate" title={lead.service}>{lead.service}</span>}
          {lead.platform && <span className="text-3">{lead.platform}</span>}
          <span className="text-3">Enquired {dayShort(lead.lead_date)}</span>
        </div>
      </div>
      <div className={attemptsClassName}>
        <AttemptDots n={lead.attempts} max={maxAttempts} />
        <div className="text-3 mt-1 text-[12px]">
          {lead.next_action_at && lead.stage !== 'closed' ? `Next: ${friendly(lead.next_action_at)}` : lead.last_attempt_at ? `Last call ${ago(lead.last_attempt_at)}` : 'Not called yet'}
        </div>
      </div>
      <div className="w-[120px] shrink-0 text-right">
        {lead.status === 'new' ? <Pill tone="iris">New</Pill> : <Pill tone={statusTone}>{statusLabel ?? lead.status}</Pill>}
      </div>
    </>
  );
}

export function AttemptDots({ n, max }: { n: number; max: number }) {
  return (
    <div className="flex items-center gap-1" title={`${n} call${n === 1 ? '' : 's'}`}>
      {Array.from({ length: Math.min(Math.max(max, n), 8) }, (_, i) => (
        <span key={i} className={clsx('h-1.5 flex-1 rounded-full', i < n ? 'bg-iris' : 'bg-[var(--fill-2)]')} />
      ))}
    </div>
  );
}

/** The lead's sheet. `onLater` (classic) adds Later beside "Log a call"; the classic look also shows their time. */
export function LeadDetail({ lead: initial, onDone, onLater }: { lead: Lead; onDone: () => void; onLater?: () => void }) {
  const { midnight } = useLook();
  const [lead, setLead] = useState(initial);
  if (initial.id !== lead.id) setLead(initial);
  const outcomes = useOutcomes();
  const settings = useSettings();
  const refresh = useSalesRefresh();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const map = useMemo(() => outcomeMap(outcomes.data), [outcomes.data]);

  const submit = async (p: OutcomePayload) => {
    setBusy(true);
    try {
      const res = await logLeadAction({ leadId: lead.id, action: 'call', ...p });
      refresh(res.today);
      if (p.outcome === 'meeting_booked' || p.outcome === 'won') celebrate();
      toast({ title: 'Call logged', body: `${lead.name || 'Lead'} — ${map.get(p.outcome)?.label}`, tone: 'success' });
      onDone();
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 pt-4 lg:grid-cols-[1.2fr_1fr]">
      <div className="space-y-5">
        <LeadCard lead={lead} outcomes={map} maxAttempts={settings.data?.max_attempts ?? 4} compact onEdited={setLead} localTime={!midnight} />
        <OutreachPanel lead={lead} />
      </div>
      {lead.stage === 'closed' && !['contact_not_established', 'voicemail', 'contact_established'].includes(lead.status) ? (
        <div className="fill h-fit rounded-[24px] p-5 text-[14px]">
          <b>This lead is off the dialer</b> ({map.get(lead.status)?.label ?? lead.closed_reason}).
          <p className="text-2 mt-1">
            {lead.closed_reason === 'do_not_call' ? 'They asked not to be called. It never comes back, for anyone.'
              : lead.closed_reason === 'won' ? 'Closed won. They are a client now.'
                : lead.closed_reason === 'duplicate' ? (lead.last_comment?.startsWith('Meeting set') || lead.last_comment?.includes('meeting set')
                  ? `${lead.last_comment}, so this copy stopped.` : 'This was a second copy of the same client, so it was closed.')
                  : 'Ask your admin to bring it back if it deserves another round.'}
          </p>
        </div>
      ) : (
        <div className="fill h-fit rounded-[24px] p-5">
          {onLater && lead.stage !== 'closed' ? (
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-[15px] font-bold">Log a call</h3>
              <Button size="sm" variant="glass" icon={<Clock className="size-3.5" />} onClick={onLater} disabled={busy} title="Skip for now: it comes back after your other cards">Later</Button>
            </div>
          ) : <h3 className="mb-4 text-[15px] font-bold">Log a call</h3>}
          <OutcomeForm lead={lead} outcomes={outcomes.data ?? []} busy={busy} onSubmit={submit} submitLabel="Save call" autoFocusKeys={false} />
        </div>
      )}
    </div>
  );
}
