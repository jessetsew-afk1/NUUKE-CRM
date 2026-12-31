/**
 * Midnight Leads (the "Leads (swipe to triage)" board): my leads as a stack of white cards. Swipe right, or the
 * mint check, once you've called, and say how it went; swipe left, or the amber clock, to leave it for later
 * (the dialer's Skip, with a moment to undo); the white phone calls them in Zoom. Tap a card for all of it.
 * The search button holds the classic filters, and the list button shows the classic list.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useOpenLeadFromLink } from '@/data/search';
import { useSearchParams } from 'react-router-dom';
import { animate, motion, useMotionValue, useTransform, type PanInfo } from 'framer-motion';
import clsx from 'clsx';
import { Check, Clock, Layers, List, Search, X } from 'lucide-react';
import { useSettings } from '@/data/common';
import { logLeadAction, OUTCOME_TONE, outcomeMap, useFilterOptions, useLeadList, useOutcomes, useSalesRefresh, type LeadListFilters } from '@/data/sales';
import { contactsOf, zoomCallHref } from '@/lib/phones';
import { useZoomLink } from '@/lib/zoomLaunch';
import { fmtIn, guessZone } from '@/lib/timezones';
import type { Lead, LeadOutcome } from '@/lib/types';
import { count, dayShort, firstName } from '@/lib/format';
import { celebrate } from '@/lib/celebrate';
import { Picker, Sheet, Skeleton, Spinner, type Tone } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { attemptLabel, parseQuery } from '@/sales/LeadCard';
import { OutcomeForm, type OutcomePayload } from '@/sales/OutcomeForm';
import { draftForLead } from '@/sales/MeetingFields';
import { BigTitle } from '@/m/ui';
import { Layer, PaperSheet, RoundButton } from '@/m/sheet';
import { PaperButton, PaperChips, PaperField, PaperLabel } from '@/m/paper';

/** The classic page's own list row and lead sheet, handed in so the list view and "open the card" stay the same. */
export interface RowProps { lead: Lead; index: number; statusLabel?: string; statusTone?: Tone; maxAttempts: number; onOpen: () => void }
export interface DetailProps { lead: Lead; onDone: () => void }

type Stage = LeadListFilters['stage'];
const STAGES: { v: Stage; label: string }[] = [
  { v: 'open', label: 'To call' }, { v: 'due', label: 'Due now' }, { v: 'queue', label: 'In queue' },
  { v: 'pipeline', label: 'Pipeline' }, { v: 'closed', label: 'Closed' }, { v: 'all', label: 'All' },
];
const START: LeadListFilters = { q: '', stage: 'open', service: null, platform: null };
const VIEW_KEY = 'nuuke-leads-view';
/** How long "Later" waits before it's saved, so Undo can take it back. Matches the toast. */
const UNDO_MS = 4500;

/** What the big-type chooser says for each outcome (the board's words), in the order it lists them. */
const SAY: [string, string][] = [
  ['meeting_booked', 'Booked a meeting'], ['busy_callback', 'Call me back'], ['interested', 'Interested'], ['contact_established', 'We talked'],
  ['contact_not_established', 'No answer'], ['voicemail', 'Left a voicemail'], ['not_interested', 'Not interested'], ['invalid_number', 'Wrong number'],
];
/** Outcomes that need a time, a meeting or an amount go to the full form, with that outcome picked. */
const needsForm = (o: LeadOutcome) => o.effect === 'callback' || o.key === 'meeting_booked' || o.key === 'won';

