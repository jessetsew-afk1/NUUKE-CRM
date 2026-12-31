/**
 * Midnight Dialer home, for salespeople (the "Home (Today)" board): the day's calls in big type, the white ring
 * card, hold to start dialing, the cards waiting, who's on right now and the next meeting with Join.
 * Holding starts the same dial session as the classic page, and "What to dial" sets the same filters.
 * The classic Dialer page shows "Right now" and the meetings from the same hooks (useTeamOnline, useMeetingsBooked).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { format, isToday, isTomorrow } from 'date-fns';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { BookOpen, CalendarClock, ChevronDown, FileSpreadsheet, Inbox, Search, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { PushReminderCard } from '@/app/PushReminder';
import { usePeople } from '@/data/common';
import { emptyFilters, useFilterOptions, useMeetings, useQueueSummary, useToday, type QueueFilters } from '@/data/sales';
import { useMySheets } from '@/data/sheets';
import { useOnline } from '@/chat/data';
import type { Meeting, MySheet } from '@/lib/types';
import { addDaysISO, count, firstName, greeting, localISO } from '@/lib/format';
import { Instructions } from '@/sales/ColdCard';
import { HoldButton, Initial } from '@/m/ui';
import { PaperSheet, RoundButton } from '@/m/sheet';
import { PaperButton, PaperChips, PaperLabel } from '@/m/paper';
import { DateField } from '@/ui/kit';

/** The second, grey half of the big line: how the day is going. */
function mood(dials: number, target: number) {
  if (target > 0 && dials >= target) return 'Target smashed.';
  if (dials === 0) return 'Fresh start.';
  const p = target > 0 ? dials / target : 0;
  return p < 0.25 ? 'Warming up.' : p < 0.5 ? 'Good pace.' : p < 0.85 ? 'Strong start.' : 'Nearly there.';
}

/**
 * My meetings at a glance, for both looks' Dialer home: the scheduled ones still to come (or under way for up to
 * 30 minutes), soonest first, and how many I booked today.
 */
export function useMeetingsBooked() {
  const meetings = useMeetings();
  const now = Date.now();
  const all = meetings.data ?? [];
  const upcoming = all.filter((m) => m.status === 'scheduled' && Date.parse(m.starts_at) >= now - 30 * 60_000);
  const bookedToday = all.filter((m) => localISO(new Date(m.created_at)) === localISO()).length;
  return { meetings, upcoming, bookedToday };
}

