import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { animate, AnimatePresence, motion, useMotionValue } from 'framer-motion';
import clsx from 'clsx';
import { Archive, ArchiveRestore, AtSign, Bell, BellOff, Check, Lock, MailOpen, MessageCirclePlus, Pin, PinOff, Search, X } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import { usePeopleMap } from '@/projects/bits';
import type { Profile } from '@/lib/types';
import { Button, Sheet, Skeleton } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { CountPill, GroupAvatar, haptic, listTime, PersonAvatar, ProjectAvatar, RoleBadge, Ticks, type Tick } from './bits';
import {
  chatPath, isMuted, markChatRead, refKey, roleBadge, setChatState, startDm, topicOf, useChatSummary, useDrafts, useOnline, useTypingIn,
  type ChatRef, type SummaryRow,
} from './data';
import { MuteSheet } from './Sheets';
import { useLook } from '@/m/look';
import './chat.css';

type Filter = 'all' | 'unread' | 'clients' | 'team' | 'direct';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'clients', label: 'Clients' }, { value: 'team', label: 'Team' }, { value: 'direct', label: 'Direct' },
];
const ACTIONS_W = 148;
const FULL_SWIPE = 230;

/** One row of the list: a project (both its chats), a project's team chat, or a DM. */
interface Row {
  key: string;
  open: ChatRef;
  /** What pin / mute / archive apply to (a project row = both of its chats). */
  target: ChatRef;
  title: string;
  avatar: ReactNode;
  subtitle?: string;
  last?: SummaryRow;
  lastTeam: boolean;
  unread: number;
  mentions: number;
  counts?: { client: number; team: number };
  pinnedAt: string | null;
  muted: boolean;
  archived: boolean;
  marked: boolean;
  topics: string[];
  drafts: string[];
  people: string[];
  online?: boolean;
}

const newest = (rows: (SummaryRow | undefined)[]) => rows.filter(Boolean).sort((a, b) => (b!.last_id ?? 0) - (a!.last_id ?? 0))[0];