export function MidnightLeads({ Row, Detail }: { Row: ComponentType<RowProps>; Detail: ComponentType<DetailProps> }) {
  const [params, setParams] = useSearchParams();
  const [f, setF] = useState<LeadListFilters>(START);
  const [q, setQ] = useState('');
  const [view, setView] = useState<'deck' | 'list'>(() => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'deck'; } catch { return 'deck'; } });
  const [finding, setFinding] = useState(false);
  const [open, setOpen] = useState<Lead | null>(null);
  useOpenLeadFromLink(setOpen); // ?lead=<id>, from Search
  const [gone, setGone] = useState<Set<number>>(new Set());
  const [fly, setFly] = useState<{ id: number; dir: 'left' | 'right' } | null>(null);
  const [asking, setAsking] = useState<Lead | null>(null);
  const [form, setForm] = useState<{ lead: Lead; outcome: string | null } | null>(null);
  const [calling, setCalling] = useState<{ lead: Lead; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useLeadList(f);
  const outcomes = useOutcomes();
  const settings = useSettings();
  const refresh = useSalesRefresh();
  const toast = useToast();
  const zoomLink = useZoomLink();
  const map = useMemo(() => outcomeMap(outcomes.data), [outcomes.data]);
  const maxAttempts = settings.data?.max_attempts ?? 4;
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.rows) ?? [], [list.data]);
  const total = list.data?.pages[0]?.total ?? 0;
  const deck = useMemo(() => rows.filter((l) => l.stage !== 'closed' && !gone.has(l.id)), [rows, gone]);
  const top = deck[0];
  const filtered = !!(f.q || f.service || f.platform);
  const sentinel = useRef<HTMLDivElement>(null);

  // Search as you type, without a request per keystroke (as on the classic page).
  useEffect(() => {
    const t = window.setTimeout(() => setF((cur) => ({ ...cur, q })), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  useEffect(() => { try { localStorage.setItem(VIEW_KEY, view); } catch { /* private mode */ } }, [view]);
  // The Dialer's search button lands here with ?find=1.
  useEffect(() => {
    if (!params.get('find')) return;
    setFinding(true);
    setParams((p) => { p.delete('find'); return p; }, { replace: true });
  }, [params, setParams]);

  // Keep the stack topped up from the next page.
  useEffect(() => {
    if (view === 'deck' && deck.length < 5 && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
  }, [view, deck.length, list]);
  // The list view loads more as it scrolls, like the classic page.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || view !== 'list') return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [list, view]);

  /* --------------------------------------------------------------- later = skip */
  // "Later" is the dialer's Skip. It's saved after the toast's Undo has had its moment, or straight away on leaving.
  const pending = useRef<{ lead: Lead; t: number } | null>(null);
  // Through refs, so the save can outlive this screen (leaving it saves at once) without re-running effects.
  const latest = useRef({ refresh, toast });
  latest.current = { refresh, toast };
  const commitSkip = useCallback((lead: Lead) => {
    if (pending.current?.lead.id === lead.id) { window.clearTimeout(pending.current.t); pending.current = null; }
    logLeadAction({ leadId: lead.id, action: 'skip' })
      .then((res) => latest.current.refresh(res.today))
      .catch((e: Error) => {
        latest.current.toast({ title: e.message, tone: 'danger' });
        setGone((s) => { const n = new Set(s); n.delete(lead.id); return n; });
      });
  }, []);
  const flushSkip = useCallback(() => { if (pending.current) commitSkip(pending.current.lead); }, [commitSkip]);
  useEffect(() => () => flushSkip(), [flushSkip]);

  const remove = (id: number) => setGone((s) => new Set(s).add(id));
  const later = (lead: Lead | undefined) => {
    if (!lead || busy || fly) return;
    flushSkip();
    setFly({ id: lead.id, dir: 'left' });
    window.setTimeout(() => { remove(lead.id); setFly(null); }, 320);
    pending.current = { lead, t: window.setTimeout(() => commitSkip(lead), UNDO_MS) };
    toast({
      title: `Later · ${lead.name || 'Unnamed lead'}`, body: 'Skipped for now: it comes back after your other cards.', tone: 'info', duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          if (pending.current?.lead.id !== lead.id) return;
          window.clearTimeout(pending.current.t);
          pending.current = null;
          setGone((s) => { const n = new Set(s); n.delete(lead.id); return n; });
        },
      },
    });
  };

  /* -------------------------------------------------------------- called = log */
  const called = (lead: Lead | undefined) => {
    if (!lead || busy || fly) return;
    flushSkip();
    setCalling(null);
    setFly({ id: lead.id, dir: 'right' });
    setAsking(lead);
  };
  const putBack = () => { setAsking(null); setForm(null); setFly(null); };
  const submit = async (lead: Lead, p: OutcomePayload) => {
    setBusy(true);
    try {
      const res = await logLeadAction({ leadId: lead.id, action: 'call', ...p });
      refresh(res.today);
      if (p.outcome === 'meeting_booked' || p.outcome === 'won') celebrate();
      toast({ title: `Called · ${lead.name || 'Lead'}`, body: map.get(p.outcome)?.label, tone: 'success' });
      remove(lead.id);
      setAsking(null); setForm(null); setFly(null);
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const pick = (lead: Lead, o: LeadOutcome | null) => {
    if (!o || needsForm(o)) { setAsking(null); setForm({ lead, outcome: o?.key ?? null }); return; }
    // The same payload the form sends when nothing else is filled in.
    void submit(lead, { outcome: o.key, comment: null, followupAt: null, meetingAt: null, meetingMinutes: Number(draftForLead(lead).minutes), dealAmount: null, meeting: null });
  };

  /* --------------------------------------------------------------------- calling */
  const phone = top ? contactsOf(top).phones[0] : undefined;
  const call = (lead: Lead, number: string) => { zoomLink('call', number); setCalling({ lead, at: Date.now() }); };
  // Back from a call in Zoom: ask how it went.
  const hiddenAt = useRef(0);
  useEffect(() => {
    if (!calling) return;
    const on = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now();
      else if (hiddenAt.current && Date.now() - hiddenAt.current > 3000) { hiddenAt.current = 0; called(calling.lead); }
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  });

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (view !== 'deck' || asking || form || open || finding) return;
      const el = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); called(top); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); later(top); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const deckStage = f.stage !== 'closed';
  const loose = list.data?.pages.flatMap((p) => p.rows).filter((l) => gone.has(l.id)).length ?? 0;
  const left = Math.max(0, total - loose);
  const sub = list.isLoading ? 'Loading your leads\u2026' : view === 'list'
    ? `${count(total)} lead${total === 1 ? '' : 's'}${filtered || f.stage !== 'all' ? ` · ${STAGES.find((s) => s.v === f.stage)?.label.toLowerCase()}` : ''} · tap one to open it`
    : !deckStage ? 'Closed leads are off the dialer'
      : <><b className="text-white">{f.stage === 'all' ? `${deck.length}${list.hasNextPage ? '+' : ''}` : count(left)}</b>{` to call${filtered ? ' that match' : ''} · swipe right when called`}</>;

  return (
    <div className="mx-auto max-w-[640px]">
      <BigTitle sub={sub}
        right={(
          <>
            <RoundButton label={view === 'deck' ? 'Show as a list' : 'Show as cards'} onClick={() => setView(view === 'deck' ? 'list' : 'deck')}>
              {view === 'deck' ? <List className="size-5" strokeWidth={2.2} /> : <Layers className="size-5" strokeWidth={2.2} />}
            </RoundButton>
            <span className="relative">
              <RoundButton label="Search and filter leads" onClick={() => setFinding(true)}><Search className="size-5" strokeWidth={2.2} /></RoundButton>
              {(filtered || f.stage !== START.stage) && <span aria-hidden className="pointer-events-none absolute right-0.5 top-0.5 size-2.5 rounded-full bg-iris ring-2 ring-black" />}
            </span>
          </>
        )}>Leads</BigTitle>

      {view === 'list' ? (
        list.isLoading ? <div className="grid gap-2">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-[72px] rounded-[22px]" />)}</div>
          : rows.length === 0 ? <Empty filtered={filtered} onClear={() => { setQ(''); setF(START); }} />
            : (
              <div className="space-y-2">
                {rows.map((l, i) => (
                  <Row key={l.id} lead={l} index={i} statusLabel={map.get(l.status)?.short_label} statusTone={OUTCOME_TONE[map.get(l.status)?.tone ?? 'neutral']}
                    maxAttempts={maxAttempts} onOpen={() => setOpen(l)} />
                ))}
                <div ref={sentinel} className="grid place-items-center py-6">{list.isFetchingNextPage && <Spinner />}</div>
              </div>
            )
      ) : (
        // Clipped at the screen's edges (not the page's), so a card flying off never widens the page.
        <div className="-mx-4 overflow-x-clip px-4">
          <div className="relative mt-1 h-[clamp(292px,calc(100dvh-392px),430px)]">
            {list.isLoading || outcomes.isLoading ? <Skeleton className="absolute inset-0 bottom-6 rounded-[32px]" />
              : list.error ? <p className="text-2 px-1 py-6">{(list.error as Error).message}</p>
                : !deckStage ? (
                  <Done title="Off the dialer" body="Closed leads aren't called again. See them in the list." action={{ label: 'Show the list', onClick: () => setView('list') }} />
                ) : !top ? (
                  list.isFetchingNextPage ? <Skeleton className="absolute inset-0 bottom-6 rounded-[32px]" />
                    : <Done title="All caught up" body={filtered ? 'Nothing else matches these filters.' : 'New leads land here as they\u2019re given to you.'}
                      action={filtered ? { label: 'Clear filters', onClick: () => { setQ(''); setF({ ...START, stage: f.stage }); } } : undefined} />
                ) : (
                  <>
                    {deck.slice(1, 3).reverse().map((l, k, a) => {
                      const depth = a.length - k;
                      return (
                        <div key={l.id} aria-hidden className="absolute inset-0 bottom-6 overflow-hidden rounded-[32px] p-6 text-[#0b0b10] transition-[transform,background-color] duration-300"
                          style={{ background: depth === 1 ? '#e9e9ee' : '#c9c9d1', transform: `translateY(${depth * 14}px) scale(${1 - depth * 0.05})`, opacity: depth === 1 ? 1 : 0.7 }}>
                          <div className="text-[13px] font-extrabold text-[#6e6e76]">{l.service || l.platform || 'Lead'}</div>
                          <div className="m-display mt-1.5 truncate text-[32px] tracking-[-0.04em]">{l.name || 'Unnamed lead'}</div>
                        </div>
                      );
                    })}
                    <TopCard key={top.id} lead={top} fly={fly?.id === top.id ? fly.dir : null} outcomes={map} maxAttempts={maxAttempts}
                      onSwipe={(d) => (d === 'right' ? called(top) : later(top))} onOpen={() => setOpen(top)} />
                  </>
                )}
          </div>

          {calling ? <OnCall lead={calling.lead} at={calling.at} onEnd={() => called(calling.lead)} onDismiss={() => setCalling(null)} /> : (
          <div className="flex items-center justify-center gap-[22px]">
            <button type="button" aria-label="Later" title="Later" disabled={!top || !deckStage} onClick={() => later(top)}
              className="m-press grid size-16 place-items-center rounded-full border-2 border-[#3a2a10] bg-[#1a1408] text-[#ffb547] [--press:0.9] disabled:opacity-40">
              <Clock className="size-[26px]" strokeWidth={2.4} />
            </button>
            {top && phone && deckStage ? (
              <a href={zoomCallHref(phone, top.country)} onClick={() => call(top, phone)} aria-label={`Call ${top.name || 'this lead'} in Zoom`} title={`Call ${phone}`}
                className="m-press grid size-[84px] place-items-center rounded-full bg-white text-[#0b0b10] shadow-[0_0_0_8px_rgba(255,255,255,0.08)] [--press:0.9]">
                <PhoneGlyph />
              </a>
            ) : (
              <button type="button" disabled aria-label={top ? 'No number to call' : 'Call'} className="grid size-[84px] place-items-center rounded-full bg-white text-[#0b0b10] opacity-40 shadow-[0_0_0_8px_rgba(255,255,255,0.08)]">
                <PhoneGlyph />
              </button>
            )}
            <button type="button" aria-label="Called" title="Called" disabled={!top || !deckStage} onClick={() => called(top)}
              className="m-press grid size-16 place-items-center rounded-full border-2 border-[#0f3a2b] bg-[#08190f] text-mint [--press:0.9] disabled:opacity-40">
              <Check className="size-[26px]" strokeWidth={2.8} />
            </button>
          </div>
          )}
        </div>
      )}

      <Chooser lead={asking} outcomes={outcomes.data ?? []} busy={busy} onPick={pick} onClose={putBack} />

      <PaperSheet open={!!form} onClose={putBack} label="Log the call" z={86}>
        {form && (
          <>
            <h2 className="m-display text-[28px] tracking-[-0.035em]">How did it go{form.lead.name ? ` with ${firstName(form.lead.name)}` : ''}?</h2>
            <p className="mb-4 mt-1 truncate text-[14px] text-[#6e6e76]">{[form.lead.name, contactsOf(form.lead).phones[0]].filter(Boolean).join(' · ')}</p>
            <OutcomeForm lead={form.lead} outcomes={outcomes.data ?? []} busy={busy} onSubmit={(p) => void submit(form.lead, p)} submitLabel="Log call"
              autoFocusKeys={false} initialOutcome={form.outcome} />
          </>
        )}
      </PaperSheet>

      <FindSheet open={finding} onClose={() => setFinding(false)} f={f} setF={setF} q={q} setQ={setQ} total={list.isLoading ? null : total} />

      <Sheet open={!!open} onClose={() => setOpen(null)} width={1040}>
        {open && <Detail lead={open} onDone={() => { remove(open.id); setOpen(null); }} />}
      </Sheet>
    </div>
  );
}

/* ------------------------------------------------------------------------- the card */
function TopCard({ lead, fly, outcomes, maxAttempts, onSwipe, onOpen }: {
  lead: Lead; fly: 'left' | 'right' | null; outcomes: Map<string, LeadOutcome>; maxAttempts: number; onSwipe: (d: 'left' | 'right') => void; onOpen: () => void;
}) {
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-300, 300], [-16, 16]);
  const yes = useTransform(x, [12, 100], [0, 1]);
  const no = useTransform(x, [-100, -12], [1, 0]);
  const dragged = useRef(false);
  useEffect(() => {
    if (fly) void animate(x, fly === 'right' ? 560 : -560, { duration: 0.32, ease: [0.4, 0, 1, 1] });
    else void animate(x, 0, { type: 'spring', stiffness: 300, damping: 24 });
  }, [fly, x]);
  const end = (_: unknown, i: PanInfo) => {
    if (i.offset.x > 100 || i.velocity.x > 700) onSwipe('right');
    else if (i.offset.x < -100 || i.velocity.x < -700) onSwipe('left');
    window.setTimeout(() => { dragged.current = false; }, 0);
  };
  const label = attemptLabel(lead, maxAttempts);
  const phone = contactsOf(lead).phones[0];
  const zone = guessZone(phone ?? lead.phone, lead.country);
  const due = !!lead.next_action_at && Date.parse(lead.next_action_at) <= Date.now();
  const status = lead.status !== 'new' ? outcomes.get(lead.status) : undefined;
  const qa = parseQuery(lead.query);
  const note = lead.last_comment?.trim() || qa?.map((p) => (p.q ? `${p.q} ${p.a}` : p.a)).join(' · ') || null;
  return (
    <motion.article aria-label={`${lead.name || 'Unnamed lead'}. Swipe right when called, left for later.`}
      drag={fly ? false : 'x'} dragSnapToOrigin dragElastic={0.9} dragConstraints={{ left: 0, right: 0 }}
      onDragStart={() => { dragged.current = true; }} onDragEnd={end}
      onClick={() => { if (!dragged.current) onOpen(); }}
      style={{ x, rotate }} initial={{ scale: 0.95, y: 14 }} animate={{ scale: 1, y: 0 }} transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      className="absolute inset-0 bottom-6 flex cursor-grab touch-pan-y select-none flex-col overflow-hidden rounded-[32px] bg-white p-6 text-[#0b0b10] shadow-[0_20px_50px_rgba(0,0,0,0.45)] active:cursor-grabbing max-[380px]:p-5">
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">
        <span className="inline-flex h-7 max-w-full items-center truncate rounded-full px-3 text-[12px] font-extrabold text-white" style={{ background: label.tone === 'warn' ? '#b86e00' : label.tone === 'info' ? '#2f6fd6' : label.tone === 'great' ? '#1a8f66' : '#7c5cff' }}>
          {label.text}
        </span>
        {due && <span className="inline-flex h-7 items-center rounded-full bg-[#fff1d6] px-3 text-[12px] font-extrabold text-[#8a5200]">Due</span>}
        {status && <span className="inline-flex h-7 items-center rounded-full bg-[#f2f2f5] px-3 text-[12px] font-bold text-[#4a4a52]">{status.short_label}</span>}
        {!status && lead.platform && <span className="inline-flex h-7 max-w-[45%] items-center truncate rounded-full bg-[#f2f2f5] px-3 text-[12px] font-bold text-[#4a4a52]">{lead.platform}</span>}
      </div>
      <h2 className="m-display mt-[22px] line-clamp-2 shrink-0 break-words pb-0.5 text-[40px] leading-[0.98] tracking-[-0.045em] max-[380px]:mt-4 max-[380px]:text-[34px] [@media(max-height:720px)]:mt-3.5 [@media(max-height:720px)]:line-clamp-1 [@media(max-height:720px)]:text-[32px]">{lead.name || 'Unnamed lead'}</h2>
      <p className="mt-1 shrink-0 truncate text-[15px] font-semibold text-[#6e6e76]">{[lead.service, lead.country].filter(Boolean).join(' · ') || `Enquired ${dayShort(lead.lead_date)}`}</p>
      <div className="my-5 h-px shrink-0 bg-[#ececf0] max-[380px]:my-4 [@media(max-height:720px)]:my-3.5" />
      <div className="grid shrink-0 grid-cols-2 gap-3.5">
        <div className="min-w-0"><div className="text-[12px] font-bold text-[#6e6e76]">Phone</div><div className="mt-0.5 truncate font-bold tabular-nums">{phone ?? 'No number'}</div></div>
        <div className="min-w-0">
          <div className="text-[12px] font-bold text-[#6e6e76]">{zone ? 'Their time' : 'Enquired'}</div>
          <div className="mt-0.5 truncate font-bold">{zone ? fmtIn(new Date(), zone.id, 'time') : dayShort(lead.lead_date)}</div>
        </div>
      </div>
      {note && <p className="mt-[18px] line-clamp-3 shrink-0 rounded-[18px] bg-[#f6f6f8] p-3.5 text-[14px] leading-[1.45] text-[#2a2a30] [overflow-wrap:anywhere] max-[380px]:mt-3.5 max-[380px]:line-clamp-2 [@media(max-height:720px)]:hidden">{note}</p>}
      <div className="min-h-3 flex-1" />
      <div aria-hidden className="flex shrink-0 justify-between text-[12px] font-bold text-[#8a8a93]"><span>← Later</span><span>Called →</span></div>
      <motion.span aria-hidden style={{ opacity: yes }} className="pointer-events-none absolute right-[22px] top-[26px] rotate-[10deg] rounded-[12px] border-[3px] border-[#1a8f66] bg-white px-3.5 py-1.5 font-display text-[22px] font-black text-[#1a8f66]">CALLED</motion.span>
      <motion.span aria-hidden style={{ opacity: no }} className="pointer-events-none absolute left-[22px] top-[26px] -rotate-[10deg] rounded-[12px] border-[3px] border-[#b86e00] bg-white px-3.5 py-1.5 font-display text-[22px] font-black text-[#b86e00]">LATER</motion.span>
    </motion.article>
  );
}