export function MidnightDialerHome({ filters, setFilters, onStart }: { filters: QueueFilters; setFilters: (f: QueueFilters) => void; onStart: () => void }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const today = useToday();
  const sheets = useMySheets();
  const summary = useQueueSummary(filters);
  const { meetings, upcoming, bookedToday } = useMeetingsBooked();
  const [picking, setPicking] = useState(false);
  const t = today.data;
  const ready = summary.data ? summary.data.due_followups + summary.data.fresh + summary.data.skipped : 0;
  const sheet = sheets.data?.find((x) => x.id === filters.sheet) ?? null;
  const activeFilters = filters.sheet ? 0 : filters.services.length + filters.platforms.length + (filters.from || filters.to ? 1 : 0);

  // A sheet they've been taken off (or that was deleted) falls back to their own leads, as on the classic page.
  useEffect(() => {
    if (filters.sheet && sheets.data && !sheet) setFilters({ ...filters, sheet: null });
  }, [filters, sheets.data, sheet, setFilters]);

  const target = t?.target ?? 250;
  const pct = t && target > 0 ? Math.min(1, t.dials / target) : 0;
  const filterParts = sheet ? [sheet.name] : [...filters.services, ...filters.platforms, filters.from || filters.to ? `${filters.from ?? '…'} → ${filters.to ?? '…'}` : ''].filter(Boolean);

  return (
    <div className="mx-auto max-w-[640px] pb-6">
      <header className="flex items-center gap-3 px-1">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-[#9a9aa3]">{format(new Date(), 'EEEE d MMMM')}</div>
          <div className="truncate text-[16px] font-bold">{`${greeting()}, ${firstName(profile?.full_name)}`}</div>
        </div>
        <RoundButton label="Search my leads" onClick={() => navigate('/sales/leads?find=1')}><Search className="size-5" strokeWidth={2.2} /></RoundButton>
      </header>

      <h1 className="m-rise m-display mx-1 mb-[18px] mt-[22px] text-[42px] leading-[0.98] tracking-[-0.045em]">
        {t ? <>{`${count(t.dials)} of ${count(target)} calls.`} <span className="text-[#9a9aa3]">{mood(t.dials, target)}</span></>
          : <>Today&rsquo;s calls. <span className="text-[#9a9aa3]">{today.isError ? 'Couldn\u2019t load.' : 'Loading\u2026'}</span></>}
      </h1>

      <PushReminderCard className="mb-2.5" />

      <section className="m-rise flex items-center gap-[18px] rounded-[28px] bg-white p-5 text-[#0b0b10]" style={{ animationDelay: '.06s' }}>
        <div className="relative size-28 shrink-0">
          <svg width="112" height="112" viewBox="0 0 112 112" role="img" aria-label={`${Math.round(pct * 100)} percent of today's call goal`}>
            <circle cx="56" cy="56" r="46" fill="none" stroke="#eeeef2" strokeWidth="12" />
            <motion.circle cx="56" cy="56" r="46" fill="none" stroke="#7c5cff" strokeWidth="12" strokeLinecap="round" pathLength={100} strokeDasharray="100"
              transform="rotate(-90 56 56)" initial={{ strokeDashoffset: 100 }} animate={{ strokeDashoffset: 100 - pct * 100 }}
              transition={{ duration: 1.4, ease: [0.2, 0.8, 0.2, 1] }} style={{ opacity: pct > 0 ? 1 : 0 }} />
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <div>
              <div className="font-display text-[30px] font-black leading-none tracking-[-0.04em]">{t ? `${Math.round(pct * 100)}%` : '–'}</div>
              <div className="text-[11px] font-semibold text-[#6e6e76]">of goal</div>
            </div>
          </div>
        </div>
        <div className="grid min-w-0 flex-1 gap-3">
          <div>
            <div className="text-[12px] font-semibold text-[#6e6e76]">Connected</div>
            <div className="truncate font-display text-[22px] font-extrabold tracking-[-0.03em]">
              {t ? count(t.connected) : '–'}{t && t.dials > 0 && <span className="font-sans text-[13px] font-bold tracking-normal text-[#6e6e76]">{` of ${count(t.dials)}`}</span>}
            </div>
          </div>
          <div className="h-px bg-[#ececf0]" />
          <div>
            <div className="text-[12px] font-semibold text-[#6e6e76]">Meetings booked</div>
            <div className="truncate font-display text-[22px] font-extrabold tracking-[-0.03em]">
              {meetings.data ? count(upcoming.length) : '–'}
              {bookedToday > 0 && <span className="font-sans text-[13px] font-bold tracking-normal text-[#1a8f66]">{` +${bookedToday} today`}</span>}
            </div>
          </div>
        </div>
      </section>

      <HoldButton tone="dark" className="m-rise mt-3 [animation-delay:.1s]" disabled={!summary.data || ready === 0} onDone={onStart}
        hint={summary.isLoading ? 'Counting cards\u2026' : summary.isError ? 'Couldn\u2019t count your cards just now.'
          : <><b className="font-bold text-white">{count(ready)}</b>{` card${ready === 1 ? '' : 's'} ready${sheet ? ` on ${sheet.name}` : activeFilters ? ' with these filters' : ''}`}</>}>
        {ready === 0 && summary.data ? 'Nothing to dial' : 'Hold to start dialing'}
      </HoldButton>

      <RightNow />

      <section className="m-rise mt-3 rounded-[28px] bg-white p-[18px] text-[#0b0b10]" style={{ animationDelay: '.18s' }}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-[18px] font-extrabold tracking-[-0.02em]">Your cards</h2>
          <button type="button" onClick={() => setPicking(true)} aria-haspopup="dialog"
            className="m-press relative flex h-9 items-center gap-1.5 rounded-full bg-[#f2f2f5] px-3.5 text-[13px] font-bold after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']">
            <SlidersHorizontal className="size-4" strokeWidth={2.4} />What to dial
            {(activeFilters > 0 || !!sheet) && <span className="grid size-[18px] place-items-center rounded-full bg-iris text-[11px] text-white">{sheet ? 1 : activeFilters}</span>}
          </button>
        </div>
        <div className="mt-3.5 grid grid-cols-3 gap-2">
          {([['Follow-ups', summary.data?.due_followups, '#b86e00'], [sheet ? 'Not called' : 'Fresh', summary.data?.fresh, '#4b2fd6'], ['Skipped', summary.data?.skipped, '#6e6e76']] as const).map(([label, v, c]) => (
            <div key={label} className="min-w-0 rounded-[18px] bg-[#f4f4f7] px-3 py-2.5">
              <div className="truncate text-[12px] font-bold" style={{ color: c }}>{label}</div>
              <div className="tabular mt-0.5 font-display text-[24px] font-black leading-none tracking-[-0.03em]">{v === undefined ? '–' : count(v)}</div>
            </div>
          ))}
        </div>
        {filterParts.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {filterParts.map((p) => <span key={p} className="max-w-full truncate rounded-full bg-[#f2f2f5] px-2.5 py-1 text-[12px] font-semibold text-[#4a4a52]">{p}</span>)}
          </div>
        )}
        {summary.data && summary.data.scheduled_later > 0 && (
          <p className="mt-3 flex items-start gap-1.5 text-[13px] text-[#6e6e76]">
            <CalendarClock className="mt-0.5 size-3.5 shrink-0" />{count(summary.data.scheduled_later)} more come back later as follow-ups and call-backs.
          </p>
        )}
      </section>


      {upcoming[0] && <NextMeeting m={upcoming[0]} />}

      <WhatToDial open={picking} onClose={() => setPicking(false)} filters={filters} setFilters={setFilters} sheets={sheets.data ?? []} sheet={sheet} ready={summary.data ? ready : null} />
    </div>
  );
}

