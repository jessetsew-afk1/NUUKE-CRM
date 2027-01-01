import SmsHandoff from '@/samples/SmsHandoff';
import { call as readSheet } from '@/lib/supabase';
import { useQuery as useSheetQuery } from '@tanstack/react-query';
/**
 * Texts: a salesperson's text kit. "Send text" copies the lead's message and opens a
 * new Zoom Phone text with their number already in; they paste, check, send, then tick
 * what happened. Only offered between 9am and 8pm in the lead's own time zone.
 */
import { useSearchParams } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import Papa from 'papaparse';
import { Ban, CalendarCheck, Check, Clock, Copy, Download, Gift, History, MessageSquareText, Phone, PhoneOff, Repeat, Reply, RotateCcw, Search, Send, ThumbsUp, Upload, X } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useNotifications } from '@/app/notifications';
import { usePeople } from '@/data/common';
import { startZoom, useMyZoom } from '@/data/zoomTexts';
import { readWorkbook, tableOf, text } from '@/admin/workbook';
import {
  FOLLOWUP_COLUMNS, FOLLOWUP_GAP_DAYS, KIT_STATUS, REPLIED, TEXT_FROM, TEXT_UNTIL, assignTexts, followupSheet, loadFollowups, localTime, nextTouch, prettyPhone, refreshKitRow,
  signedMessage, tidyAsk, touchesSent, useMarkText, useTextKit, versionStats, zoomSmsHref,
  type FollowupRow, type KitStatus, type KitText,
} from '@/data/textKit';
import { dayShort, localISO, pct } from '@/lib/format';
import { Button, Chip, Empty, Input, PageHeader, Panel, Picker, Pill, Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { useZoomLink } from '@/lib/zoomLaunch';
import { AutoTexts } from './AutoTexts';
import { Playbook, ReplyAssistant } from './ReplyAssistant';

type View = KitStatus | 'all' | 'due' | 'next';

const FILTERS: { key: View; label: string }[] = [
  { key: 'next', label: 'Up next' },
  { key: 'due', label: 'Follow-ups due' },
  { key: 'to_text', label: 'To text' },
  { key: 'texted', label: 'Texted' },
  { key: 'replied', label: 'Replied' },
  { key: 'interested', label: 'Interested' },
  { key: 'meeting_booked', label: 'Meeting booked' },
  { key: 'opted_out', label: 'Opted out' },
  { key: 'blocked', label: "Can't text" },
  { key: 'all', label: 'All' },
];

/** Cards drawn at once; more come in on "Show more", so a long list stays quick. */
const SHOW = 40;

/** Up next takes this many follow-ups, then this many new texts, and repeats. */
const BATCH = 5;

/** Follow-ups and new texts in turns: BATCH of one, then BATCH of the other. When one runs out, the rest of the other follows. */
function takeTurns<T>(followUps: T[], fresh: T[]) {
  const out: T[] = [];
  for (let i = 0; i < Math.max(followUps.length, fresh.length); i += BATCH) out.push(...followUps.slice(i, i + BATCH), ...fresh.slice(i, i + BATCH));
  return out;
}

const VERSION_NOTE = { A: 'Free offer up front', B: 'An idea for their project, then the offer' } as const;

/** Re-render every minute so "their time" and the 9am–8pm window stay current. */
function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

const ORDINAL = { 2: '2nd', 3: '3rd' } as const;

const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;

/** Short names for the zones a kit can hold. */
const ZONE_NAME: Record<string, string> = {
  'America/New_York': 'Eastern', 'America/Chicago': 'Central', 'America/Denver': 'Mountain', 'America/Phoenix': 'Arizona',
  'America/Los_Angeles': 'Pacific', 'America/Anchorage': 'Alaska', 'Pacific/Honolulu': 'Hawaii', 'America/Puerto_Rico': 'Puerto Rico',
};
const zoneName = (tz: string) => ZONE_NAME[tz] ?? tz.split('/').pop()!.replace(/_/g, ' ');

/** Minutes ahead of UTC right now, so zones list east to west. */
const offsetFmt = new Map<string, Intl.DateTimeFormat>();
function utcOffset(tz: string, now: Date) {
  let f = offsetFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    offsetFmt.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - now.getTime()) / 60_000;
}

type ZoneKey = 'all' | 'open' | string;

/** Lower-case, without accents, so "jose" finds "José". */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A search matches the name, or the number once three or more digits are typed. */
function matches(r: KitText, term: string) {
  const digits = term.replace(/\D/g, '');
  return fold(r.name).includes(fold(term)) || (digits.length >= 3 && r.phone.replace(/\D/g, '').includes(digits));
}