function PhoneGlyph() {
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6.6 10.8a15 15 0 006.6 6.6l2.2-2.2a1 1 0 011-.25 11.4 11.4 0 003.6.6 1 1 0 011 1V20a1 1 0 01-1 1A17 17 0 013 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.6 3.6a1 1 0 01-.25 1z" />
    </svg>
  );
}

function Done({ title, body, action }: { title: string; body: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="m-pop absolute inset-0 bottom-6 flex flex-col items-center justify-center gap-3 rounded-[32px] bg-[#121215] px-6 text-center">
      <span className="grid size-[72px] place-items-center rounded-full bg-mint"><Check className="size-[34px] text-[#04140d]" strokeWidth={2.8} /></span>
      <div className="m-display text-[30px] tracking-[-0.035em]">{title}</div>
      <div className="text-[15px] text-[#9a9aa3]">{body}</div>
      {action && <button type="button" onClick={action.onClick} className="m-press mt-1 h-11 rounded-full bg-white px-5 text-[15px] font-bold text-[#0b0b10]">{action.label}</button>}
    </div>
  );
}

function Empty({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  return (
    <div className="m-rise rounded-[28px] bg-[#121215] px-5 py-10 text-center">
      <div className="m-display text-[24px] tracking-[-0.03em]">No leads here</div>
      <div className="mt-1.5 text-[14px] text-[#9a9aa3]">{filtered ? 'Try another search or filter.' : 'Try another filter, or ask your admin to assign you more.'}</div>
      {filtered && <button type="button" onClick={onClear} className="m-press mt-4 h-11 rounded-full bg-white px-5 text-[15px] font-bold text-[#0b0b10]">Clear filters</button>}
    </div>
  );
}

/* ----------------------------------------------------------------- on a call in Zoom */
function OnCall({ lead, at, onEnd, onDismiss }: { lead: Lead; at: number; onEnd: () => void; onDismiss: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((now - at) / 1000));
  const clock = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  return (
    // In the buttons' place under the card while the call is on, so it never sits under a banner or the top bar.
    <div role="status" className="m-pop mx-auto flex h-[84px] w-full max-w-[340px] items-center gap-3 overflow-hidden rounded-[42px] border border-[#2a2a30] bg-[#0b0b10] pl-3 pr-3">
      <span className="m-live grid size-[52px] shrink-0 place-items-center rounded-full bg-mint font-display text-[18px] font-extrabold text-[#04140d]">{(lead.name || '?')[0].toUpperCase()}</span>
      <button type="button" onClick={onDismiss} aria-label="Not calling: show the buttons" className="min-w-0 flex-1 text-left">
        <span className="block truncate font-bold">{lead.name || 'Unnamed lead'}</span>
        <span className="block text-[13px] font-bold text-mint">Calling in Zoom · {clock}</span>
      </button>
      <button type="button" onClick={onEnd} aria-label="Call ended: log it" className="m-press grid size-14 shrink-0 place-items-center rounded-full bg-bad">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="#fff" aria-hidden><path d="M3.5 14.5c4.7-4.7 12.3-4.7 17 0l-2.1 2.1a1 1 0 01-1.3.1l-2.3-1.6a1 1 0 01-.4-.9l.2-1.6a10 10 0 00-5.2 0l.2 1.6a1 1 0 01-.4.9l-2.3 1.6a1 1 0 01-1.3-.1z" /></svg>
      </button>
    </div>
  );
}

/* -------------------------------------------------------------- how did it go (big type) */
function Chooser({ lead, outcomes, busy, onPick, onClose }: {
  lead: Lead | null; outcomes: LeadOutcome[]; busy: boolean; onPick: (lead: Lead, o: LeadOutcome | null) => void; onClose: () => void;
}) {
  // Kept while it closes, so the words don't blank out mid-fade.
  const last = useRef<Lead | null>(null);
  if (lead) last.current = lead;
  const l = lead ?? last.current;
  const byKey = new Map(outcomes.map((o) => [o.key, o]));
  const choices = SAY.map(([k, say]) => ({ o: byKey.get(k), say })).filter((c): c is { o: LeadOutcome; say: string } => !!c.o);
  const ink = (o: LeadOutcome) => (o.tone === 'bad' ? (o.key === 'not_interested' ? '#9a9aa3' : '#ff6b61') : o.tone === 'neutral' ? '#9a9aa3' : '#fff');
  return (
    <Layer open={!!lead} onClose={onClose} label="How did it go?" className="!bg-black/85 backdrop-blur-[18px]" z={78}>
      {l && (
        <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-6" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(70px, 8dvh))', paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}>
          <p className="m-word m-word-quick mb-3 text-[15px] font-bold text-[#9a9aa3]">How did it go with {firstName(l.name) || 'them'}?</p>
          <div className={clsx('grid', busy && 'pointer-events-none opacity-60')}>
            {choices.map(({ o, say }, i) => (
              <button key={o.key} type="button" onClick={() => onPick(l, o)}
                className="m-word m-word-quick m-press py-1 text-left font-display text-[clamp(30px,4.6dvh,38px)] font-black leading-[1.12] tracking-[-0.045em]"
                style={{ color: ink(o), animationDelay: `${0.04 + i * 0.04}s` }}>
                {say}
              </button>
            ))}
            <button type="button" onClick={() => onPick(l, null)} className="m-word m-word-quick m-press mt-3 self-start py-2 text-left text-[16px] font-bold text-iris-soft" style={{ animationDelay: `${0.06 + choices.length * 0.04}s` }}>
              Something else, or add notes…
            </button>
          </div>
          <div className="min-h-4 flex-1" />
          <button type="button" onClick={onClose} aria-label="Not yet: put the card back"
            className="m-press mx-auto grid size-14 shrink-0 place-items-center rounded-full bg-[#1c1c21] text-white"><X className="size-5" strokeWidth={2.4} /></button>
        </div>
      )}
    </Layer>
  );
}

/* -------------------------------------------------------------------- search & filter */
function FindSheet({ open, onClose, f, setF, q, setQ, total }: {
  open: boolean; onClose: () => void; f: LeadListFilters; setF: (f: LeadListFilters) => void; q: string; setQ: (q: string) => void; total: number | null;
}) {
  const options = useFilterOptions();
  const any = !!(q || f.service || f.platform || f.stage !== START.stage);
  return (
    <PaperSheet open={open} onClose={onClose} label="Find leads"
      footer={(
        <div className="flex gap-2">
          {any && <button type="button" onClick={() => { setQ(''); setF(START); }} className="m-press h-14 shrink-0 rounded-[28px] bg-[#f2f2f5] px-5 text-[15px] font-bold">Clear</button>}
          <PaperButton onClick={onClose}>{total === null ? 'Done' : `Show ${count(total)} lead${total === 1 ? '' : 's'}`}</PaperButton>
        </div>
      )}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">Find leads</h2>
      <PaperField className="mt-3" label="Search" type="search" enterKeyHint="search" placeholder="Name, number, email or service" value={q}
        onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onClose(); }} />
      <PaperLabel>Show</PaperLabel>
      <PaperChips label="Show" options={STAGES} isOn={(v) => f.stage === v} onToggle={(stage) => setF({ ...f, stage })} />
      <PaperLabel>Service and platform</PaperLabel>
      <div className="grid gap-2">
        <Picker value={f.service ?? '__all'} onChange={(v) => setF({ ...f, service: v === '__all' ? null : v })}
          options={[{ value: '__all', label: 'All services' }, ...(options.data?.services ?? []).map((s) => ({ value: s.value, label: s.value, hint: `${s.count} leads` }))]} />
        <Picker value={f.platform ?? '__all'} onChange={(v) => setF({ ...f, platform: v === '__all' ? null : v })}
          options={[{ value: '__all', label: 'All platforms' }, ...(options.data?.platforms ?? []).map((s) => ({ value: s.value, label: s.value, hint: `${s.count} leads` }))]} />
      </div>
      <p className="mt-4 text-[13px] text-[#6e6e76]">Closed leads are off the dialer, so they&rsquo;re only in the list view.</p>
    </PaperSheet>
  );
}