/* ------------------------------------------------------------------------ right now */
/** The rest of the sales team (not me), the ones with the app open right now first; for "Right now" in both looks. */
export function useTeamOnline() {
  const { profile } = useAuth();
  const people = usePeople();
  const online = useOnline();
  const team = useMemo(() => (people.data ?? [])
    .filter((p) => p.is_active && p.role === 'sales' && p.id !== profile?.id)
    .sort((a, b) => Number(online.has(b.id)) - Number(online.has(a.id)) || a.full_name.localeCompare(b.full_name)), [people.data, online, profile?.id]);
  return { team, online };
}

/** The sales team with the app open right now (green dot), then the rest, dimmed. */
function RightNow() {
  const { team, online } = useTeamOnline();
  if (!team.length) return null;
  const live = team.filter((p) => online.has(p.id));
  const on = live.length;
  // The faces are the people on now; before anyone is, the team, dimmed.
  const pool = on ? live : team;
  const shown = pool.slice(0, pool.length > 7 ? 6 : 7);
  return (
    <section className="m-rise mt-3 rounded-[28px] bg-[#121215] p-[18px]" style={{ animationDelay: '.14s' }}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[18px] font-extrabold tracking-[-0.02em]">Right now</h2>
        <span className="text-[13px] font-semibold text-[#9a9aa3]">{on ? `${on} of ${team.length} online` : 'Nobody else on yet'}</span>
      </div>
      <div className="mt-3.5 flex">
        {shown.map((p) => {
          const live = online.has(p.id);
          return (
            <span key={p.id} title={`${p.full_name}${live ? ' · online' : ''}`} className="relative -mr-2 rounded-full border-[3px] border-[#121215] bg-[#121215]">
              <Initial name={p.full_name} size={34} className={clsx(!live && 'opacity-45')} />
              {live && <span aria-hidden className="absolute -bottom-0.5 -right-0.5 size-[11px] rounded-full border-2 border-[#121215] bg-mint" />}
            </span>
          );
        })}
        {pool.length > shown.length && (
          <span className="relative -mr-2 grid size-10 place-items-center rounded-full border-[3px] border-[#121215] bg-[#2a2a30] font-display text-[13px] font-black text-[#c9c9d1]">
            +{pool.length - shown.length}
          </span>
        )}
      </div>
      <span className="sr-only">{team.filter((p) => online.has(p.id)).map((p) => p.full_name).join(', ') || 'Nobody else is online'}</span>
    </section>
  );
}

/* --------------------------------------------------------------------- next meeting */
/** "Zoom", "Google Meet", "Teams" or "Video call" for a meeting link; a typed place as it is. */
export function where(location: string | null) {
  if (!location) return 'Meeting';
  if (!/^https?:/i.test(location)) return location;
  const host = (() => { try { return new URL(location).hostname; } catch { return ''; } })();
  return /zoom\./.test(host) ? 'Zoom' : /meet\.google\./.test(host) ? 'Google Meet' : /teams\./.test(host) ? 'Teams' : 'Video call';
}
/** "in 42 minutes", "later today", "tomorrow" or the day. */
export function when(starts: Date) {
  const mins = Math.round((starts.getTime() - Date.now()) / 60_000);
  if (mins <= 0) return 'now';
  if (mins < 60) return `in ${mins} minute${mins === 1 ? '' : 's'}`;
  if (isToday(starts)) return mins < 180 ? `in ${Math.floor(mins / 60)} h ${mins % 60} min` : 'later today';
  if (isTomorrow(starts)) return 'tomorrow';
  return format(starts, 'EEE d MMM');
}