/** The Chats list: filters, pinned rows, swipes, live previews with typing, drafts and ticks. */
export function ChatList({ activeKey, compact }: { activeKey?: string; compact?: boolean }) {
  const { profile, isStaff } = useAuth();
  const { midnight } = useLook();
  const me = profile?.id ?? '';
  const isClient = profile?.role === 'client';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const summary = useChatSummary();
  const people = usePeopleMap();
  const online = useOnline();
  const drafts = useDrafts();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [archivedView, setArchivedView] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [actionsFor, setActionsFor] = useState<Row | null>(null);
  const [muteFor, setMuteFor] = useState<Row | null>(null);
  const [newChat, setNewChat] = useState(false);

  const rows = useMemo(() => {
    const data = summary.data ?? [];
    const out: Row[] = [];
    const projects = new Map<number, { client?: SummaryRow; team?: SummaryRow }>();
    data.filter((r) => r.kind === 'p').forEach((r) => {
      const cur = projects.get(r.id) ?? {};
      cur[r.channel as 'client' | 'team'] = r;
      projects.set(r.id, cur);
    });
    for (const [id, { client, team }] of projects) {
      const base = client ?? team!;
      const both = [client, team].filter(Boolean) as SummaryRow[];
      const avatar = <ProjectAvatar name={base.title ?? '?'} color={base.color} size={compact ? 44 : 50} />;
      if (filter === 'team' && !isClient) {
        if (!team) continue;
        out.push({
          key: `p:${id}:team`, open: { kind: 'p', id, channel: 'team' }, target: { kind: 'p', id, channel: 'team' },
          title: base.title ?? 'Project', avatar, subtitle: 'Team', last: team.last_id ? team : undefined, lastTeam: true,
          unread: team.unread, mentions: team.mentions, pinnedAt: team.pinned_at, muted: isMuted(team), archived: !!team.archived_at,
          marked: team.unread_mark, topics: [topicOf({ kind: 'p', id, channel: 'team' })], drafts: [`p:${id}:team`], people: [],
        });
        continue;
      }
      const last = newest(both);
      const channel = (client?.unread ?? 0) > 0 || (client?.unread_mark ?? false) ? 'client' : (team?.unread ?? 0) > 0 || team?.unread_mark ? 'team' : 'client';
      out.push({
        key: `p:${id}`, open: { kind: 'p', id, channel: client ? channel : 'team' }, target: { kind: 'p', id, channel: null },
        title: base.title ?? 'Project', avatar, subtitle: base.client_name ?? undefined,
        last: last?.last_id ? last : undefined, lastTeam: last?.channel === 'team',
        unread: both.reduce((n, r) => n + r.unread, 0), mentions: both.reduce((n, r) => n + r.mentions, 0),
        counts: !isClient ? { client: client?.unread ?? 0, team: team?.unread ?? 0 } : undefined,
        pinnedAt: both.map((r) => r.pinned_at).find(Boolean) ?? null,
        muted: both.every(isMuted), archived: both.every((r) => !!r.archived_at), marked: both.some((r) => r.unread_mark),
        topics: both.map((r) => topicOf({ kind: 'p', id, channel: r.channel })), drafts: both.map((r) => `p:${id}:${r.channel}`), people: [],
      });
    }
    data.filter((r) => r.kind === 'dm').forEach((r) => {
      const others = (r.members ?? []).filter((u) => u !== me);
      const pair = others.length <= 1;
      const person = pair ? people.get(others[0]) : undefined;
      out.push({
        key: `dm:${r.id}`, open: { kind: 'dm', id: r.id, channel: null }, target: { kind: 'dm', id: r.id, channel: null },
        title: pair ? person?.full_name ?? 'Chat' : r.title || others.map((u) => people.get(u)?.full_name?.split(' ')[0]).filter(Boolean).join(', ') || 'Group',
        avatar: pair ? <PersonAvatar who={person} size={compact ? 44 : 50} online={!!person && online.has(person.id)} /> : <GroupAvatar size={compact ? 44 : 50} people={others.map((u) => people.get(u))} />,
        subtitle: pair && person ? roleBadge(person) : undefined,
        last: r.last_id ? r : undefined, lastTeam: false, unread: r.unread, mentions: r.mentions,
        pinnedAt: r.pinned_at, muted: isMuted(r), archived: !!r.archived_at, marked: r.unread_mark,
        topics: [topicOf({ kind: 'dm', id: r.id, channel: null })], drafts: [`dm:${r.id}`], people: others,
        online: !!person && online.has(person.id),
      });
    });
    return out;
  }, [summary.data, filter, isClient, me, people, online, compact]);

  const visible = useMemo(() => {
    const words = q.trim().toLowerCase();
    return rows
      .filter((r) => (words ? true : r.archived === archivedView))
      .filter((r) => {
        if (isClient || words) return true;
        if (filter === 'team') return r.key.endsWith(':team');
        if (filter === 'unread') return r.unread > 0 || r.marked;
        if (filter === 'clients') return r.open.kind === 'p';
        if (filter === 'direct') return r.open.kind === 'dm';
        return true;
      })
      .filter((r) => !words || [r.title, r.subtitle, r.last?.last_preview, ...r.people.map((u) => people.get(u)?.full_name)]
        .some((s) => s?.toLowerCase().includes(words)))
      .sort((a, b) => (a.pinnedAt ? 0 : 1) - (b.pinnedAt ? 0 : 1)
        || (a.pinnedAt && b.pinnedAt ? Date.parse(a.pinnedAt) - Date.parse(b.pinnedAt) : 0)
        || (b.last?.last_at ? Date.parse(b.last.last_at) : 0) - (a.last?.last_at ? Date.parse(a.last.last_at) : 0)
        || a.title.localeCompare(b.title));
  }, [rows, q, archivedView, filter, isClient, people]);
  const archivedCount = rows.filter((r) => r.archived).length;
  const typingIn = useTypingIn(visible.slice(0, 16).flatMap((r) => r.topics));
  // Chats with something new, counted the same whichever filter is showing (a project counts once).
  const counts = useMemo(() => {
    const waiting = (summary.data ?? []).filter((r) => !r.archived_at && (r.unread > 0 || r.unread_mark));
    return {
      unread: new Set(waiting.map((r) => `${r.kind}:${r.id}`)).size,
      direct: waiting.filter((r) => r.kind === 'dm').length,
    };
  }, [summary.data]);

  const act = async (r: Row, patch: Parameters<typeof setChatState>[1], done?: string) => {
    setOpenRow(null);
    setActionsFor(null);
    try {
      await setChatState(r.target, patch, qc);
      if (done) toast({ title: done, tone: 'success', duration: 1800 });
    } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  const readOrUnread = async (r: Row) => {
    if (!(r.unread > 0 || r.marked)) return act(r, { unread: true });
    setOpenRow(null);
    setActionsFor(null);
    try { await markChatRead(r.target, qc); } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };

  const go = (r: Row) => {
    if (openRow) { setOpenRow(null); return; }
    navigate(chatPath(r.open));
  };

  return (
    // In the phone look the page already sits in the shell's 16 px gutter under its top bar, so no second gutter here.
    <div className={clsx('chat-root flex min-h-full flex-col', compact ? 'px-3 pt-3' : 'px-4 pt-[max(env(safe-area-inset-top),16px)] [.midnight_&]:px-0 [.midnight_&]:pt-0')}>
      <div className="flex items-end justify-between gap-3 px-1">
        <h1 className={clsx('chat-title font-extrabold leading-none tracking-tight', compact ? 'text-[30px]' : 'mt-3 text-[44px] [.midnight_&]:mt-1')}>{archivedView ? 'Archived' : 'Chats'}</h1>
        <div className="flex items-center gap-2">
          {archivedView && <button type="button" onClick={() => setArchivedView(false)} className="h-11 rounded-full bg-[var(--c-control)] px-4 text-[14px] font-bold">Done</button>}
          {isStaff && !archivedView && (
            <motion.button type="button" whileTap={{ scale: 0.9 }} aria-label="New message" onClick={() => setNewChat(true)}
              className="grid size-11 place-items-center rounded-full bg-[var(--btn)] text-[color:var(--btn-text)]"><MessageCirclePlus className="size-5" /></motion.button>
          )}
        </div>
      </div>

      <label className="mt-4 flex h-12 items-center gap-2.5 rounded-full border border-[var(--hairline)] bg-[var(--c-control)] px-4">
        <Search className="size-[18px] shrink-0 text-[color:var(--c-muted)]" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={isClient ? 'Search messages' : 'Search chats, clients, people'}
          className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-[color:var(--c-muted)] sm:text-[15px]" />
        {q && <button type="button" aria-label="Clear search" onClick={() => setQ('')}><X className="size-4" /></button>}
      </label>

      {!isClient && !archivedView && (
        <div role="tablist" aria-label="Filter chats" className="no-scrollbar sticky top-0 z-10 -mx-4 mt-3 flex gap-2 overflow-x-auto bg-[var(--c-canvas)] px-4 py-1.5">
          {FILTERS.map((f) => {
            const on = filter === f.value;
            const n = f.value === 'unread' ? counts.unread : f.value === 'direct' ? counts.direct : 0;
            return (
              <button key={f.value} type="button" role="tab" aria-selected={on} onClick={() => { if (!on) { haptic('selection'); setFilter(f.value); } }}
                className={clsx('relative h-10 shrink-0 rounded-full px-4 text-[14px] font-bold transition-colors', on ? 'text-white' : 'border border-[var(--hairline)] text-[color:var(--text)]')}>
                {on && <motion.span layoutId={compact ? 'chat-filter-side' : 'chat-filter'} transition={{ type: 'spring', stiffness: 500, damping: 34 }} className="absolute inset-0 rounded-full bg-iris" />}
                <span className="relative flex items-center gap-1.5">{f.label}{n > 0 && <span className={clsx('text-[12px]', on ? 'text-white/80' : 'text-iris')}>{n}</span>}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-col gap-2 pb-6">
        {!archivedView && archivedCount > 0 && !q && (
          <button type="button" onClick={() => setArchivedView(true)} className="flex h-12 items-center gap-3 rounded-[20px] px-4 text-left text-[15px] font-bold text-[color:var(--c-muted)] hover:bg-[var(--c-control)]">
            <Archive className="size-5" /><span className="flex-1">Archived</span><span className="text-[13px]">{archivedCount}</span>
          </button>
        )}
        {summary.isLoading && Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-[78px] !rounded-[24px]" />)}
        {summary.isError && <p className="px-2 py-6 text-center text-[14px] text-bad">{(summary.error as Error).message}</p>}
        {summary.isSuccess && !visible.length && (
          <div className="px-4 py-14 text-center">
            <div className="chat-title text-[22px] font-extrabold">{q ? 'Nothing found' : archivedView ? 'No archived chats' : filter === 'unread' ? 'All caught up' : 'No chats yet'}</div>
            <p className="mt-1 text-[14px] text-[color:var(--c-muted)]">{q ? 'Try a name or a word from the message.' : filter === 'direct' ? 'Start one with the button up top.' : isClient ? 'Your team chat shows here.' : ''}</p>
          </div>
        )}
        <AnimatePresence initial={false}>
          {visible.map((r, i) => {
            const typers = r.topics.flatMap((t) => typingIn(t)).filter((u) => u !== me);
            const draft = r.drafts.map((k) => drafts[`${me}:${k}`]).find(Boolean);
            return (
              <SwipeRow key={r.key} index={i} open={openRow === r.key} onOpen={(o) => setOpenRow(o ? r.key : null)}
                onTap={() => go(r)} onHold={() => { haptic('medium'); setActionsFor(r); }}
                onFullLeft={() => void act(r, { archived: !r.archived }, r.archived ? 'Moved out of Archived' : 'Archived')}
                left={[
                  { key: 'read', label: r.unread > 0 || r.marked ? 'Read' : 'Unread', icon: <MailOpen className="size-5" />, className: 'bg-iris', onClick: () => void readOrUnread(r) },
                  { key: 'pin', label: r.pinnedAt ? 'Unpin' : 'Pin', icon: r.pinnedAt ? <PinOff className="size-5" /> : <Pin className="size-5" />, className: 'bg-[#ff9f0a]', onClick: () => void act(r, { pinned: !r.pinnedAt }) },
                ]}
                right={[
                  { key: 'mute', label: r.muted ? 'Unmute' : 'Mute', icon: r.muted ? <Bell className="size-5" /> : <BellOff className="size-5" />, className: 'bg-[#6e6e76]', onClick: () => (r.muted ? void act(r, { muted_until: null, notify: 'all' }) : (setOpenRow(null), setMuteFor(r))) },
                  { key: 'archive', label: r.archived ? 'Unarchive' : 'Archive', icon: r.archived ? <ArchiveRestore className="size-5" /> : <Archive className="size-5" />, className: 'bg-bad', onClick: () => void act(r, { archived: !r.archived }) },
                ]}>
                <RowCard r={r} me={me} people={people} typers={typers} draft={draft} active={activeKey !== undefined && rowMatches(r, activeKey)} compact={compact} stacked={midnight} />
              </SwipeRow>
            );
          })}
        </AnimatePresence>
      </div>

      <Sheet open={!!actionsFor} onClose={() => setActionsFor(null)} title={actionsFor?.title} width={420}>
        {actionsFor && (
          <div className="grid gap-2">
            <SheetButton icon={actionsFor.pinnedAt ? <PinOff className="size-5" /> : <Pin className="size-5" />} label={actionsFor.pinnedAt ? 'Unpin' : 'Pin to the top'} onClick={() => void act(actionsFor, { pinned: !actionsFor.pinnedAt })} />
            <SheetButton icon={<MailOpen className="size-5" />} label={actionsFor.unread > 0 || actionsFor.marked ? 'Mark as read' : 'Mark as unread'} onClick={() => void readOrUnread(actionsFor)} />
            <SheetButton icon={actionsFor.muted ? <Bell className="size-5" /> : <BellOff className="size-5" />} label={actionsFor.muted ? 'Unmute' : 'Mute…'}
              onClick={() => (actionsFor.muted ? void act(actionsFor, { muted_until: null, notify: 'all' }) : (setMuteFor(actionsFor), setActionsFor(null)))} />
            <SheetButton icon={actionsFor.archived ? <ArchiveRestore className="size-5" /> : <Archive className="size-5" />} label={actionsFor.archived ? 'Unarchive' : 'Archive'} onClick={() => void act(actionsFor, { archived: !actionsFor.archived })} />
          </div>
        )}
      </Sheet>
      <MuteSheet target={muteFor ? { ref: muteFor.target, muted: muteFor.muted } : null} onClose={() => setMuteFor(null)} />
      {isStaff && <NewChatSheet open={newChat} onClose={() => setNewChat(false)} />}
    </div>
  );
}

const cap = (n: number) => (n > 99 ? '99+' : n);
const rowMatches = (r: Row, key: string) => key === refKey(r.open) || key.startsWith(`${r.key}:`) || key === r.key;

function SheetButton({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="fill flex h-14 items-center gap-3 rounded-2xl px-4 text-left text-[16px] font-bold hover:bg-[var(--fill-2)]">
      <span className="text-iris">{icon}</span>{label}
    </button>
  );
}

function RowCard({ r, me, people, typers, draft, active, compact, stacked }: { r: Row; me: string; people: Map<string, Profile>; typers: string[]; draft?: string; active: boolean; compact?: boolean; stacked?: boolean }) {
  const unread = r.unread > 0 || r.marked;
  const last = r.last;
  const mine = last?.last_author === me;
  const tick: Tick | undefined = mine && last?.last_id ? ((last.others_read_id ?? 0) >= last.last_id ? 'read' : (last.others_delivered_id ?? 0) >= last.last_id ? 'delivered' : 'sent') : undefined;
  const author = last?.last_author && !mine && (r.open.kind === 'p' || r.people.length > 1) ? people.get(last.last_author)?.full_name?.split(' ')[0] : null;
  const typer = typers.length ? people.get(typers[0])?.full_name?.split(' ')[0] : null;
  const card = clsx('flex items-center gap-3.5 rounded-[24px] p-3.5 transition-colors',
    active ? 'bg-iris/20 ring-1 ring-iris/60' : unread ? 'bg-[var(--c-unread-card)] text-[color:var(--c-unread-ink)]' : 'bg-[var(--c-raised)]', compact && 'p-3');
  const icons = (
    <>
      {r.pinnedAt && <Pin className="size-3.5 shrink-0 rotate-45 opacity-60" />}
      {r.muted && <BellOff className="size-3.5 shrink-0 opacity-60" />}
    </>
  );
  const preview = typer ? (
    <span className="truncate font-semibold text-iris">{r.open.kind === 'p' || r.people.length > 1 ? `${typer} is typing…` : 'typing…'}</span>
  ) : draft ? (
    <span className="truncate"><span className="font-semibold text-bad">Draft:</span> {draft}</span>
  ) : last ? (
    <>
      {tick && <Ticks state={tick} />}
      {r.lastTeam && !r.key.endsWith(':team') && <Lock className="size-3.5 shrink-0 text-iris" aria-label="Team chat" />}
      <span className="truncate">{mine ? 'You: ' : author ? `${author}: ` : ''}{last.last_deleted ? <i>This message was deleted</i> : last.last_preview}</span>
    </>
  ) : (
    <span className="truncate">{r.subtitle ?? 'No messages yet'}</span>
  );
  const when = <span className={clsx('text-[12px] font-semibold', unread && !r.muted ? 'text-iris' : 'opacity-60')}>{listTime(last?.last_at ?? null)}</span>;
  const counts = (
    <span className="flex items-center gap-1">
      {r.mentions > 0 && <CountPill tone="iris"><AtSign className="size-3" strokeWidth={3} /></CountPill>}
      {r.counts ? (
        <>
          {/* Stacked (phone) rows say it shorter, so the preview keeps its room: white = the client, lock = the team. */}
          {r.counts.client > 0 && <span title={stacked ? `${r.counts.client} new from the client` : undefined} className="grid h-[22px] place-items-center rounded-full bg-white px-2 text-[11px] font-extrabold text-[#0b0b10] shadow-[inset_0_0_0_1px_rgba(0,0,0,.08)]">{stacked ? cap(r.counts.client) : `Client ${r.counts.client}`}</span>}
          {r.counts.team > 0 && <span title={stacked ? `${r.counts.team} new in the team chat` : undefined} className={clsx('h-[22px] rounded-full px-2 text-[11px] font-extrabold', stacked ? 'flex items-center gap-0.5' : 'grid place-items-center', r.muted ? 'bg-[var(--c-control)] text-[color:var(--c-muted)]' : 'bg-iris text-white')}>{stacked ? <><Lock className="size-3" strokeWidth={2.6} aria-label="Team" />{cap(r.counts.team)}</> : `Team ${r.counts.team}`}</span>}
          {!r.counts.client && !r.counts.team && r.marked && <span className="size-3 rounded-full bg-iris" aria-label="Marked unread" />}
        </>
      ) : r.unread > 0 ? <CountPill tone={r.muted ? 'muted' : 'iris'} n={r.unread} />
        : r.marked && <span className="size-3 rounded-full bg-iris" aria-label="Marked unread" />}
    </span>
  );
  // Phone look: two lines, like Messages. The name shares its line only with the time, and the
  // preview shares its line with the counts, so neither is squeezed to nothing on a 390 px screen.
  if (stacked) {
    return (
      <div data-unread={unread || undefined} className={card}>
        {r.avatar}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            {r.key.endsWith(':team') && <Lock className="size-3.5 shrink-0 text-iris" />}
            <span className={clsx('min-w-0 truncate text-[16px]', unread ? 'font-extrabold' : 'font-bold')}>{r.title}</span>
            {icons}
            <span className="ml-auto shrink-0 pl-2">{when}</span>
          </span>
          <span className={clsx('mt-1 flex min-w-0 items-center gap-1 text-[14px]', unread ? 'opacity-80' : 'text-[color:var(--c-muted)]')}>
            <span className="flex min-w-0 flex-1 items-center gap-1">{preview}</span>
            <span className="shrink-0 pl-1">{counts}</span>
          </span>
        </span>
      </div>
    );
  }
  return (
    <div data-unread={unread || undefined} className={card}>
      {r.avatar}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          {r.key.endsWith(':team') && <Lock className="size-3.5 shrink-0 text-iris" />}
          <span className={clsx('truncate text-[16px]', unread ? 'font-extrabold' : 'font-bold')}>{r.title}</span>
          {icons}
        </span>
        <span className={clsx('mt-0.5 flex min-w-0 items-center gap-1 text-[14px]', unread ? 'opacity-80' : 'text-[color:var(--c-muted)]')}>{preview}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1.5">
        {when}
        {counts}
      </span>
    </div>
  );
}

interface SwipeAction { key: string; label: string; icon: ReactNode; className: string; onClick: () => void }

/** Swipe right: read/unread and pin. Swipe left: mute and archive (all the way to archive). */
function SwipeRow({ children, left, right, open, onOpen, onTap, onHold, onFullLeft, index }: {
  children: ReactNode; left: SwipeAction[]; right: SwipeAction[]; open: boolean; onOpen: (o: boolean) => void;
  onTap: () => void; onHold: () => void; onFullLeft: () => void; index: number;
}) {
  const x = useMotionValue(0);
  const [side, setSide] = useState<'left' | 'right' | null>(null);
  const crossed = useRef(false);
  const hold = useRef<{ t: number; x: number; y: number } | null>(null);
  const held = useRef(false);
  const snap = (to: number) => animate(x, to, { type: 'spring', stiffness: 520, damping: 40 });
  useEffect(() => { if (!open) void animate(x, 0, { type: 'spring', stiffness: 520, damping: 40 }); }, [open, x]);

  return (
    <motion.div layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}
      transition={{ delay: Math.min(index, 10) * 0.04, type: 'spring', stiffness: 400, damping: 36 }} className="relative overflow-hidden rounded-[24px]">
      <div className="absolute inset-0 flex justify-between">
        <div className={clsx('flex', side !== 'right' && 'invisible')}>
          {left.map((a) => <ActionButton key={a.key} a={a} />)}
        </div>
        <div className={clsx('flex', side !== 'left' && 'invisible')}>
          {right.map((a) => <ActionButton key={a.key} a={a} />)}
        </div>
      </div>
      <motion.div
        role="button" tabIndex={0} aria-label="Open chat"
        style={{ x, touchAction: 'pan-y', WebkitTouchCallout: 'none' }}
        drag="x" dragDirectionLock dragElastic={0.12} dragConstraints={{ left: -ACTIONS_W - 120, right: ACTIONS_W }} dragMomentum={false}
        onDragStart={() => { if (hold.current) { window.clearTimeout(hold.current.t); hold.current = null; } }}
        onDrag={(_, info) => {
          setSide(info.offset.x > 0 ? 'right' : 'left');
          const over = info.offset.x < -FULL_SWIPE || Math.abs(info.offset.x) > 70;
          if (over !== crossed.current) { crossed.current = over; if (over) haptic('light'); }
        }}
        onDragEnd={(_, info) => {
          crossed.current = false;
          if (info.offset.x < -FULL_SWIPE) { haptic('medium'); snap(0); onOpen(false); onFullLeft(); return; }
          if (info.offset.x > 60) { snap(ACTIONS_W); onOpen(true); return; }
          if (info.offset.x < -60) { snap(-ACTIONS_W); onOpen(true); return; }
          snap(0); onOpen(false);
        }}
        onPointerDown={(e) => {
          held.current = false;
          hold.current = { x: e.clientX, y: e.clientY, t: window.setTimeout(() => { held.current = true; hold.current = null; onHold(); }, 420) };
        }}
        onPointerMove={(e) => { const h = hold.current; if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 8) { window.clearTimeout(h.t); hold.current = null; } }}
        onPointerUp={() => { if (hold.current) { window.clearTimeout(hold.current.t); hold.current = null; } }}
        onClick={() => { if (!held.current && Math.abs(x.get()) < 4) onTap(); else if (open) onOpen(false); }}
        onKeyDown={(e) => { if (e.key === 'Enter') onTap(); }}
        onContextMenu={(e) => { e.preventDefault(); onHold(); }}
        className="relative cursor-pointer select-none"
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

function ActionButton({ a }: { a: SwipeAction }) {
  return (
    <button type="button" onClick={a.onClick} className={clsx('flex w-[74px] flex-col items-center justify-center gap-1 text-[12px] font-bold text-white', a.className)}>
      {a.icon}{a.label}
    </button>
  );
}

/** Pick one teammate for a DM, or several (and a name) for a group. Clients never appear here. */
function NewChatSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { profile } = useAuth();
  const people = usePeople();
  const online = useOnline();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const staff = useMemo(() => ((people.data ?? []) as Profile[])
    .filter((p) => p.is_active && p.id !== profile?.id && ['admin', 'sales', 'production'].includes(p.role))
    .filter((p) => !q.trim() || p.full_name.toLowerCase().includes(q.trim().toLowerCase())), [people.data, profile?.id, q]);
  const close = () => { setPicked([]); setTitle(''); setQ(''); onClose(); };
  const start = async (ids: string[]) => {
    setBusy(true);
    try {
      const id = await startDm(ids, ids.length > 1 ? title.trim() || undefined : undefined);
      await qc.invalidateQueries({ queryKey: ['chat', 'summary'] });
      close();
      navigate(`/chats/dm/${id}`);
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={close} title="New message" width={480}
      footer={picked.length > 1 ? <Button variant="iris" loading={busy} onClick={() => void start(picked)}>Start group of {picked.length + 1}</Button> : undefined}>
      <label className="fill mb-3 flex h-12 items-center gap-2.5 rounded-full px-4">
        <Search className="size-4 text-[color:var(--text-2)]" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the team" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
      </label>
      {picked.length > 1 && (
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Group name (optional)" maxLength={80} className="field mb-3" />
      )}
      <p className="text-3 mb-2 px-1 text-[12px]">Tap a name to message them. Tick more than one for a group.</p>
      <ul className="grid gap-1">
        {staff.map((p) => {
          const on = picked.includes(p.id);
          return (
            <li key={p.id} className="flex items-center gap-2">
              <button type="button" disabled={busy} onClick={() => (picked.length ? setPicked((s) => (on ? s.filter((x) => x !== p.id) : [...s, p.id])) : void start([p.id]))}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-[var(--fill)]">
                <PersonAvatar who={p} size={40} online={online.has(p.id)} />
                <span className="min-w-0 flex-1 truncate font-bold">{p.full_name}</span>
                <RoleBadge badge={roleBadge(p)} />
              </button>
              <button type="button" aria-label={on ? `Remove ${p.full_name}` : `Add ${p.full_name} to a group`} aria-pressed={on}
                onClick={() => setPicked((s) => (on ? s.filter((x) => x !== p.id) : [...s, p.id]))}
                className={clsx('grid size-9 shrink-0 place-items-center rounded-full border-2', on ? 'border-iris bg-iris text-white' : 'border-[var(--fill-2)]')}>
                {on && <Check className="size-4" strokeWidth={3} />}
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