export default function TextsPage() {
  const { profile } = useAuth();
  const rows = useTextKit();
  const people = usePeople();
  const now = useMinute();
  const [filter, setFilter] = useState<View>('next');
  const [zone, setZone] = useState<ZoneKey>('all');
  const [q, setQ] = useState('');
  const [who, setWho] = useState<string>('all');
  const term = q.trim();
  const everyone = rows.data ?? [];
  const isAdmin = profile?.role === 'admin';
  // Admins see every kit; they can narrow it to one person's list.
  const all = who === 'all' ? everyone : everyone.filter((r) => r.owner_id === who);
  // Who has a follow-up due, worked out once a minute rather than on every check.
  const dueIds = useMemo(() => new Set(everyone.filter((r) => nextTouch(r, now)?.due).map((r) => r.id)), [everyone, now]);
  const isDue = (r: KitText) => dueIds.has(r.id);
  const inView = (r: KitText, v: View) => v === 'all' || (v === 'due' ? isDue(r) : v === 'next' ? isDue(r) || r.status === 'to_text' : r.status === v);
  // A "texted back" notification opens on that person's card.
  const [params, setParams] = useSearchParams();
  const cardId = Number(params.get('card')) || null;
  const opened = cardId ? everyone.find((r) => r.id === cardId) ?? null : null;
  useIncoming();
  // The card someone is replying on stays put, even once it moves to Replied.
  const [replyingOn, setReplyingOn] = useState<number | null>(null);
  const inStatus = all.filter((r) => inView(r, filter) || r.id === replyingOn);
  const inZone = (r: KitText, z: ZoneKey) => z === 'all' || (z === 'open' ? localTime(r.time_zone, now).ok : r.time_zone === z);
  const zones = [...new Set(all.map((r) => r.time_zone))].sort((a, b) => utcOffset(b, now) - utcOffset(a, now));
  // A search looks through every list, so a name is found whether or not they've been texted yet.
  const listed = opened ? [opened] : term ? all.filter((r) => matches(r, term)) : inStatus.filter((r) => inZone(r, zone) || r.id === replyingOn);
  // Up next mixes the two so follow-ups (people who already know the name) never pile up behind new texts.
  const shown = !opened && !term && filter === 'next' ? takeTurns(listed.filter((r) => r.status !== 'to_text'), listed.filter((r) => r.status === 'to_text')) : listed;
  const owners = [...new Set(everyone.map((r) => r.owner_id))];
  const ownerName = (id: string) => (id === profile?.id ? profile.full_name : people.data?.find((p) => p.id === id)?.full_name) ?? 'someone';
  const forOthers = owners.some((id) => id !== profile?.id);
  const kits = [...new Set(all.map((r) => r.kit))];
  const [limit, setLimit] = useState(SHOW);
  useEffect(() => { setLimit(SHOW); }, [filter, zone, term, who]);
  const visible = shown.slice(0, limit);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow={kits.length ? `${kits.join(' & ')} text kit` : 'Text kit'}
        title="Texts"
        sub={forOthers
          ? `${everyone.length} leads for ${owners.map(ownerName).join(', ')} to text from Zoom.`
          : `${all.length} leads to text from Zoom, newest first. Send text copies the message and opens Zoom with their number in. Paste it, check it, send.`}
      />

      <ZoomBar />
      <SmsHandoff mode="rep" />
      <SheetInbox admin={isAdmin} viewer={profile?.id ?? ''} />
      <Panel className="mb-4">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#0B5CFF1f] text-[#0B5CFF]"><MessageSquareText className="size-[18px]" /></span>
          <ul className="text-2 grid gap-1 text-[13.5px]">
            <li><b className="text-[color:var(--text)]">One at a time.</b> Tap Send text, press <b className="text-[color:var(--text)]">Ctrl+V</b> (⌘V on a Mac, or hold and Paste on a phone) in Zoom, then send.</li>
            <li>Only between {hourLabel(TEXT_FROM)} and {hourLabel(TEXT_UNTIL)} their time. The button waits outside those hours.</li>
            <li>Got a reply? Tap <b className="text-[color:var(--text)]">They replied</b>, paste their message, and you get a suggested answer to send back.</li>
            <li>Zoom adds the opt-out line. If they reply STOP or "no", tick <b className="text-[color:var(--text)]">Opted out</b> and never text them again.</li>
            <li>Zoom won't send to the number? Tick <b className="text-[color:var(--text)]">Can't text</b>. It's kept apart from opt-outs.</li>
            <li>Keen on a call? Tick <b className="text-[color:var(--text)]">Interested</b>, then <b className="text-[color:var(--text)]">Meeting booked</b> once it's in the calendar.</li>
            <li>No answer? A <b className="text-[color:var(--text)]">2nd text</b> comes due {FOLLOWUP_GAP_DAYS} days later, then a 3rd. Anyone who replied or opted out gets no more.</li>
            <li>Work from <b className="text-[color:var(--text)]">Up next</b>: {BATCH} follow-ups, then {BATCH} new texts, then {BATCH} follow-ups, and so on, top to bottom.</li>
          </ul>
        </div>
      </Panel>


      {isAdmin && <AutoTexts />}
      {isAdmin && <HandOut everyone={everyone} ownerName={ownerName} />}
      {isAdmin && everyone.length > 0 && <FollowUps everyone={everyone} ownerName={ownerName} />}
      {isAdmin && <Playbook />}

      {isAdmin && owners.length > 1 && (
        <div className="scroll-x mb-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible" aria-label="Whose list">
          <Chip active={who === 'all'} onClick={() => setWho('all')} count={everyone.length}>Everyone</Chip>
          {owners.map((id) => (
            <Chip key={id} active={who === id} onClick={() => setWho(id)} count={everyone.filter((r) => r.owner_id === id).length}>{ownerName(id)}</Chip>
          ))}
        </div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {versionStats(all).map((v) => (
          <Panel key={v.version} className="!p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Pill tone={v.version === 'A' ? 'info' : 'iris'} solid>Version {v.version}</Pill>
                <span className="text-2 text-[12.5px]">{VERSION_NOTE[v.version]}</span>
              </div>
            </div>
            <div className="tabular mt-3 flex items-baseline gap-4 text-[13px]">
              <span><b className="font-display text-[22px] font-extrabold">{v.sent}</b><span className="text-2"> / {v.total} texted</span></span>
              <span><b className="font-display text-[22px] font-extrabold">{v.replied}</b><span className="text-2"> replied{v.rate !== null ? ` (${pct(v.rate)})` : ''}</span></span>
              {v.optedOut > 0 && <span className="text-2">{v.optedOut} opted out</span>}
            </div>
          </Panel>
        ))}
      </div>

      <div className="relative mb-3">
        <Input placeholder="Search by name or number" value={q} onChange={(e) => setQ(e.target.value)}
          leading={<Search className="size-4" />} aria-label="Search texts" />
        {q && (
          <button onClick={() => setQ('')} aria-label="Clear search"
            className="text-3 absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full hover:bg-[var(--fill)]">
            <X className="size-4" />
          </button>
        )}
      </div>

      <div className={clsx('scroll-x mb-3 flex gap-2 overflow-x-auto pb-1', term && 'opacity-50')}>
        {FILTERS.map((f) => (
          <Chip key={f.key} active={!term && filter === f.key} onClick={() => { setQ(''); setFilter(f.key); }}
            count={all.filter((r) => inView(r, f.key) && inZone(r, zone)).length}>{f.label}</Chip>
        ))}
      </div>

      {zones.length > 1 && (
        <div className={clsx('scroll-x mb-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible', term && 'opacity-50')} aria-label="Time zones">
          <Chip active={!term && zone === 'all'} onClick={() => { setQ(''); setZone('all'); }} count={inStatus.length}>All time zones</Chip>
          <Chip active={!term && zone === 'open'} onClick={() => { setQ(''); setZone('open'); }} dot="#30C46C"
            count={inStatus.filter((r) => inZone(r, 'open')).length}>Open now</Chip>
          {zones.map((z) => {
            const t = localTime(z, now);
            return (
              <Chip key={z} active={!term && zone === z} onClick={() => { setQ(''); setZone(z); }} dot={t.ok ? '#30C46C' : '#8E8AA0'}
                count={inStatus.filter((r) => r.time_zone === z).length}>{zoneName(z)} · {t.label}</Chip>
            );
          })}
        </div>
      )}

      {opened && (
        <div className="mb-3 flex items-center gap-2 text-[13px]">
          <span className="text-2">Showing {opened.name} only.</span>
          <Button size="sm" variant="ghost" onClick={() => setParams({}, { replace: true })}>Back to the list</Button>
        </div>
      )}
      {term && !opened && !rows.isLoading && (
        <p className="text-2 mb-3 text-[13px]">{shown.length} {shown.length === 1 ? 'match' : 'matches'} for “{term}” across every list.</p>
      )}
      {rows.isLoading ? <Skeleton className="h-64" /> : shown.length ? (
        <div className="grid grid-cols-1 gap-3">
          {visible.map((r) => <TextCard key={r.id} r={r} startOpen={r.id === cardId} now={now} sender={ownerName(r.owner_id)} owner={isAdmin && owners.length > 1 ? ownerName(r.owner_id) : null}
            onReplying={(open) => setReplyingOn(open ? r.id : null)} />)}
          {shown.length > visible.length && (
            <Button variant="ghost" className="justify-self-center" onClick={() => setLimit((n) => n + SHOW)}>
              Show {Math.min(SHOW, shown.length - visible.length)} more · {shown.length - visible.length} left
            </Button>
          )}
        </div>
      ) : (
        <Empty
          title={term ? 'Nobody by that name' : zone !== 'all' && inStatus.length ? (zone === 'open' ? 'Nobody is in texting hours right now' : `Nobody here in ${zoneName(zone)}`) : filter === 'to_text' ? 'Everyone has been texted' : filter === 'due' ? 'No follow-ups due' : filter === 'next' ? 'All caught up' : 'Nobody here'}
          body={term ? 'Try part of their first or last name, or their number.'
            : zone !== 'all' && inStatus.length ? `Texting opens at ${hourLabel(TEXT_FROM)} in each lead's own time zone. Try another zone.`
            : filter === 'to_text' || filter === 'next' ? 'Check Texted for anyone who replies.'
            : filter === 'due' ? `A 2nd text comes due ${FOLLOWUP_GAP_DAYS} days after the 1st, and a 3rd ${FOLLOWUP_GAP_DAYS} days after that, for anyone who hasn't answered.` : undefined} />
      )}
    </div>
  );
}

/** When someone texts back, their card and conversation refresh by themselves. */
function useIncoming() {
  const { items } = useNotifications();
  const qc = useQueryClient();
  const done = useRef<Set<number> | null>(null);
  useEffect(() => {
    const replies = items.filter((n) => n.kind === 'texts.reply');
    if (!done.current) { done.current = new Set(replies.map((n) => n.id)); return; }
    for (const n of replies) {
      if (done.current.has(n.id)) continue;
      done.current.add(n.id);
      const kit = Number((n.data as { kit_id?: number } | null)?.kit_id);
      if (kit) { void refreshKitRow(qc, kit); void qc.invalidateQueries({ queryKey: ['text-thread', kit] }); }
    }
  }, [items, qc]);
}

const ZOOM_SAYS: Record<string, { title: string; tone: 'success' | 'warning' }> = {
  connected: { title: 'Zoom connected', tone: 'success' },
  cancelled: { title: 'Zoom was not connected', tone: 'warning' },
  expired: { title: 'That took too long. Tap Connect Zoom again.', tone: 'warning' },
  no_number: { title: 'That Zoom login has no phone number', tone: 'warning' },
  taken: { title: 'Someone else already connected that Zoom number', tone: 'warning' },
  failed: { title: "Zoom didn't connect. Try again, or tell an admin.", tone: 'warning' },
};

/** Each rep connects their own Zoom once; after that replies arrive on the card and go out from it. */
function ZoomBar() {
  const { mine, ready } = useMyZoom();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const back = params.get('zoom');
  useEffect(() => {
    if (!back) return;
    toast(ZOOM_SAYS[back] ?? ZOOM_SAYS.failed);
    setParams((p) => { p.delete('zoom'); return p; }, { replace: true });
  }, [back, setParams, toast]);
  if (!ready) return null;
  return (
    <Panel className="mb-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold">{mine?.last_error ? 'Zoom needs attention' : mine ? 'Zoom connected' : 'Connect your Zoom'}</div>
          <p className="text-2 text-[13px]">{mine?.last_error || (mine ? 'Reconnect with your own Zoom account to approve updated SMS permissions.' : 'Sign in with your own Zoom account to connect your number.')}</p>
        </div>
        <Button variant="primary" loading={busy} onClick={async () => {
          setBusy(true);
          try { window.location.href = (await startZoom()).url; }
          catch (e) { toast({ title: 'Not connected', body: (e as Error).message, tone: 'warning' }); setBusy(false); }
        }}>{mine ? 'Reconnect Zoom' : 'Connect Zoom'}</Button>
      </div>
    </Panel>
  );
}

/** Admins hand leads still to text from one person to another, e.g. 50 to each setter. */
function HandOut({ everyone, ownerName }: { everyone: KitText[]; ownerName: (id: string) => string }) {
  const people = usePeople();
  const qc = useQueryClient();
  const toast = useToast();
  const toText = (id: string) => everyone.filter((r) => r.owner_id === id && r.status === 'to_text').length;
  const givers = [...new Set(everyone.map((r) => r.owner_id))].filter((id) => toText(id) > 0);
  const takers = (people.data ?? []).filter((p) => p.is_active && (p.role === 'setter' || p.role === 'sales'));
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [count, setCount] = useState('50');
  const [busy, setBusy] = useState(false);
  const giver = from ?? [...givers].sort((a, b) => toText(b) - toText(a))[0] ?? null;
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const give = async () => {
    if (!giver || !to || !n) return;
    setBusy(true);
    try {
      const moved = await assignTexts(to, n, giver);
      await qc.invalidateQueries({ queryKey: ['text-kit'] });
      toast({ title: `Gave ${moved} ${moved === 1 ? 'lead' : 'leads'} to ${ownerName(to)}`, body: 'They see them under Texts.', tone: 'success' });
    } catch (e) {
      toast({ title: 'Not handed out', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  if (!givers.length) return null;
  return (
    // Above the panels below it, so the person picker's menu isn't hidden behind them.
    <Panel className="relative z-10 mb-4">
      <div className="mb-3 flex items-center gap-2 text-[14px] font-bold"><Gift className="size-4 text-iris" /> Hand out leads</div>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_110px_auto] sm:items-end">
        <Picker label="From" value={giver} onChange={setFrom}
          options={givers.map((id) => ({ value: id, label: `${ownerName(id)} · ${toText(id)} to text` }))} />
        <Picker label="To" value={to} onChange={setTo} placeholder="Choose a person"
          options={takers.filter((p) => p.id !== giver).map((p) => ({ value: p.id, label: `${p.full_name}${p.role === 'setter' ? ' (setter)' : ''}` }))} />
        <Input label="How many" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        <Button variant="primary" loading={busy} disabled={!giver || !to || !n} onClick={give}>Give {n || ''}</Button>
      </div>
      <p className="text-3 mt-2 text-[12.5px]">
        Moves the last {n || 'N'} leads in {giver ? ownerName(giver) : 'their'}'s To text list (the newest batch added). Texted and replied leads stay put.
        Their messages open with their own name, e.g. "Ashley here, from Isaiah's team."
      </p>
    </Panel>
  );
}

/** Find a column by any of these header names. */
const col = (header: string[], ...names: RegExp[]) => header.findIndex((h) => names.some((n) => n.test(h.trim())));

/**
 * Admins hand the follow-up sheet to a bot to write the 2nd and 3rd texts, then upload
 * it back. A "Said no" column (yes / y / x) opts those people out so they're never texted again.
 */
function FollowUps({ everyone, ownerName }: { everyone: KitText[]; ownerName: (id: string) => string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const open = everyone.filter((r) => r.status === 'to_text' || r.status === 'texted');
  const written = open.filter((r) => r.followup_2 && r.followup_3).length;
  const missing = open.length - written;
  const due = everyone.filter((r) => nextTouch(r)?.due).length;

  const download = (onlyMissing: boolean) => {
    const csv = Papa.unparse({ fields: [...FOLLOWUP_COLUMNS], data: followupSheet(everyone, ownerName, onlyMissing) });
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `NUUKE text follow-ups ${localISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const tabs = await readWorkbook(file);
      const { header, body } = tabs.map(tableOf).sort((a, b) => b.body.length - a.body.length)[0] ?? { header: [], body: [] };
      const id = col(header, /^text id$/i, /^id$/i);
      const phone = col(header, /phone/i);
      const f2 = col(header, /follow.?up ?2/i, /^2nd/i, /second/i);
      const f3 = col(header, /follow.?up ?3/i, /^3rd/i, /third/i);
      const no = col(header, /said no/i, /^no$/i);
      if ((id < 0 && phone < 0) || (f2 < 0 && f3 < 0 && no < 0)) {
        throw new Error('Keep the Text ID (or Phone) column, and a Follow-up 2, Follow-up 3 or Said no column.');
      }
      const rows: FollowupRow[] = body.map((r) => ({
        id: id >= 0 ? text(r[id]) : undefined,
        phone: phone >= 0 ? text(r[phone]) : undefined,
        followup_2: f2 >= 0 ? text(r[f2]) : undefined,
        followup_3: f3 >= 0 ? text(r[f3]) : undefined,
        said_no: no >= 0 && /^(y|yes|x|true|1|said no)$/i.test(text(r[no])),
      })).filter((r) => r.followup_2 || r.followup_3 || r.said_no);
      if (!rows.length) throw new Error('No follow-ups or "said no" marks in that sheet.');
      const res = await loadFollowups(rows);
      await qc.invalidateQueries({ queryKey: ['text-kit'] });
      toast({
        title: `Saved follow-ups for ${res.written} ${res.written === 1 ? 'person' : 'people'}`,
        body: [res.said_no && `${res.said_no} marked as said no.`, res.not_found.length && `${res.not_found.length} rows didn't match anyone.`].filter(Boolean).join(' ') || undefined,
        tone: 'success',
      });
    } catch (e) {
      toast({ title: 'Not uploaded', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="mb-4">
      <div className="mb-1 flex items-center gap-2 text-[14px] font-bold"><Repeat className="size-4 text-iris" /> Follow-ups</div>
      <p className="text-2 mb-3 text-[13px]">
        {written} of {open.length} people still waiting on an answer have their 2nd and 3rd texts written. {due} {due === 1 ? 'is' : 'are'} due now.
        Download the sheet, have the bot fill in Follow-up 2 and 3 (and Said no for anyone who did), then upload it.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button icon={<Download className="size-4" />} disabled={!missing} onClick={() => download(true)}>Sheet of {missing} without follow-ups</Button>
        <Button variant="ghost" icon={<Download className="size-4" />} onClick={() => download(false)}>Everyone ({open.length})</Button>
        <Button variant="primary" loading={busy} icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>Upload filled sheet</Button>
        <input ref={input} type="file" accept=".csv,.xlsx,.xlsm,text/csv" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
      </div>
    </Panel>
  );
}

function TextCard({ r, now, sender, owner, onReplying, startOpen }: {
  startOpen?: boolean; r: KitText; now: Date; sender: string; owner: string | null; onReplying: (open: boolean) => void;
}) {
  const toast = useToast();
  const mark = useMarkText();
  const [busy, setBusy] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [more, setMore] = useState(false);
  const [replying, setReplyingState] = useState(!!startOpen && r.status !== 'opted_out' && r.status !== 'to_text');
  const setReplying = (open: boolean) => { setReplyingState(open); onReplying(open); };
  const t = localTime(r.time_zone, now);
  const status = r.status as KitStatus;
  const answered = REPLIED.includes(status);
  const ask = tidyAsk(r.asked_for);
  const first = signedMessage(r.message, sender);
  // Someone who hasn't answered gets a 2nd text, then a 3rd, a few days apart.
  const next = nextTouch(r, now);
  const followUpDue = !!next?.due;
  const message = followUpDue ? signedMessage(next!.message, sender) : first;
  const sent = touchesSent(r);
  const undoLast = sent > 1 && status === 'texted' ? ORDINAL[sent as 2 | 3] : null;

  const zoomLink = useZoomLink();
  const copy = (text: string, title: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toast({ title, tone: 'success', duration: 1800 }),
      () => toast({ title: "Couldn't copy", body: 'Select the text and copy it yourself.', tone: 'info' }),
    );
  };
  const set = async (s: KitStatus | 'reset' | 'touch2' | 'touch3', done: string) => {
    setBusy(s);
    try {
      await mark(r.id, s);
      setOpened(false);
      toast({ title: done, tone: 'success', duration: 1600 });
    } catch (e) {
      toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel className={clsx('min-w-0 !p-4 sm:!p-5', (status === 'opted_out' || status === 'blocked') && 'opacity-70')}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-3 tabular text-[12px]">#{r.position}</span>
            <h3 className="truncate text-[16px] font-bold">{r.name}</h3>
            <Pill tone={r.version === 'A' ? 'info' : 'iris'}>{r.version}</Pill>
            {status !== 'to_text' && <Pill tone={KIT_STATUS[status].tone}>{KIT_STATUS[status].label}{sent > 1 ? ` ${sent}×` : ''}</Pill>}
            {next && (next.due
              ? <Pill tone="warn" solid>{ORDINAL[next.touch]} text due</Pill>
              : <Pill tone="neutral">{ORDINAL[next.touch]} text {dayShort(next.dueAt)}</Pill>)}
            {owner && <Pill tone="neutral">{owner.split(/\s+/)[0]}</Pill>}
          </div>
          <div className="text-2 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px]">
            <button className="tabular font-semibold underline-offset-2 hover:underline" title="Copy number"
              onClick={() => copy(prettyPhone(r.phone), 'Number copied')}>{prettyPhone(r.phone)}</button>
            {r.posted_on && <span>· {r.kit} post {dayShort(r.posted_on)}</span>}
          </div>
        </div>
        <div className={clsx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold', t.ok ? 'bg-[rgba(48,196,108,0.14)] text-ok' : 'fill text-2')}
          title={r.tz_note ?? undefined}>
          <Clock className="size-3.5" />
          {t.label} {r.tz_label?.split(' (')[0] ?? ''}{r.tz_note ? '*' : ''}
        </div>
      </div>

      {ask && (
        <button onClick={() => setMore((m) => !m)} className={clsx('text-2 mt-2 block w-full text-left text-[12.5px]', !more && 'truncate')}>
          <span className="text-3 font-semibold">Asked for: </span>{ask}
        </button>
      )}
      {r.past_notes && (
        <p className="text-2 mt-1.5 flex items-start gap-1.5 text-[12.5px]"><History className="mt-0.5 size-3.5 shrink-0" />{r.past_notes}</p>
      )}
      {more && r.tz_note && <p className="text-3 mt-1 text-[12px]">* {r.tz_note}</p>}

      {followUpDue && (
        <button onClick={() => setMore((m) => !m)} className="text-3 mt-3 block text-left text-[12px] font-semibold">
          {r.texted_at && `1st text ${dayShort(r.texted_at)}`}{r.touch2_at && ` · 2nd ${dayShort(r.touch2_at)}`} · {more ? 'Hide' : 'Show'} what was sent
        </button>
      )}
      {followUpDue && more && (
        <div className="text-2 mt-2 grid gap-2 text-[13px]">
          <div className="whitespace-pre-wrap rounded-2xl border border-[var(--hairline)] p-3">{first}</div>
          {r.touch2_at && r.followup_2 && <div className="whitespace-pre-wrap rounded-2xl border border-[var(--hairline)] p-3">{signedMessage(r.followup_2, sender)}</div>}
        </div>
      )}
      <div className="fill mt-3 whitespace-pre-wrap rounded-2xl p-3.5 text-[14px] leading-relaxed">{message}</div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {status === 'to_text' && (t.ok ? (
          <a href={zoomSmsHref(r.phone)}
            onClick={() => { copy(message, 'Message copied. Paste it in Zoom.'); setOpened(true); zoomLink('text', prettyPhone(r.phone)); }}
            className="inline-flex h-10 items-center gap-2 rounded-[14px] bg-[#0B5CFF] px-4 text-sm font-semibold text-white shadow-[0_8px_24px_-10px_rgba(11,92,255,0.8)] transition hover:brightness-110">
            <Send className="size-4" /> Send text
          </a>
        ) : (
          <Button disabled icon={<Clock className="size-4" />}>Opens at {hourLabel(TEXT_FROM)} their time</Button>
        ))}
        {status === 'to_text' && (
          <Button size="md" icon={<Copy className="size-4" />} onClick={() => copy(message, 'Message copied')}>Copy message</Button>
        )}
        {status === 'to_text' && (
          <Button size="md" icon={<Phone className="size-4" />} title="If Zoom doesn't open: copy the number, start a text in Zoom, paste"
            onClick={() => copy(prettyPhone(r.phone), `Number copied: ${prettyPhone(r.phone)}`)}>Copy number</Button>
        )}
        {status === 'to_text' && (
          <Button variant={opened ? 'success' : 'ghost'} loading={busy === 'texted'} icon={<Check className="size-4" />}
            onClick={() => set('texted', 'Marked texted')}>{opened ? 'Sent it? Tick Texted' : 'Texted'}</Button>
        )}
        {followUpDue && (t.ok ? (
          <a href={zoomSmsHref(r.phone)}
            onClick={() => { copy(message, 'Message copied. Paste it in Zoom.'); setOpened(true); zoomLink('text', prettyPhone(r.phone)); }}
            className="inline-flex h-10 items-center gap-2 rounded-[14px] bg-[#0B5CFF] px-4 text-sm font-semibold text-white shadow-[0_8px_24px_-10px_rgba(11,92,255,0.8)] transition hover:brightness-110">
            <Send className="size-4" /> Send {ORDINAL[next!.touch]} text
          </a>
        ) : (
          <Button disabled icon={<Clock className="size-4" />}>Opens at {hourLabel(TEXT_FROM)} their time</Button>
        ))}
        {followUpDue && (
          <Button size="md" icon={<Copy className="size-4" />} onClick={() => copy(message, 'Message copied')}>Copy message</Button>
        )}
        {followUpDue && (
          <Button size="md" icon={<Phone className="size-4" />} title="If Zoom doesn't open: copy the number, start a text in Zoom, paste"
            onClick={() => copy(prettyPhone(r.phone), `Number copied: ${prettyPhone(r.phone)}`)}>Copy number</Button>
        )}
        {followUpDue && (
          <Button variant={opened ? 'success' : 'ghost'} loading={busy === `touch${next!.touch}`} icon={<Check className="size-4" />}
            onClick={() => set(`touch${next!.touch}`, `${ORDINAL[next!.touch]} text marked sent`)}>
            {opened ? `Sent it? Tick ${ORDINAL[next!.touch]} text` : `${ORDINAL[next!.touch]} text sent`}
          </Button>
        )}
        {(status === 'texted' || answered) && !replying && (
          <Button variant={answered ? 'iris' : 'ghost'} icon={<Reply className="size-4" />} onClick={() => setReplying(true)}>
            {answered ? 'Reply' : 'They replied'}
          </Button>
        )}
        {(status === 'texted' || status === 'replied') && (
          <Button variant="ghost" loading={busy === 'interested'} icon={<ThumbsUp className="size-4" />} onClick={() => set('interested', 'Marked interested')}>Interested</Button>
        )}
        {(status === 'replied' || status === 'interested') && (
          <Button variant="ghost" loading={busy === 'meeting_booked'} icon={<CalendarCheck className="size-4" />} onClick={() => set('meeting_booked', 'Meeting booked')}>Meeting booked</Button>
        )}
        {status !== 'opted_out' && status !== 'to_text' && status !== 'meeting_booked' && (
          <Button variant="ghost" loading={busy === 'opted_out'} icon={<Ban className="size-4" />} onClick={() => set('opted_out', 'Opted out. Never text them again.')}>Opted out</Button>
        )}
        {(status === 'to_text' || status === 'texted' || status === 'opted_out') && (
          <Button variant="ghost" loading={busy === 'blocked'} icon={<PhoneOff className="size-4" />} title="Zoom wouldn't send: the number is blocked or can't get texts"
            onClick={() => set('blocked', "Marked can't text. It won't count as an opt-out.")}>Can't text</Button>
        )}
        {status !== 'to_text' && (
          <Button variant="ghost" loading={busy === 'reset'} icon={<RotateCcw className="size-4" />} onClick={() => set('reset', undoLast ? `${undoLast} text undone` : 'Back on To text')}>
            {undoLast ? `Undo ${undoLast} text` : 'Undo'}
          </Button>
        )}
      </div>
      {replying && <ReplyAssistant r={r} sender={sender} onClose={() => setReplying(false)} />}
    </Panel>
  );
}

interface SheetStats {
  running:boolean; reason:string; activity:{rep:string;ending:string;body:string;stage:string;created:string}[];
  total:number; nuuke:number; sent:number; blocked:number; zone:number; review:number;
  reps:{rep:string;qty:number}[] | null;
  preview:{rep:string;brand:string;topic:string;body:string}[] | null;
  inbox:{rep:string;brand:string;ending:string;body:string;at:string}[];
}

function SheetInbox({viewer,admin}:{viewer:string;admin:boolean}) {
  const [pausing,setPausing]=useState(false);
  const [notice,setNotice]=useState('');
  async function pausePilot(){
    setPausing(true);
    try {
      await readSheet<boolean>('pause_sheet_pilot');
      setNotice('No further dispatches. An in-flight text may still finish.');
      await refetch();
    } catch {setNotice('Pause unconfirmed. Refresh and check status.');}
    finally {setPausing(false);}
  }
  const {data:s,isError,refetch}=useSheetQuery({
    queryKey:['sheet-sms-overview',viewer],
    queryFn:()=>readSheet<SheetStats>('sheet_sms_overview'),
    refetchInterval:60000, retry:1, enabled:!!viewer
  });
  return <Panel className="mb-4">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="text-lg font-bold">US outreach</h2>
      <span className="rounded-full bg-amber-400/15 px-3 py-1 text-xs font-semibold">{s?.running ? 'Pilot active' : (s?.reason || 'Checking status')}</span>
      {admin && s?.running && <button type="button" disabled={pausing} onClick={()=>void pausePilot()} className="rounded-lg border px-3 py-1 text-sm font-semibold">{pausing?'Pausing…':'Pause pilot'}</button>}
      {notice && <span role="status" className="text-sm">{notice}</span>}
      <button type="button" className="ml-auto text-sm underline" onClick={()=>void refetch()}>Refresh</button>
    </div>
    {isError ? <p role="alert">Could not refresh the campaign. Try again.</p> : !s ? <p>Loading campaign…</p> : <>
      <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Object.entries({'Sheet contacts':s.total,'NUUKE':s.nuuke,'Story & House':s.total-s.nuuke,'Texts sent':s.sent}).map(([label,value])=>
          <div key={label} className="rounded-xl border p-3"><div className="text-2 text-xs">{label}</div><strong className="text-xl">{value.toLocaleString('en-US')}</strong></div>)}
      </div>
      <p className="text-2 text-sm">Review flags may overlap. {s.blocked} suppressed · {s.zone} missing a time zone · {s.review} flagged sources</p>
      <details className="my-3"><summary className="cursor-pointer font-semibold">Assignments and unsent previews</summary>
        <div className="my-3 flex flex-wrap gap-2">{s.reps?.map(r=><span key={r.rep} className="rounded-lg border px-2 py-1 text-xs">{r.rep} · {r.qty}</span>)}</div>
        <div className="grid gap-2 sm:grid-cols-2">{s.preview?.map(m=><div key={m.brand+m.topic} className="rounded-xl border p-3 text-sm">
          <strong>{m.brand} · {m.topic}</strong><p className="mt-1">{m.body}</p></div>)}</div>
      </details>
      {s.activity?.length > 0 && <div className="mb-4">
        <h3 className="font-semibold">Outbound activity</h3>
        <p className="text-2 text-xs">Accepted means Zoom received the send request. Handset delivery is unconfirmed.</p>
        {s.activity.map(m=><div key={m.created+m.ending} className="my-2 rounded-xl border p-3 text-sm">
          <strong>{m.rep} · ending {m.ending} · {m.stage}</strong> · {new Date(m.created).toLocaleString()}
          <p className="mt-1">{m.body}</p></div>)}
      </div>}
      <h3 className="font-semibold">Inbox · latest incoming texts from sheet contacts</h3>
      {s.inbox.length===0 && <p className="text-2 text-sm">No incoming texts for these assignments since import.</p>}
      {s.inbox.map(m=><div key={m.at+m.ending} className="my-2 rounded-xl border p-3 text-sm">
        <strong>{m.rep} · {m.brand} · ending {m.ending}</strong> · {new Date(m.at).toLocaleString()}
        <p className="whitespace-pre-wrap break-words">{m.body}</p></div>)}
      <p className="text-2 mt-3 text-xs">The controls below apply only to the original text kits.</p>
    </>}
  </Panel>;
}
