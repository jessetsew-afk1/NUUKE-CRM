import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen, CalendarCheck, CalendarClock, ChevronDown, FileSpreadsheet, Filter, Flame, Headphones, Inbox, Play, Repeat, RotateCcw, Search, SkipForward, Sparkles,
  Square, Timer, Users, Video, X,
} from 'lucide-react';
import { format } from 'date-fns';
import clsx from 'clsx';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth';
import { useSettings } from '@/data/common';
import {
  emptyFilters, fetchNextLeads, logLeadAction, outcomeMap, useFilterOptions, useOutcomes, useQueueSummary, useSalesRefresh,
  useToday, type QueueFilters,
} from '@/data/sales';
import { releaseSheetLeads, useMySheets } from '@/data/sheets';
import type { Lead, Meeting, MySheet, Profile, TodayStats } from '@/lib/types';
import { Agent } from '@/agent/Agent';
import type { Mood } from '@/agent/catalog';
import { Button, Chip, DateField, Empty, Kbd, PageHeader, Panel, PanelHeader, ProgressBar, Ring, Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { LeadCard } from '@/sales/LeadCard';
import { OutreachPanel } from '@/sales/OutreachPanel';
import { CallScriptPanel } from '@/sales/CallScriptPanel';
import { OutcomeForm, type OutcomePayload } from '@/sales/OutcomeForm';
import { Instructions, SheetGuide } from '@/sales/ColdCard';
import { celebrate } from '@/lib/celebrate';
import { shownOnScreen } from '@/app/notifications';
import { PushReminderCard } from '@/app/PushReminder';
import { addDaysISO, clock, count, firstName, greeting, localISO } from '@/lib/format';
import { useLook } from '@/m/look';
import { MidnightDialerHome, useMeetingsBooked, useTeamOnline, when, where } from '@/m/sales/Home';
import { Initial } from '@/m/ui';

const FILTER_KEY = 'nuuke-dialer-filters';

function loadFilters(): QueueFilters {
  try {
    const raw = localStorage.getItem(FILTER_KEY);
    if (raw) return { ...emptyFilters, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return emptyFilters;
}

export default function DialerPage() {
  const { midnight } = useLook();
  const [filters, setFilters] = useState<QueueFilters>(loadFilters);
  const [session, setSession] = useState<null | { startedAt: number; done: number; skipped: number }>(null);

  useEffect(() => {
    try { localStorage.setItem(FILTER_KEY, JSON.stringify(filters)); } catch { /* ignore */ }
  }, [filters]);

  return (
    <AnimatePresence mode="wait">
      {session ? (
        <motion.div key="dial" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.35, ease: [0.32, 0.72, 0, 1] }}>
          <DialSession filters={filters} session={session} setSession={setSession} onEnd={() => setSession(null)} />
        </motion.div>
      ) : midnight ? (
        // The phone look's home (the "Home (Today)" board); it starts the same session below.
        <motion.div key="setup-m" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.35, ease: [0.32, 0.72, 0, 1] }}>
          <MidnightDialerHome filters={filters} setFilters={setFilters} onStart={() => setSession({ startedAt: Date.now(), done: 0, skipped: 0 })} />
        </motion.div>
      ) : (
        <motion.div key="setup" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.35, ease: [0.32, 0.72, 0, 1] }}>
          <Setup filters={filters} setFilters={setFilters} onStart={() => setSession({ startedAt: Date.now(), done: 0, skipped: 0 })} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ===================================================================== setup */
function Setup({ filters, setFilters, onStart }: { filters: QueueFilters; setFilters: (f: QueueFilters) => void; onStart: () => void }) {
  const { profile, agent } = useAuth();
  const today = useToday();
  const options = useFilterOptions();
  const sheets = useMySheets();
  const summary = useQueueSummary(filters);
  const navigate = useNavigate();
  const { team, online } = useTeamOnline();
  const booked = useMeetingsBooked();
  const t = today.data;
  const ready = summary.data ? summary.data.due_followups + summary.data.fresh + summary.data.skipped : 0;
  const sheet = sheets.data?.find((x) => x.id === filters.sheet) ?? null;
  const activeFilters = filters.sheet ? 0 : filters.services.length + filters.platforms.length + (filters.from || filters.to ? 1 : 0);

  // A sheet they've been taken off (or that was deleted) falls back to their own leads.
  useEffect(() => {
    if (filters.sheet && sheets.data && !sheet) setFilters({ ...filters, sheet: null });
  }, [filters, sheets.data, sheet, setFilters]);

  const toggle = (key: 'services' | 'platforms', v: string) =>
    setFilters({ ...filters, [key]: filters[key].includes(v) ? filters[key].filter((x) => x !== v) : [...filters[key], v] });

  const todayISO = localISO();
  const presets = [
    { label: 'Last 7 days', from: addDaysISO(todayISO, -6), to: todayISO },
    { label: 'Last 30 days', from: addDaysISO(todayISO, -29), to: todayISO },
    { label: 'Last 90 days', from: addDaysISO(todayISO, -89), to: todayISO },
  ];

  const findLeads = useCallback(() => navigate('/sales/leads?find=1'), [navigate]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      // Not while typing, and not on a link (Enter on "Join" opens the meeting, it doesn't start dialing).
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
      if (e.key === 'Enter' && !typing && !el.closest('a[href]') && ready > 0) onStart();
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); findLeads(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready, onStart, findLeads]);

  return (
    <>
      <PageHeader eyebrow={greeting()} title={`Let's dial, ${firstName(profile?.full_name)}`} sub="Pick what you want to work on, press Start, and take it one card at a time."
        right={(
          <Button variant="glass" icon={<Search className="size-4" />} onClick={findLeads} title="Search my leads by name, number, email or service">
            Search my leads<span className="ml-0.5 hidden [@media(pointer:fine)]:inline-grid"><Kbd>/</Kbd></span>
          </Button>
        )} />

      <PushReminderCard className="mb-5" />

      <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
        <div className="grid min-w-0 content-start gap-5">
        <Panel strong className="relative overflow-hidden !p-7">
          <div className="absolute -right-24 -top-24 size-72 rounded-full bg-iris/25 blur-3xl" />
          <div className="relative flex flex-col items-center gap-6 sm:flex-row sm:items-center">
            <Ring value={t?.dials ?? 0} max={t?.target ?? 250} size={176} stroke={14}>
              <div>
                <div className="tabular font-display text-[40px] font-black leading-none">{t?.dials ?? '–'}</div>
                <div className="text-3 mt-1 text-[12px] font-bold uppercase tracking-wider [.midnight_&]:normal-case [.midnight_&]:tracking-normal">of {t?.target ?? 250} today</div>
              </div>
            </Ring>
            <div className="min-w-0 flex-1 text-center sm:text-left">
              <div className="flex items-center justify-center gap-3 sm:justify-start">
                <Agent config={agent} size={64} mood={t && t.dials >= t.target ? 'celebrate' : 'focus'} />
                <div>
                  <div className="text-[20px] font-extrabold leading-tight">
                    {!t ? 'Loading…' : t.dials >= t.target ? 'Target smashed! 🎉' : t.dials === 0 ? 'Fresh start' : `${t.target - t.dials} to go`}
                  </div>
                  <div className="text-2 text-[13px]">
                    {t ? `${t.connected} connected · ${t.prospects} prospects · ${t.skips} skipped` : ' '}
                  </div>
                </div>
              </div>
              <div className="mt-6 grid grid-cols-3 gap-2">
                <QueueTile icon={<Repeat className="size-4" />} label="Follow-ups" value={summary.data?.due_followups} color="#FF9F0A" />
                <QueueTile icon={<Sparkles className="size-4" />} label={filters.sheet ? 'Not called yet' : 'Fresh leads'} value={summary.data?.fresh} color="#7C5CFF" />
                <QueueTile icon={<SkipForward className="size-4" />} label="Skipped" value={summary.data?.skipped} color="#8E8AA0" />
              </div>
              {summary.data && summary.data.scheduled_later > 0 && (
                <p className="text-3 mt-3 text-[12px]">
                  <CalendarClock className="mr-1 inline size-3.5" />{count(summary.data.scheduled_later)} more come back later as follow-ups and call-backs.
                </p>
              )}
            </div>
          </div>

          <div className="relative mt-7 flex flex-col items-center gap-3 sm:flex-row">
            <Button
              variant="primary"
              size="xl"
              className="w-full sm:w-auto sm:min-w-[260px]"
              icon={<Play className="size-5" />}
              disabled={!summary.data || ready === 0}
              onClick={onStart}
            >
              {ready === 0 && summary.data ? 'Nothing to dial' : 'Start dialing'}
            </Button>
            <div className="text-2 text-[13px]">
              {summary.isLoading ? 'Counting cards…' : <><b className="text-[color:var(--text)]">{count(ready)}</b> cards ready{sheet ? ` on ${sheet.name}` : activeFilters ? ' with these filters' : ''}<span className="hidden [@media(pointer:fine)]:inline"> · <Kbd>↵</Kbd> to start</span></>}
            </div>
          </div>
        </Panel>

        {/* Side by side, except where the filters' column leaves this one too narrow (a 1280 px screen). */}
        <div className={clsx('grid gap-5', team.length > 0 && 'md:max-xl:grid-cols-2 min-[1400px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
          {team.length > 0 && <RightNowPanel team={team} online={online} />}
          <MeetingsPanel upcoming={booked.upcoming} bookedToday={booked.bookedToday} loading={booked.meetings.isLoading} />
        </div>
        </div>

        <Panel>
          <div className="mb-4 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-[15px] font-bold"><Filter className="size-4" /> Filter your cards</h3>
            {activeFilters > 0 && (
              <button type="button" className="text-[13px] font-bold text-iris" onClick={() => setFilters(emptyFilters)}>Clear all</button>
            )}
          </div>

          <div className="space-y-5">
            {(sheets.data?.length ?? 0) > 0 && (
              <FilterBlock label="What to dial">
                <Chip active={!filters.sheet} onClick={() => setFilters({ ...filters, sheet: null })}>My leads</Chip>
                {sheets.data!.map((x) => (
                  <Chip key={x.id} active={filters.sheet === x.id} count={x.ready} onClick={() => setFilters({ ...filters, sheet: x.id })}>
                    <FileSpreadsheet className="mr-1 inline size-3.5" />{x.name}
                  </Chip>
                ))}
              </FilterBlock>
            )}
            {sheet ? <SheetChoice sheet={sheet} /> : <>
            {options.isError && (
              <div className="flex items-center gap-3 rounded-2xl bg-warn/12 px-3.5 py-2.5 text-[13px] font-semibold text-warn">
                <span className="flex-1">Couldn't load your filters just now.</span>
                <Button size="sm" variant="glass" loading={options.isFetching} onClick={() => void options.refetch()}>Retry</Button>
              </div>
            )}
            <FilterBlock label="Service">
              {options.isLoading && <Skeleton className="h-9 w-full" />}
              <ChipList items={options.data?.services ?? []} selected={filters.services} onToggle={(v) => toggle('services', v)} />
            </FilterBlock>
            <FilterBlock label="Lead platform">
              <ChipList items={options.data?.platforms ?? []} selected={filters.platforms} onToggle={(v) => toggle('platforms', v)} />
            </FilterBlock>
            <FilterBlock label="Enquiry date">
              {presets.map((p) => (
                <Chip key={p.label} active={filters.from === p.from && filters.to === p.to} onClick={() => setFilters({ ...filters, from: p.from, to: p.to })}>{p.label}</Chip>
              ))}
              <Chip active={!filters.from && !filters.to} onClick={() => setFilters({ ...filters, from: null, to: null })}>Any time</Chip>
              <div className="mt-1 grid w-full grid-cols-2 gap-2">
                <DateField clearable placeholder="From" value={filters.from ?? ''} onChange={(e) => setFilters({ ...filters, from: e.target.value || null })} aria-label="From" />
                <DateField clearable placeholder="To" value={filters.to ?? ''} onChange={(e) => setFilters({ ...filters, to: e.target.value || null })} aria-label="To" />
              </div>
            </FilterBlock>
            </>}
          </div>

          <button type="button" onClick={() => navigate('/sales/leads')} className="text-2 mt-6 flex items-center gap-2 text-[13px] font-bold hover:text-[color:var(--text)]">
            <Inbox className="size-4" /> Browse all my leads instead
          </button>
        </Panel>
      </div>
    </>
  );
}

/** Who else on the sales team has the app open right now (the phone look's "Right now"), as a glass panel. */
function RightNowPanel({ team, online }: { team: Profile[]; online: Set<string> }) {
  const live = team.filter((p) => online.has(p.id));
  // The faces are the people on now; before anyone is, the team, dimmed.
  const pool = live.length ? live : team;
  const shown = pool.slice(0, pool.length > 6 ? 5 : 6);
  const names = live.map((p) => firstName(p.full_name));
  return (
    <Panel>
      <PanelHeader title={<span className="flex items-center gap-2"><Users className="size-4" /> Right now</span>}
        right={<span className="text-2 shrink-0 text-[13px] font-semibold">{live.length ? `${live.length} of ${team.length} online` : 'Nobody else on yet'}</span>} />
      <div className="flex items-center">
        {shown.map((p) => {
          const on = online.has(p.id);
          return (
            <span key={p.id} title={`${p.full_name}${on ? ' · online' : ''}`} className="relative -ml-2 rounded-full border-[3px] border-[var(--canvas)] bg-[var(--canvas)] first:ml-0">
              <Initial name={p.full_name} size={32} className={clsx(!on && 'opacity-45')} />
              {on && <span aria-hidden className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full bg-ok ring-2 ring-[var(--canvas)]" />}
            </span>
          );
        })}
        {pool.length > shown.length && (
          <span className="text-2 relative -ml-2 grid size-[38px] place-items-center rounded-full border-[3px] border-[var(--canvas)] bg-[var(--fill-2)] text-[12px] font-extrabold">+{pool.length - shown.length}</span>
        )}
      </div>
      <p className="text-2 mt-3 line-clamp-2 text-[13px]">
        {names.length ? `${names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(names.length === 2 ? ' and ' : ', ')} ${names.length === 1 ? 'is' : 'are'} on` : 'The faces turn green as your team opens the app.'}
      </p>
    </Panel>
  );
}

/** Meetings coming up (and how many I booked today), and the next one with Join: the phone look's ring card and meeting row. */
function MeetingsPanel({ upcoming, bookedToday, loading }: { upcoming: Meeting[]; bookedToday: number; loading: boolean }) {
  const next = upcoming[0];
  return (
    <Panel>
      <PanelHeader title={<span className="flex items-center gap-2"><CalendarCheck className="size-4" /> Meetings booked</span>}
        right={<Link to="/sales/meetings" className="shrink-0 text-[13px] font-bold text-iris hover:underline">All meetings</Link>} />
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="tabular font-display text-[30px] font-extrabold leading-none tracking-tight">{loading ? '–' : count(upcoming.length)}</span>
        <span className="text-2 text-[13px]">coming up</span>
        {bookedToday > 0 && <span className="text-[13px] font-bold text-ok">+{bookedToday} booked today</span>}
      </div>
      {next ? <NextMeetingRow m={next} /> : !loading && <p className="text-3 mt-4 text-[13px]">Nothing coming up. Choose “Meeting booked” on a call to add one.</p>}
    </Panel>
  );
}

function NextMeetingRow({ m }: { m: Meeting }) {
  const d = new Date(m.starts_at);
  const join = m.location && /^https?:/i.test(m.location) ? m.location : null;
  const soon = d.getTime() - Date.now() < 60 * 60_000;
  return (
    <div className="fill mt-4 flex items-center gap-3 rounded-2xl p-2">
      <Link to="/sales/meetings" className="flex min-w-0 flex-1 items-center gap-3" title={`${m.title} · open Meetings`}>
        <span className={clsx('grid w-[56px] shrink-0 place-items-center rounded-xl py-1', soon ? 'bg-iris text-white' : 'bg-[var(--fill-2)]')}>
          <span className="tabular text-[14px] font-extrabold leading-tight">{format(d, 'h:mm')}</span>
          <span className={clsx('text-[11px] font-bold', !soon && 'text-3')}>{format(d, 'a')}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-bold">{m.title}</span>
          <span className="text-2 block truncate text-[12px]">{`${where(m.location)} · ${when(d)}`}</span>
        </span>
      </Link>
      {join ? (
        <a href={join} target="_blank" rel="noreferrer"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--btn)] px-3 text-[13px] font-semibold text-[color:var(--btn-text)] hover:brightness-110">
          <Video className="size-3.5" />Join
        </a>
      ) : (
        <Link to="/sales/meetings" className="glass inline-flex h-8 shrink-0 items-center rounded-xl px-3 text-[13px] font-semibold hover:bg-[var(--glass-strong)]">Open</Link>
      )}
    </div>
  );
}

/** What a cold call sheet session means, and the sheet's own notes. */
function SheetChoice({ sheet }: { sheet: MySheet }) {
  const [open, setOpen] = useState(false);
  const has = !!sheet.instructions?.trim();
  return (
    <div className="space-y-3">
      <div className="fill rounded-[20px] p-4 text-[13px] leading-relaxed">
        <p><b>{sheet.name}</b> is a cold call sheet: a session on it only shows its {count(sheet.total)} businesses, Priority A first.</p>
        <p className="text-2 mt-1.5">Everyone on this sheet shares it. A business you call stays with you and comes back to you in 2 days, so nobody else calls it.</p>
      </div>
      {has && (
        <div>
          <button type="button" onClick={() => setOpen((v) => !v)} className="text-2 flex items-center gap-2 text-[13px] font-bold hover:text-[color:var(--text)]">
            <BookOpen className="size-4" /> How to work this sheet
            <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && <Instructions text={sheet.instructions!} className="fill mt-3 max-h-[360px] overflow-y-auto rounded-[20px] p-4" />}
        </div>
      )}
    </div>
  );
}