function NextMeeting({ m }: { m: Meeting }) {
  const d = new Date(m.starts_at);
  const join = m.location && /^https?:/i.test(m.location) ? m.location : null;
  return (
    <section className="m-rise mt-3 flex items-center gap-3.5 rounded-[28px] bg-[#121215] p-[18px]" style={{ animationDelay: '.22s' }}>
      <Link to="/sales/meetings" className="flex min-w-0 flex-1 items-center gap-3.5">
        <span className="flex size-[52px] shrink-0 flex-col items-center justify-center rounded-[16px] bg-[#1f1f25]">
          <span className="text-[11px] font-bold text-[#9a9aa3]">{format(d, 'a')}</span>
          <span className="font-display text-[17px] font-extrabold leading-tight">{format(d, 'h:mm')}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{m.title}</span>
          <span className="block truncate text-[13px] text-[#9a9aa3]">{`${where(m.location)} · ${when(d)}`}</span>
        </span>
      </Link>
      {join ? (
        <a href={join} target="_blank" rel="noreferrer" className="m-press grid h-10 shrink-0 place-items-center rounded-full bg-white px-[18px] text-[14px] font-bold text-[#0b0b10]">Join</a>
      ) : (
        <Link to="/sales/meetings" className="m-press grid h-10 shrink-0 place-items-center rounded-full bg-white px-[18px] text-[14px] font-bold text-[#0b0b10]">Open</Link>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------- what to dial */
/** The classic page's filter panel on the white sheet: a cold call sheet, or my leads by service, platform and date. */
function WhatToDial({ open, onClose, filters, setFilters, sheets, sheet, ready }: {
  open: boolean; onClose: () => void; filters: QueueFilters; setFilters: (f: QueueFilters) => void; sheets: MySheet[]; sheet: MySheet | null; ready: number | null;
}) {
  const navigate = useNavigate();
  const options = useFilterOptions();
  const activeFilters = filters.sheet ? 0 : filters.services.length + filters.platforms.length + (filters.from || filters.to ? 1 : 0);
  const toggle = (key: 'services' | 'platforms', v: string) =>
    setFilters({ ...filters, [key]: filters[key].includes(v) ? filters[key].filter((x) => x !== v) : [...filters[key], v] });
  const todayISO = localISO();
  const presets = [
    { label: 'Last 7 days', from: addDaysISO(todayISO, -6), to: todayISO },
    { label: 'Last 30 days', from: addDaysISO(todayISO, -29), to: todayISO },
    { label: 'Last 90 days', from: addDaysISO(todayISO, -89), to: todayISO },
  ];
  return (
    <PaperSheet open={open} onClose={onClose} label="What to dial"
      footer={(
        <div className="flex gap-2">
          {activeFilters > 0 && (
            <button type="button" onClick={() => setFilters({ ...emptyFilters, sheet: filters.sheet })} className="m-press h-14 shrink-0 rounded-[28px] bg-[#f2f2f5] px-5 text-[15px] font-bold">Clear</button>
          )}
          <PaperButton onClick={onClose}>{ready === null ? 'Done' : ready === 0 ? 'Nothing to dial yet' : `Show ${count(ready)} card${ready === 1 ? '' : 's'}`}</PaperButton>
        </div>
      )}>
      <h2 className="m-display text-[28px] tracking-[-0.035em]">What to dial</h2>
      <p className="mt-1 text-[14px] text-[#6e6e76]">Your cards come in this order until you change it.</p>

      {sheets.length > 0 && (
        <>
          <PaperLabel>What to dial</PaperLabel>
          <PaperChips label="What to dial" options={[{ v: 'mine', label: 'My leads' }, ...sheets.map((x) => ({ v: String(x.id), label: <><FileSpreadsheet className="mr-1 inline size-3.5" />{x.name}</>, n: x.ready }))]}
            isOn={(v) => (v === 'mine' ? !filters.sheet : filters.sheet === Number(v))}
            onToggle={(v) => setFilters({ ...filters, sheet: v === 'mine' ? null : Number(v) })} />
        </>
      )}

      {sheet ? <SheetNotes sheet={sheet} /> : (
        <>
          {options.isError && (
            <div className="mt-4 flex items-center gap-3 rounded-[20px] bg-[#fff4e0] px-4 py-3 text-[13px] font-semibold text-[#8a5200]">
              <span className="flex-1">Couldn&rsquo;t load your filters just now.</span>
              <button type="button" onClick={() => void options.refetch()} className="m-press h-9 rounded-full bg-white px-3.5 font-bold">{options.isFetching ? 'Trying…' : 'Retry'}</button>
            </div>
          )}
          <PaperLabel>Service</PaperLabel>
          {options.isLoading ? <div className="skeleton h-[38px] w-full rounded-full" /> : <MoreChips label="Service" items={options.data?.services ?? []} selected={filters.services} onToggle={(v) => toggle('services', v)} />}
          <PaperLabel>Lead platform</PaperLabel>
          <MoreChips label="Lead platform" items={options.data?.platforms ?? []} selected={filters.platforms} onToggle={(v) => toggle('platforms', v)} />
          <PaperLabel>Enquiry date</PaperLabel>
          <PaperChips label="Enquiry date"
            options={[...presets.map((p) => ({ v: p.label, label: p.label })), { v: 'any', label: 'Any time' }]}
            isOn={(v) => (v === 'any' ? !filters.from && !filters.to : presets.some((p) => p.label === v && filters.from === p.from && filters.to === p.to))}
            onToggle={(v) => { const p = presets.find((x) => x.label === v); setFilters({ ...filters, from: p?.from ?? null, to: p?.to ?? null }); }} />
          <div className="mt-2 grid grid-cols-2 gap-2">
            <DateField variant="paper" clearable placeholder="Any day" label="From" value={filters.from ?? ''} onChange={(e) => setFilters({ ...filters, from: e.target.value || null })} />
            <DateField variant="paper" clearable placeholder="Any day" label="To" value={filters.to ?? ''} onChange={(e) => setFilters({ ...filters, to: e.target.value || null })} />
          </div>
        </>
      )}

      <button type="button" onClick={() => { onClose(); navigate('/sales/leads'); }} className="m-press mt-5 flex items-center gap-2 text-[14px] font-bold text-[#4b2fd6]">
        <Inbox className="size-4" /> Browse all my leads instead
      </button>
    </PaperSheet>
  );
}

/** The busiest options first; the long tail folds behind "Show more" (anything picked stays visible). */
function MoreChips({ items, selected, onToggle, label, limit = 10 }: {
  items: { value: string; count: number }[]; selected: string[]; onToggle: (v: string) => void; label: string; limit?: number;
}) {
  const [open, setOpen] = useState(false);
  const sorted = [...items].sort((a, b) => b.count - a.count);
  const shown = open ? sorted : sorted.filter((s, i) => i < limit || selected.includes(s.value));
  const hidden = sorted.length - shown.length;
  if (!items.length) return <p className="text-[13px] text-[#9a9aa3]">None on your leads yet.</p>;
  return (
    <>
      <PaperChips multi label={label} options={shown.map((s) => ({ v: s.value, label: s.value, n: s.count }))} isOn={(v) => selected.includes(v)} onToggle={onToggle} />
      {(hidden > 0 || (open && sorted.length > limit)) && (
        <button type="button" onClick={() => setOpen((o) => !o)} className="m-press mt-1.5 h-9 px-1 text-[13px] font-bold text-[#4b2fd6]">
          {hidden > 0 ? `Show ${hidden} more` : 'Show less'}
        </button>
      )}
    </>
  );
}

function SheetNotes({ sheet }: { sheet: MySheet }) {
  const [open, setOpen] = useState(false);
  const has = !!sheet.instructions?.trim();
  return (
    <div className="mt-3">
      <div className="rounded-[20px] bg-[#f4f4f7] p-4 text-[14px] leading-relaxed">
        <p><b>{sheet.name}</b> is a cold call sheet: a session on it only shows its {count(sheet.total)} businesses, Priority A first.</p>
        <p className="mt-1.5 text-[#6e6e76]">Everyone on this sheet shares it. A business you call stays with you and comes back to you in 2 days, so nobody else calls it.</p>
      </div>
      {has && (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="m-press mt-3 flex h-9 items-center gap-2 text-[14px] font-bold">
            <BookOpen className="size-4" /> How to work this sheet <ChevronDown className={clsx('size-4 transition-transform', open && 'rotate-180')} />
          </button>
          {open && <Instructions text={sheet.instructions!} className="mt-1 max-h-[320px] overflow-y-auto rounded-[20px] bg-[#f4f4f7] p-4" />}
        </>
      )}
    </div>
  );
}