function QueueTile({ icon, label, value, color }: { icon: React.ReactNode; label: string; value: number | undefined; color: string }) {
  return (
    <div className="fill rounded-2xl px-3 py-2.5 text-left">
      <div className="flex items-start gap-1.5 text-[11px] font-bold leading-tight" style={{ color }}><span className="mt-px shrink-0">{icon}</span><span className="min-w-0 [hyphens:none]">{label}</span></div>
      <div className="tabular mt-1 text-[22px] font-extrabold leading-none">{value === undefined ? '–' : count(value)}</div>
    </div>
  );
}

/**
 * The busiest options first; the long tail (often one-off values typed into the sheet)
 * folds behind "Show more" so it can never swamp the panel.
 */
function ChipList({ items, selected, onToggle, limit = 10 }: {
  items: { value: string; count: number }[]; selected: string[]; onToggle: (v: string) => void; limit?: number;
}) {
  const [open, setOpen] = useState(false);
  const sorted = [...items].sort((a, b) => b.count - a.count);
  // Anything already picked stays visible even when folded.
  const shown = open ? sorted : sorted.filter((s, i) => i < limit || selected.includes(s.value));
  const hidden = sorted.length - shown.length;
  return (
    <>
      {shown.map((s) => (
        <Chip key={s.value} active={selected.includes(s.value)} onClick={() => onToggle(s.value)} count={s.count}>{s.value}</Chip>
      ))}
      {hidden > 0 && (
        <button type="button" onClick={() => setOpen(true)} className="h-9 rounded-full px-3 text-[13px] font-bold text-iris hover:bg-[var(--fill)]">
          Show {hidden} more
        </button>
      )}
      {open && sorted.length > limit && (
        <button type="button" onClick={() => setOpen(false)} className="text-2 h-9 rounded-full px-3 text-[13px] font-bold hover:bg-[var(--fill)]">
          Show less
        </button>
      )}
    </>
  );
}

function FilterBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/* =================================================================== dialing */
type Exit = { dir: 'done' | 'skip' };
type Stamp = { id: number; label: string; color: string } | null;
const beat = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

function DialSession({
  filters, session, setSession, onEnd,
}: {
  filters: QueueFilters;
  session: { startedAt: number; done: number; skipped: number };
  setSession: React.Dispatch<React.SetStateAction<null | { startedAt: number; done: number; skipped: number }>>;
  onEnd: () => void;
}) {
  const { agent } = useAuth();
  const toast = useToast();
  const refresh = useSalesRefresh();
  const qc = useQueryClient();
  const outcomes = useOutcomes();
  const sheets = useMySheets();
  const sheet = filters.sheet ? sheets.data?.find((x) => x.id === filters.sheet) ?? null : null;
  const settings = useSettings();
  const today = useToday();
  const [deck, setDeck] = useState<Lead[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [exit, setExit] = useState<Exit>({ dir: 'done' });
  const [stamp, setStamp] = useState<Stamp>(null);
  const [mood, setMood] = useState<Mood>('focus');
  const [now, setNow] = useState(Date.now());
  // Each press of Call opens the script's Opener and brings it into view.
  const [callTick, setCallTick] = useState(0);
  const moodTimer = useRef<number>();
  const map = useMemo(() => outcomeMap(outcomes.data), [outcomes.data]);
  const maxAttempts = settings.data?.max_attempts ?? 4;

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Cards load in the background while the dialer keeps going. A load that comes back
  // after they've already moved on is stale, so it's dropped, and a card they've just
  // logged is never shown again in the same breath, nor the same number twice.
  const loadSeq = useRef(0);
  const recent = useRef(new Map<number, number>());
  const held = useRef(new Set<number>());
  const load = useCallback(async (keep?: Lead) => {
    const seq = ++loadSeq.current;
    const next = await fetchNextLeads(filters, 4);
    next.forEach((l) => held.current.add(l.id));
    if (seq !== loadSeq.current) return;
    const now = Date.now();
    const seen = new Set<string>(keep?.client_key ? [keep.client_key] : []);
    const fresh = next.filter((l) => {
      if (l.id === keep?.id || now - (recent.current.get(l.id) ?? 0) < 120_000) return false;
      if (l.client_key) {
        if (seen.has(l.client_key)) return false;
        seen.add(l.client_key);
      }
      return true;
    });
    setDeck(keep ? [keep, ...fresh] : fresh);
  }, [filters]);
  const settle = (id: number) => {
    loadSeq.current++;
    recent.current.set(id, Date.now());
  };

  useEffect(() => { void load(); }, [load]);

  // Leaving a cold sheet session (End, or going to another page) hands the cards it
  // showed but never called back to the others.
  const release = useCallback(() => {
    const ids = [...held.current];
    held.current.clear();
    if (!filters.sheet || !ids.length) return;
    void releaseSheetLeads(filters.sheet, ids).catch(() => {}).finally(() => {
      void qc.invalidateQueries({ queryKey: ['queue-summary'] });
      void qc.invalidateQueries({ queryKey: ['my-sheets'] });
    });
  }, [filters.sheet, qc]);
  useEffect(() => release, [release]);
  const end = () => { release(); onEnd(); };

  const flash = (m: Mood, ms = 2200) => {
    window.clearTimeout(moodTimer.current);
    setMood(m);
    moodTimer.current = window.setTimeout(() => setMood('focus'), ms);
  };

  const current = deck?.[0];

  const afterAction = async (today?: TodayStats, prevDials?: number) => {
    refresh(today);
    if (today && prevDials !== undefined && prevDials < today.target && today.dials >= today.target) {
      celebrate('big');
      flash('celebrate', 4000);
      toast({ title: `${today.target}! Daily target hit`, body: 'Every dial from here is a bonus.', tone: 'celebrate' });
    }
  };

  const done = async (p: OutcomePayload) => {
    if (!current) return;
    const o = map.get(p.outcome);
    const color = o?.tone === 'bad' ? '#FF453A' : o?.tone === 'good' || o?.tone === 'great' ? '#30C46C' : o?.tone === 'info' ? '#0A84FF' : '#7C5CFF';
    setBusy(true);
    const prevDials = today.data?.dials;
    settle(current.id);
    // "Deal closed! 🏆" and the confetti come from here, so the server's own "Deal closed!" for it stays quiet.
    const unshown = p.outcome === 'won' ? shownOnScreen('deal.won') : undefined;
    try {
      const res = await logLeadAction({ leadId: current.id, action: 'call', ...p });
      // Stamp the outcome on the card for a beat, then send it off.
      setStamp({ id: current.id, label: o?.short_label ?? 'Done', color });
      setExit({ dir: 'done' });
      await beat(320);
      const rest = deck!.slice(1);
      setDeck(rest);
      setSession((s) => s && { ...s, done: s.done + 1 });
      if (p.outcome === 'meeting_booked' || p.outcome === 'won') {
        celebrate(p.outcome === 'won' ? 'big' : 'small');
        flash('celebrate');
        toast({ title: p.outcome === 'won' ? 'Deal closed! 🏆' : 'Meeting booked!', body: 'Added to your pipeline.', tone: 'celebrate' });
      } else if (o?.effect === 'pipeline') {
        flash('happy');
      }
      await afterAction(res.today, prevDials);
      void load(rest[0]);
    } catch (e) {
      unshown?.();
      toast({ title: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (!current || busy) return;
    setBusy(true);
    settle(current.id);
    try {
      const res = await logLeadAction({ leadId: current.id, action: 'skip' });
      setExit({ dir: 'skip' });
      const rest = deck!.slice(1);
      setDeck(rest);
      setSession((s) => s && { ...s, skipped: s.skipped + 1 });
      refresh(res.today);
      void load(rest[0]);
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const t = today.data;
  const elapsed = (now - session.startedAt) / 1000;
  const pace = session.done > 0 ? Math.round((session.done / Math.max(elapsed, 60)) * 3600) : 0;

  return (
    <>
      {/* progress strip */}
      <Panel className="mb-5 !p-4 sm:!p-5">
        <div className="flex flex-wrap items-center gap-4">
          <Agent config={agent} size={56} mood={mood} />
          <div className="min-w-[220px] flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <div className="text-[13px] font-bold">
                <span className="tabular font-display text-[26px] font-black">{t?.dials ?? 0}</span>
                <span className="text-3"> / {t?.target ?? 250} numbers dialled today</span>
              </div>
              <div className="text-3 tabular hidden text-[12px] font-semibold sm:block">
                {t && t.dials < t.target ? `${t.target - t.dials} to go` : 'Target reached'}
              </div>
            </div>
            <ProgressBar value={t?.dials ?? 0} max={t?.target ?? 250} height={12} className="mt-2" />
          </div>
          <div className="flex items-center gap-2">
            <SessionStat icon={<Timer className="size-3.5" />} label="Session" value={clock(elapsed)} />
            <SessionStat icon={<Headphones className="size-3.5" />} label="Done" value={String(session.done)} />
            <SessionStat icon={<Flame className="size-3.5" />} label="Per hour" value={pace ? String(pace) : '–'} />
            <Button variant="glass" icon={<Square className="size-3.5" />} onClick={end}>End</Button>
          </div>
        </div>
        <FilterSummary filters={filters} sheetName={sheet?.name ?? (filters.sheet ? 'Cold call sheet' : null)} />
      </Panel>

      {/* the deck */}
      {!deck || outcomes.isLoading ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <Skeleton className="h-[520px] rounded-[32px]" />
          <Skeleton className="h-[420px] rounded-[32px]" />
        </div>
      ) : !current ? (
        <Panel strong>
          <Empty
            art={<Agent config={agent} size={150} mood="celebrate" />}
            title={filters.sheet ? 'Sheet done for now!' : 'Queue cleared!'}
            body={filters.sheet
              ? 'Every business on this sheet has been called or is with a teammate. The ones you called come back to you in 2 days.'
              : 'No more cards match these filters right now. Follow-ups and call-backs come back on their own when they are due.'}
            action={<Button variant="primary" icon={<RotateCcw className="size-4" />} onClick={end}>{filters.sheet ? 'Choose something else' : 'Change filters'}</Button>}
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
          {/* Phones: card → log the call → message ideas. Desktop: card and ideas left, form right. */}
          <div className="relative lg:col-start-1 lg:row-start-1">
            {/* the cards waiting behind */}
            {deck.slice(1, 3).map((l, i) => (
              <motion.div
                key={`ghost-${l.id}`}
                layout
                className="glass absolute inset-x-0 top-0 h-full rounded-[32px]"
                initial={false}
                animate={{ y: (i + 1) * 12, scale: 1 - (i + 1) * 0.035, opacity: 0.7 - i * 0.25 }}
                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                style={{ zIndex: 0 }}
              />
            ))}
            <AnimatePresence mode="popLayout" custom={exit}>
              <motion.div
                key={current.id}
                custom={exit}
                variants={cardVariants}
                initial="enter"
                animate="center"
                exit="exit"
                className="glass-strong relative z-10 rounded-[32px] p-6 sm:p-8"
              >
                <AnimatePresence>
                  {stamp?.id === current.id && (
                    <motion.div
                      initial={{ scale: 1.8, opacity: 0, rotate: -14 }}
                      animate={{ scale: 1, opacity: 1, rotate: -8 }}
                      transition={{ type: 'spring', stiffness: 500, damping: 22 }}
                      className="pointer-events-none absolute right-6 top-6 z-20 rounded-2xl border-[3px] px-4 py-1.5 font-display text-[22px] font-black uppercase tracking-wider"
                      style={{ color: stamp.color, borderColor: stamp.color, background: 'var(--glass-strong)' }}
                    >
                      {stamp.label}
                    </motion.div>
                  )}
                </AnimatePresence>
                <LeadCard lead={current} outcomes={map} maxAttempts={maxAttempts} localTime
                  onEdited={(l) => setDeck((d) => d?.map((x) => (x.id === l.id ? l : x)) ?? d)}
                  onCall={() => setCallTick((n) => n + 1)}
                  script={<CallScriptPanel lead={current} sheetName={sheet?.name ?? null} openSignal={callTick}
                    onLeadUpdated={(l) => setDeck((d) => d?.map((x) => (x.id === l.id ? l : x)) ?? d)} />} />
              </motion.div>
            </AnimatePresence>
          </div>

          <Panel strong className="lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <OutcomeForm
              lead={current}
              outcomes={outcomes.data ?? []}
              busy={busy}
              onSubmit={done}
              onSkip={skip}
            />
            <div className="text-3 mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              <span><Kbd>1</Kbd>–<Kbd>6</Kbd> status</span>
              <span><Kbd>S</Kbd> skip</span>
              <span><Kbd>⌘</Kbd><Kbd>↵</Kbd> done</span>
              <span className="ml-auto">{session.done} done · {session.skipped} skipped this session</span>
            </div>
          </Panel>
          <div className="lg:col-start-1 lg:row-start-2">
            {filters.sheet
              ? <SheetGuide lead={current} sheetName={sheet?.name ?? 'Cold call sheet'} instructions={sheet?.instructions ?? null} />
              : <OutreachPanel lead={current} />}
          </div>
        </div>
      )}
    </>
  );
}

const cardVariants = {
  enter: { opacity: 0, y: 40, scale: 0.94 },
  center: { opacity: 1, y: 0, scale: 1, x: 0, rotate: 0, transition: { type: 'spring' as const, stiffness: 260, damping: 26 } },
  exit: (e: Exit) =>
    e.dir === 'skip'
      ? { opacity: 0, x: -360, rotate: -10, scale: 0.92, transition: { duration: 0.38, ease: [0.32, 0.72, 0, 1] } }
      : { opacity: 0, x: 420, y: -40, rotate: 9, scale: 0.92, transition: { duration: 0.42, ease: [0.32, 0.72, 0, 1] } },
};

function SessionStat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="fill hidden rounded-2xl px-3 py-1.5 md:block">
      <div className="text-3 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider [.midnight_&]:normal-case [.midnight_&]:tracking-normal">{icon}{label}</div>
      <div className="tabular text-[15px] font-extrabold">{value}</div>
    </div>
  );
}

function FilterSummary({ filters, sheetName }: { filters: QueueFilters; sheetName: string | null }) {
  const parts = (sheetName ? [sheetName] : [
    ...filters.services,
    ...filters.platforms,
    filters.from || filters.to ? `${filters.from ?? '…'} → ${filters.to ?? '…'}` : null,
  ]).filter(Boolean) as string[];
  if (!parts.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      <Filter className="text-3 size-3.5" />
      {parts.map((p) => (
        <span key={p} title={p} className="fill max-w-[260px] truncate rounded-full px-2.5 py-1 text-[12px] font-semibold">{p}</span>
      ))}
      <span className="text-3 text-[12px]"><X className="inline size-3" /> End the session to change</span>
    </div>
  );
}

