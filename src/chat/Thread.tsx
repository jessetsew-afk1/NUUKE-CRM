import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { format, isSameDay, isToday, isYesterday, parseISO } from 'date-fns';
import {
  ArrowDown, AtSign, ChevronDown, ChevronLeft, ChevronUp, Copy, CornerUpLeft, Eye, Info, Lock, MessagesSquare, Pencil, Pin, PinOff, Search, Trash2, X,
} from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useProjects } from '@/data/projects';
import { usePeopleMap } from '@/projects/bits';
import { celebrate } from '@/lib/celebrate';
import { copyText } from '@/lib/clipboard';
import { Spinner } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import {
  Capsule, clockIn, dayLabel, GroupAvatar, haptic, PersonAvatar, ProjectAvatar, TypingDots, typingLine, type Tick,
} from './bits';
import { Bubble, previewOf } from './Bubble';
import { Composer } from './Composer';
import {
  handOffQuote, refKey, searchThread, takeQuote, useChatActions, useChatLive, useChatMembers, useChatSummary, useMessagesById,
  useOnline, usePins, useReceipts, useThread, type Attachment, type Channel, type ChatKind, type ChatMessage, type ChatRef,
} from './data';
import { HeartBurst, Lightbox, MessageMenu, type MenuAction } from './Overlays';
import { ChatInfoSheet, DeleteSheet, InfoSheet, PinSheet, WhoSheet } from './Sheets';
import { CLIENT_CHIPS, clientRoleOf, ReviewCard, TeamStack, teamTones, useAwaiting } from './ClientBits';
import { BackButton } from '@/m/sheet';
import { Initial } from '@/m/ui';
import './chat.css';

const GROUP_GAP = 2 * 60_000;
const EDIT_FOR = 15 * 60_000;
const DELETE_FOR = 48 * 3600_000;
const WIN = /\b(approved|signed)\b|🎉/i;
const CLIENT_QUICK = ['Looks great!', 'When does it post?', 'Can we talk?'];
/** In the client's chat, a time chip also marks a pause of an hour or more. */
const CHIP_GAP = 60 * 60_000;

export interface ChatThreadProps {
  kind: ChatKind;
  id: number;
  channel: Channel | null;
  /** Inside the classic project page: no back button, fills its panel. */
  embedded?: boolean;
  jumpTo?: number | null;
  onBack?: () => void;
  /** Switch between a project's client and team chats (optionally opening at a message). */
  onChannel?: (c: Channel, jump?: number) => void;
  /**
   * "client": the client's own project chat in the phone look (board C6). A back button (onBack) instead of search,
   * the team's faces, role tags, time chips, review cards, quick replies and the round composer. Clients only.
   */
  variant?: 'client';
}

/** One chat: header, pins, the thread and the composer. Used by the Chats tab and the classic project page. */
export function ChatThread({ kind, id, channel, embedded, jumpTo, onBack, onChannel, variant }: ChatThreadProps) {
  const { profile, isStaff } = useAuth();
  const me = profile?.id ?? '';
  const isClient = profile?.role === 'client';
  const cv = variant === 'client' && isClient && kind === 'p';
  const isAdmin = profile?.role === 'admin';
  const toast = useToast();
  const chatRef = useMemo<ChatRef>(() => ({ kind, id, channel: kind === 'p' ? (isClient ? 'client' : channel ?? 'client') : null }), [kind, id, channel, isClient]);
  const key = refKey(chatRef);
  const team = chatRef.channel === 'team';

  const people = usePeopleMap();
  const summary = useChatSummary();
  const row = summary.data?.find((r) => r.kind === kind && r.id === id && (kind === 'dm' || r.channel === chatRef.channel));
  const other = summary.data?.find((r) => r.kind === 'p' && r.id === id && r.channel !== chatRef.channel);
  const project = useProjects(kind === 'p').data?.find((p) => p.id === id);
  const members = useChatMembers(chatRef, row?.members);
  const online = useOnline();
  const receipts = useReceipts(chatRef);
  const pins = usePins(chatRef);
  const actions = useChatActions(chatRef);
  const live = useChatLive(chatRef, () => void receipts.refetch());
  const awaiting = useAwaiting(id, cv);

  /* ------------------------------------------------------------ scrolling */
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [bottom, setBottom] = useState(true);
  const [away, setAway] = useState(false);
  const [fresh, setFresh] = useState(0);
  const mounted = useRef(Date.now());
  const toBottom = useCallback((smooth = true) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setFresh(0);
  }, []);
  // Bring a message into view by scrolling only the thread's own list. scrollIntoView would also scroll
  // the window when the page is taller than the screen, pushing the thread up under the top bar.
  const reveal = useCallback((el: HTMLElement, at: 'start' | 'center', smooth = false) => {
    const box = scroller.current;
    if (!box) return;
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTo({ top: at === 'center' ? top - (box.clientHeight - el.offsetHeight) / 2 : top, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const onArrive = useCallback((m: ChatMessage) => {
    if (m.author_id === me) return;
    if (atBottom.current) window.setTimeout(() => toBottom(), 60);
    else setFresh((n) => n + 1);
    if (WIN.test(m.body)) celebrate('small');
  }, [me, toBottom]);
  const thread = useThread(chatRef, onArrive);
  const { messages, loadOlder } = thread;
  const loaded = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  // Replies and "Discuss in Team" quotes that point outside the loaded pages.
  const missing = useMemo(() => messages.flatMap((m) => [m.reply_to, m.quote_of]).filter((x): x is number => !!x && !loaded.has(x)), [messages, loaded]);
  const replyFetch = useMessagesById(kind, missing.filter((x) => messages.some((m) => m.reply_to === x)));
  const quoteFetch = useMessagesById('p', missing.filter((x) => messages.some((m) => m.quote_of === x)));
  const lookup = useCallback((id2: number | null, quote = false) => {
    if (!id2) return null;
    return (quote ? quoteFetch.data : undefined)?.find((m) => m.id === id2) ?? loaded.get(id2) ?? replyFetch.data?.find((m) => m.id === id2) ?? null;
  }, [loaded, replyFetch.data, quoteFetch.data]);

  /* ------------------------------------------------------ unread divider */
  const divider = useRef<{ key: string; id: number | null; count: number } | null>(null);
  if (divider.current?.key !== key) divider.current = null;
  if (!divider.current && thread.isSuccess && summary.isSuccess) {
    const n = row?.unread ?? 0;
    const theirs = messages.filter((m) => m.author_id !== me && !m.deleted_at && !m.pending);
    divider.current = { key, id: n > 0 ? theirs[Math.max(0, theirs.length - n)]?.id ?? null : null, count: n };
  }

  const firstScroll = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (firstScroll.current === key || !divider.current || !messages.length) return;
    firstScroll.current = key;
    const target = jumpTo ?? divider.current.id;
    const el = target ? scroller.current?.querySelector<HTMLElement>(`[data-mid="${target}"]`) : null;
    if (el) reveal(el, jumpTo ? 'center' : 'start');
    else toBottom(false);
    if (jumpTo) {
      if (el) flashAt(jumpTo);
      else void jumpTo2.current(jumpTo);
    }
  });

  // Keep the reading position when older pages load above.
  const before = useRef<{ h: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && before.current) {
      el.scrollTop = before.current.top + (el.scrollHeight - before.current.h);
      before.current = null;
    }
  }, [messages.length]);
  const older = useCallback(async () => {
    const el = scroller.current;
    if (el) before.current = { h: el.scrollHeight, top: el.scrollTop };
    const got = await loadOlder();
    if (!got) before.current = null;
    return got;
  }, [loadOlder]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom.current = gap < 120;
    setBottom(atBottom.current);
    setAway(gap > el.clientHeight);
    if (atBottom.current && fresh) setFresh(0);
    if (el.scrollTop < 240 && !thread.complete && firstScroll.current === key) void older();
  };

  // My own new message: follow it down.
  const lastMine = messages.length && messages[messages.length - 1].author_id === me ? messages[messages.length - 1].id : null;
  useEffect(() => { if (lastMine && lastMine < 0) toBottom(); }, [lastMine, toBottom]);

  /* ------------------------------------------------------------ jumping */
  const [flash, setFlash] = useState<number | null>(null);
  const jumpTo2 = useRef<(id: number) => Promise<void>>(async () => {});
  const onJump = useCallback((x: number) => void jumpTo2.current(x), []);
  function flashAt(id2: number) {
    setFlash(id2);
    window.setTimeout(() => setFlash((f) => (f === id2 ? null : f)), 700);
  }
  const jump = useCallback(async (id2: number) => {
    for (let i = 0; i < 25 && !scroller.current?.querySelector(`[data-mid="${id2}"]`); i += 1) {
      if (!(await older())) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    const el = scroller.current?.querySelector<HTMLElement>(`[data-mid="${id2}"]`);
    if (!el) { toast({ title: 'That message is no longer here', tone: 'info' }); return; }
    reveal(el, 'center', true);
    flashAt(id2);
  }, [older, toast, reveal]);
  jumpTo2.current = jump;

  /* ---------------------------------------------------------- marking read */
  // Opening a chat reads it; after that, new messages count as read once you're at the bottom.
  const marked = useRef<{ key: string; id: number }>({ key: '', id: -1 });
  const lastServer = useMemo(() => [...messages].reverse().find((m) => !m.pending)?.id ?? 0, [messages]);
  const markRead = useRef(actions.markRead);
  markRead.current = actions.markRead;
  const sayRead = useRef(live.read);
  sayRead.current = live.read;
  useEffect(() => {
    if (!thread.isSuccess || (marked.current.key === key && marked.current.id >= lastServer)) return;
    if (marked.current.key === key && !bottom) return;
    const t = window.setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      marked.current = { key, id: lastServer };
      void markRead.current(lastServer || undefined).then(() => sayRead.current()).catch(() => {});
    }, 500);
    return () => window.clearTimeout(t);
  }, [key, lastServer, thread.isSuccess, bottom]);

  /* ------------------------------------------------------------- composer */
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [quoteId, setQuoteId] = useState<number | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  // Switching between a project's client and team chats keeps this screen (so the capsule can slide); start the new chat clean.
  useEffect(() => {
    setReply(null);
    setEditing(null);
    setQuoteId(takeQuote(chatRef));
    setSearch(null);
    setFresh(0);
    setSeenMentions([]);
  }, [chatRef]);
  const quoteFetchOne = useMessagesById('p', quoteId ? [quoteId] : []);
  const quote = quoteId ? quoteFetchOne.data?.[0] ?? null : null;

  /* ----------------------------------------------------------------- menus */
  const [menu, setMenu] = useState<{ m: ChatMessage; el: HTMLElement } | null>(null);
  const [pinFor, setPinFor] = useState<ChatMessage | null>(null);
  const [deleting, setDeleting] = useState<ChatMessage | null>(null);
  const [info, setInfo] = useState<ChatMessage | null>(null);
  const [who, setWho] = useState<{ m: ChatMessage; emoji: string } | null>(null);
  const [burst, setBurst] = useState<{ x: number; y: number } | null>(null);
  const [images, setImages] = useState<{ items: Attachment[]; index: number } | null>(null);
  const [sheet, setSheet] = useState(false);
  const pinned = useMemo(() => new Set((pins.data ?? []).map((p) => p.message.id)), [pins.data]);
  const canPin = kind === 'dm' || isStaff;

  const fail = useCallback((e: unknown) => toast({ title: (e as Error).message, tone: 'danger' }), [toast]);
  const react = useCallback((m: ChatMessage, emoji: string) => { void actions.react(m, emoji).catch(fail); }, [actions, fail]);
  const heart = useCallback((m: ChatMessage, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setBurst({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    haptic('light');
    if (!m.chat_reactions.some((x) => x.user_id === me && x.emoji === '❤️')) react(m, '❤️');
  }, [me, react]);
  const openMenu = useCallback((m: ChatMessage, el: HTMLElement) => setMenu({ m, el }), []);
  const endBurst = useCallback(() => setBurst(null), []);
  const startReply = useCallback((m: ChatMessage) => { setEditing(null); setReply(m); }, []);
  const openImages = useCallback((items: Attachment[], index: number) => setImages({ items, index }), []);
  const openWho = useCallback((m: ChatMessage, emoji: string) => setWho({ m, emoji }), []);
  const retry = useCallback((m: ChatMessage) => actions.retry(m), [actions]);
  const discard = useCallback((m: ChatMessage) => actions.discard(m), [actions]);
  const channelTo = useRef(onChannel);
  channelTo.current = onChannel;
  const openQuote = useCallback((qid: number) => channelTo.current?.('client', qid), []);

  const menuActions = (m: ChatMessage): MenuAction[] => {
    const mine = m.author_id === me;
    const age = Date.now() - Date.parse(m.created_at);
    const close = () => setMenu(null);
    const list: MenuAction[] = [
      { key: 'reply', label: 'Reply', icon: <CornerUpLeft className="size-4" />, onSelect: () => { close(); startReply(m); } },
    ];
    if (m.body.trim()) list.push({ key: 'copy', label: 'Copy', icon: <Copy className="size-4" />, onSelect: () => { close(); void copyText(m.body).then(() => toast({ title: 'Copied', tone: 'success', duration: 1500 })); } });
    if (kind === 'p' && !team && isStaff && onChannel) {
      list.push({ key: 'discuss', label: 'Discuss in Team', icon: <Lock className="size-4" />, onSelect: () => { close(); handOffQuote({ kind: 'p', id, channel: 'team' }, m.id); onChannel('team'); } });
    }
    if (canPin) {
      list.push(pinned.has(m.id)
        ? { key: 'unpin', label: 'Unpin', icon: <PinOff className="size-4" />, onSelect: () => { close(); void actions.pin(m, false).catch(fail); } }
        : { key: 'pin', label: 'Pin', icon: <Pin className="size-4" />, onSelect: () => { close(); setPinFor(m); } });
    }
    if (mine && age < EDIT_FOR && (m.body.trim() || !m.attachments.length)) list.push({ key: 'edit', label: 'Edit', icon: <Pencil className="size-4" />, onSelect: () => { close(); setReply(null); setEditing(m); } });
    if (mine) list.push({ key: 'info', label: 'Info', icon: <Info className="size-4" />, onSelect: () => { close(); setInfo(m); } });
    if ((mine && age < DELETE_FOR) || isAdmin) list.push({ key: 'delete', label: 'Delete', icon: <Trash2 className="size-4" />, danger: true, onSelect: () => { close(); setDeleting(m); } });
    return list;
  };

  /* --------------------------------------------------------------- header */
  const typers = live.typing.map((u) => people.get(u)?.full_name?.split(' ')[0] ?? 'Someone');
  const dmOthers = (row?.members ?? []).filter((u) => u !== me);
  const pair = kind === 'dm' && dmOthers.length <= 1;
  const otherPerson = pair ? people.get(dmOthers[0]) : undefined;
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 30_000); return () => window.clearInterval(t); }, []);
  const clientClock = !isClient && kind === 'p' ? clockIn(row?.client_timezone) : null;
  const staffHere = live.here.filter((u) => people.get(u)?.role !== 'client');

  const title = kind === 'p' ? (isClient ? 'Talk to the team' : row?.title ?? project?.name ?? 'Project')
    : pair ? otherPerson?.full_name ?? 'Chat' : row?.title || dmOthers.map((u) => people.get(u)?.full_name?.split(' ')[0]).filter(Boolean).join(', ') || 'Group';
  const subtitle = typers.length ? (pair ? 'typing…' : typingLine(typers))
    : kind === 'p'
      ? isClient ? (staffHere.length ? `${people.get(staffHere[0])?.full_name?.split(' ')[0]} is here` : members.filter((m) => m.member && m.role !== 'client').map((m) => m.name.split(' ')[0]).slice(0, 3).join(', ') || 'The NUUKE team')
        : team ? `Team only · ${plural(members.filter((m) => m.member).length, 'person', 'people')}` : clientClock ? `${clientClock} · client time` : `Client chat${row?.client_name ? ` · ${row.client_name}` : ''}`
      : pair ? (otherPerson && online.has(otherPerson.id) ? 'online' : otherPerson?.title || '')
        : plural(dmOthers.length + 1, 'person', 'people');
  const avatar = (size: number) => (kind === 'p'
    ? isClient
      ? <GroupAvatar size={size} people={members.filter((m) => m.member && m.role !== 'client').map((m) => m.profile)} />
      : <ProjectAvatar name={row?.title ?? project?.name ?? '?'} color={row?.color ?? project?.color} size={size} />
    : pair ? <PersonAvatar who={otherPerson} size={size} online={!!otherPerson && online.has(otherPerson.id)} />
      : <GroupAvatar size={size} people={dmOthers.map((u) => people.get(u))} />);
  const placeholder = team ? 'Message team (private)…' : kind === 'p' ? (isClient ? 'Message the team' : `Message ${row?.client_name ?? project?.client_name ?? row?.title ?? 'the client'}…`)
    : `Message ${pair ? otherPerson?.full_name?.split(' ')[0] ?? '' : title}…`;

  /* --------------------------------------------------------------- search */
  const [search, setSearch] = useState<{ q: string; hits: number[]; at: number } | null>(null);
  const loadedNow = useRef(messages);
  loadedNow.current = messages;
  const query = search?.q;
  useEffect(() => {
    const q = query?.trim().toLowerCase();
    if (!q || q.length < 2) return;
    const t = window.setTimeout(async () => {
      const local = loadedNow.current.filter((m) => !m.deleted_at && m.body.toLowerCase().includes(q)).map((m) => m.id);
      const remote = await searchThread(chatRef, q).catch(() => [] as number[]);
      const hits = [...new Set([...local, ...remote])].filter((x) => x > 0).sort((a, b) => b - a);
      setSearch((s) => (s && s.q.trim().toLowerCase() === q ? { ...s, hits, at: 0 } : s));
      if (hits[0]) void jumpTo2.current(hits[0]);
    }, 350);
    return () => window.clearTimeout(t);
  }, [query, chatRef]);
  const step = (d: 1 | -1) => setSearch((s) => {
    if (!s || !s.hits.length) return s;
    const at = Math.max(0, Math.min(s.hits.length - 1, s.at + d));
    void jump(s.hits[at]);
    return { ...s, at };
  });

  /* ------------------------------------------------------------ mentions */
  const mentionIds = useMemo(() => {
    const from = divider.current?.id;
    return from ? messages.filter((m) => m.id >= from && m.mentions.includes(me) && m.author_id !== me).map((m) => m.id) : [];
  }, [messages, me]);
  const [seenMentions, setSeenMentions] = useState<number[]>([]);
  const nextMention = mentionIds.find((x) => !seenMentions.includes(x));

  /* ------------------------------------------------------------- receipts */
  const others = (receipts.data ?? []).filter((r) => r.user_id !== me);
  const maxRead = Math.max(0, ...others.map((r) => r.read_id));
  const maxDelivered = Math.max(0, ...others.map((r) => r.delivered_id));
  const tickOf = (m: ChatMessage): Tick | undefined => (m.pending ? (m.pending.state === 'sending' ? 'sending' : undefined)
    : maxRead >= m.id ? 'read' : maxDelivered >= m.id ? 'delivered' : 'sent');
  const group = kind === 'p' || !pair;
  const seenAt = useMemo(() => {
    const out = new Map<number, string[]>();
    if (!group) return out;
    const ids = messages.filter((m) => !m.pending).map((m) => m.id);
    for (const r of receipts.data ?? []) {
      if (r.user_id === me) continue;
      let at: number | undefined;
      for (let i = ids.length - 1; i >= 0; i -= 1) if (ids[i] <= r.read_id) { at = ids[i]; break; }
      if (at !== undefined && messages.find((m) => m.id === at)?.author_id !== r.user_id) out.set(at, [...(out.get(at) ?? []), r.user_id]);
    }
    return out;
  }, [group, messages, receipts.data, me]);

  const voiceIds = useMemo(() => messages.filter((m) => m.attachments.some((a) => a.kind === 'voice')).map((m) => m.id), [messages]);

  const items = useMemo(() => messages.map((m, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const d = parseISO(m.created_at);
    const newDay = !prev || !isSameDay(parseISO(prev.created_at), d);
    const joins = (a?: ChatMessage, b?: ChatMessage) => !!a && !!b && a.author_id === b.author_id && !a.deleted_at && !b.deleted_at
      && Math.abs(Date.parse(b.created_at) - Date.parse(a.created_at)) < GROUP_GAP && isSameDay(parseISO(a.created_at), parseISO(b.created_at));
    const chip = newDay || (cv && !!prev && Date.parse(m.created_at) - Date.parse(prev.created_at) >= CHIP_GAP);
    return { m, newDay, chip, d, first: newDay || !joins(prev, m), last: !joins(m, next) };
  }), [messages, cv]);
  // The client's chat says how far their own last message got, under it: Sending… / Sent / Delivered / Seen.
  const lastOwn = cv ? [...messages].reverse().find((m) => m.author_id === me && !m.deleted_at) : undefined;
  const lastOwnTick = lastOwn ? tickOf(lastOwn) : undefined;
  const teamFaces = useMemo(() => {
    const lead = new Set((project?.members ?? []).filter((m) => m.is_lead).map((m) => m.profile_id));
    return members.filter((m) => m.member && m.role !== 'client').sort((a, b) => Number(lead.has(b.id)) - Number(lead.has(a.id))).map((m) => m.profile);
  }, [members, project?.members]);
  const tones = useMemo(() => teamTones(teamFaces), [teamFaces]);
  // A team message that links files waiting on the client's review gets a card with Review now.
  const clientBubble = (m: ChatMessage) => {
    const author = people.get(m.author_id);
    const a = m.author_id !== me && author?.role !== 'client' ? awaiting(m.body) : null;
    return { look: 'client' as const, role: clientRoleOf(project, author), tone: tones.get(m.author_id), card: a ? <ReviewCard files={a.files} projectId={id} /> : undefined, cardUrls: a?.urls };
  };

  const isNotFound = summary.isSuccess && !summary.isFetching && !row && !(kind === 'p' && project);
  const channelCapsule = (
    <Capsule value={chatRef.channel as Channel} onChange={(c) => onChannel?.(c)} thumb={team ? 'bg-iris' : undefined}
      options={[
        { value: 'client', label: 'Client', dot: team && (other?.unread ?? 0) > 0 },
        { value: 'team', label: <><Lock className="size-3.5" />Team</>, dot: !team && (other?.unread ?? 0) > 0 },
      ]} />
  );

  return (
    <div className={clsx('chat-root relative flex h-full min-h-0 flex-col overflow-hidden bg-[var(--c-canvas)]', !embedded && 'pt-[env(safe-area-inset-top)]')}>
      {/* header */}
      <header className={clsx('relative z-20 shrink-0 border-b transition-colors duration-300', cv ? 'border-[#16161a] px-4 pb-3 pt-2' : 'border-[var(--hairline)] px-3 pb-2.5 pt-2', team && 'bg-[var(--c-team)]')}>
        {cv && !search ? (
          <div className="flex items-center gap-2.5">
            {onBack && <BackButton label="Back to Overview" onClick={onBack} />}
            <button type="button" onClick={() => setSheet(true)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-label="Chat info">
              <TeamStack people={teamFaces} tones={tones} />
              <span className="min-w-0">
                <span className="block truncate text-[16px] font-extrabold">{title}</span>
                {typers.length ? <span className="block truncate text-[12px] font-semibold text-iris">{subtitle}</span> : (
                  <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-[#9a9aa3]">
                    <span aria-hidden className="size-[7px] shrink-0 rounded-full bg-mint" />
                    <span className="truncate">{staffHere.length ? `${people.get(staffHere[0])?.full_name?.split(' ')[0] ?? 'The team'} is here` : 'Usually replies in 10 min'}</span>
                  </span>
                )}
              </span>
            </button>
          </div>
        ) : search ? (
          <div className="flex items-center gap-2">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-[var(--c-control)] px-4">
              <Search className="size-4 shrink-0 text-[color:var(--c-muted)]" />
              <input autoFocus value={search.q} onChange={(e) => setSearch({ q: e.target.value, hits: [], at: 0 })} placeholder="Search this chat"
                className="min-w-0 flex-1 bg-transparent text-[16px] outline-none sm:text-[15px]" onKeyDown={(e) => { if (e.key === 'Enter') step(1); if (e.key === 'Escape') setSearch(null); }} />
              {search.q.trim().length > 1 && <span className="shrink-0 text-[12px] font-bold tabular-nums text-[color:var(--c-muted)]">{search.hits.length ? `${search.at + 1} of ${search.hits.length}` : '0'}</span>}
            </label>
            <button type="button" aria-label="Older match" onClick={() => step(1)} className="grid size-11 place-items-center rounded-full bg-[var(--c-control)]"><ChevronUp className="size-5" /></button>
            <button type="button" aria-label="Newer match" onClick={() => step(-1)} className="grid size-11 place-items-center rounded-full bg-[var(--c-control)]"><ChevronDown className="size-5" /></button>
            <button type="button" aria-label="Close search" onClick={() => setSearch(null)} className="grid size-11 place-items-center rounded-full"><X className="size-5" /></button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            {!embedded && onBack && (
              <motion.button type="button" whileTap={{ scale: 0.9 }} aria-label="Back to chats" onClick={onBack} className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--c-control)] lg:hidden">
                <ChevronLeft className="size-5" strokeWidth={2.4} />
              </motion.button>
            )}
            <button type="button" onClick={() => setSheet(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label="Chat info">
              {avatar(42)}
              <span className="min-w-0">
                <span className="block truncate text-[16px] font-extrabold">{title}</span>
                <span className={clsx('block truncate text-[13px] font-semibold', typers.length || subtitle === 'online' ? 'text-iris' : 'text-[color:var(--c-muted)]', subtitle === 'online' && '!text-mint')}>
                  {subtitle}
                </span>
              </span>
            </button>
            {kind === 'p' && !isClient && onChannel && <div className="hidden w-[210px] sm:block">{channelCapsule}</div>}
            <button type="button" aria-label="Search this chat" onClick={() => setSearch({ q: '', hits: [], at: 0 })} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-[var(--c-control)]"><Search className="size-5" /></button>
          </div>
        )}
        {kind === 'p' && !isClient && onChannel && !search && <div className="mt-2.5 sm:hidden">{channelCapsule}</div>}
      </header>

      {/* banners and pins */}
      {kind === 'p' && !isClient && (
        <div className={clsx('z-10 mx-3 mt-2.5 flex shrink-0 items-center gap-2 rounded-2xl px-3.5 py-2 text-[13px] font-bold',
          team ? 'bg-iris/15 text-iris' : 'bg-[#ff9f0a]/12 text-[#d97a00] dark:text-[#ffc46b]')}>
          {team ? <Lock className="size-4 shrink-0" /> : <Eye className="size-4 shrink-0" />}
          <span className="truncate">{team ? `Team only. ${row?.client_name ?? project?.client_name ?? 'The client'} can't see this.` : `${row?.client_name ?? project?.client_name ?? 'The client'} sees everything in this chat.`}</span>
        </div>
      )}
      <PinnedBar pins={pins.data ?? []} people={people} onJump={(mid) => void jump(mid)} />

      {/* thread */}
      <div ref={scroller} onScroll={onScroll} className="chat-scroll relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3">
        {thread.isLoading && <div className="grid h-full place-items-center"><Spinner /></div>}
        {isNotFound && (
          <div className="grid h-full place-items-center text-center">
            <div><MessagesSquare className="mx-auto mb-2 size-9 text-iris" /><div className="font-extrabold">This chat isn't available</div><p className="text-2 text-[13px]">You may not be in it any more.</p></div>
          </div>
        )}
        {!thread.isLoading && !isNotFound && !messages.length && (
          <div className="grid h-full place-items-center text-center">
            <div>
              <span className="mx-auto mb-3 block w-fit">{avatar(64)}</span>
              <div className="chat-title text-[20px] font-extrabold">No messages yet</div>
              <p className="text-[14px] text-[color:var(--c-muted)]">{team ? 'Only the team sees what you write here.' : 'Say hello 👋'}</p>
            </div>
          </div>
        )}
        {!thread.complete && messages.length > 0 && <div className="flex justify-center py-3"><Spinner className="size-4" /></div>}
        {items.map(({ m, newDay, chip, d, first, last }) => (
          <div key={m.nonce ?? m.id}>
            {cv ? chip && (
              <div className="mb-2.5 mt-4 text-center text-[12px] font-bold text-[#6e6e76]">
                {isToday(d) || isYesterday(d) ? `${dayLabel(d)} ${format(d, 'h:mm')}` : `${dayLabel(d)} · ${format(d, 'h:mm')}`}
              </div>
            ) : newDay && (
              <div className="sticky top-2 z-10 my-3 flex justify-center">
                <span className="rounded-full bg-[var(--c-raised)] px-3 py-1 text-[12px] font-bold text-[color:var(--c-muted)] shadow-[0_2px_10px_rgba(0,0,0,.12)] backdrop-blur">{dayLabel(d)}</span>
              </div>
            )}
            {divider.current?.id === m.id && (
              <div className="my-4 flex items-center gap-3 text-[12px] font-extrabold uppercase tracking-wider text-iris [.midnight_&]:normal-case [.midnight_&]:tracking-normal">
                <span className="h-px flex-1 bg-iris/40" />{divider.current.count} unread message{divider.current.count === 1 ? '' : 's'}<span className="h-px flex-1 bg-iris/40" />
              </div>
            )}
            <Bubble
              m={m} me={me} mine={m.author_id === me} author={people.get(m.author_id)} people={people}
              first={first} last={last} group={group} tick={m.author_id === me ? tickOf(m) : undefined}
              reply={m.reply_to ? lookup(m.reply_to) : null} quote={m.quote_of ? lookup(m.quote_of, true) : null}
              query={search?.q} flash={flash === m.id} fresh={Date.parse(m.created_at) > mounted.current}
              nextVoice={m.attachments.some((a) => a.kind === 'voice') ? voiceIds[voiceIds.indexOf(m.id) + 1] ?? null : null}
              onMenu={openMenu} onReply={startReply} onReact={react} onHeart={heart} onJump={onJump} onQuote={openQuote}
              onImages={openImages} onWho={openWho} onRetry={retry} onDiscard={discard}
              {...(cv ? clientBubble(m) : {})}
            />
            {cv && lastOwn === m && lastOwnTick && (
              <div className="mx-1 mt-1.5 text-right text-[11px] font-bold text-[#6e6e76]" aria-live="polite">
                {{ sending: 'Sending…', sent: 'Sent', delivered: 'Delivered', read: 'Seen' }[lastOwnTick]}
              </div>
            )}
            {!cv && seenAt.get(m.id) && (
              <div className="mt-1 flex justify-end gap-0.5 pr-1" aria-label={`Seen by ${seenAt.get(m.id)!.map((u) => people.get(u)?.full_name ?? 'someone').join(', ')}`}>
                {seenAt.get(m.id)!.slice(0, 5).map((u) => (
                  <motion.span key={u} layoutId={`seen-${key}-${u}`} transition={{ type: 'spring', stiffness: 400, damping: 32 }} title={people.get(u)?.full_name}>
                    <PersonAvatar who={people.get(u)} size={16} />
                  </motion.span>
                ))}
                {seenAt.get(m.id)!.length > 5 && <span className="text-[10px] font-bold text-[color:var(--c-muted)]">+{seenAt.get(m.id)!.length - 5}</span>}
              </div>
            )}
          </div>
        ))}
        <AnimatePresence>
          {live.typing.length > 0 && (
            <motion.div key="typing" initial={{ opacity: 0, scale: 0.85, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.85 }}
              transition={{ type: 'spring', stiffness: 500, damping: 28 }} className="mt-3 flex items-end gap-2" role="status" aria-label={typingLine(typers)}>
              <span className="flex">
                {live.typing.slice(0, 3).map((u, i) => (
                  <span key={u} style={{ marginLeft: i ? -10 : 0 }} className="rounded-full ring-2 ring-[var(--c-canvas,var(--canvas))]">
                    {cv ? <Initial name={people.get(u)?.full_name ?? '?'} size={32} tone={tones.get(u)} /> : <PersonAvatar who={people.get(u)} size={28} />}
                  </span>
                ))}
              </span>
              <span className="flex h-[38px] items-center rounded-[19px] rounded-bl-[6px] bg-[var(--c-other)] px-3.5 text-[color:var(--c-muted)]"><TypingDots /></span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* floating buttons */}
      <div className="pointer-events-none absolute bottom-[96px] right-3 z-20 flex flex-col items-center gap-2">
        <AnimatePresence>
          {nextMention && (
            <motion.button key="at" type="button" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} aria-label="Next mention of you"
              onClick={() => { setSeenMentions((s) => [...s, nextMention]); void jump(nextMention); }}
              className="pointer-events-auto grid size-11 place-items-center rounded-full bg-iris text-white shadow-[0_10px_24px_-8px_rgba(124,92,255,.9)]"><AtSign className="size-5" /></motion.button>
          )}
          {away && (
            <motion.button key="down" type="button" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} aria-label="Jump to the latest messages"
              onClick={() => toBottom()} className="pointer-events-auto relative grid size-11 place-items-center rounded-full bg-[var(--c-control)] shadow-[0_10px_24px_-8px_rgba(0,0,0,.5)]">
              <ArrowDown className="size-5" />
              {fresh > 0 && <span className="absolute -top-2 grid h-[20px] min-w-[20px] place-items-center rounded-full bg-iris px-1 text-[11px] font-extrabold text-white">{fresh}</span>}
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* composer */}
      {!isNotFound && (
        <div className="relative z-20 shrink-0">
          <Composer
            key={key}
            draftKey={`${me}:${key}`}
            placeholder={placeholder}
            team={team}
            me={me}
            members={members}
            people={people}
            reply={reply}
            quote={quote}
            editing={editing}
            quick={cv ? CLIENT_CHIPS : isClient && !messages.some((m) => m.author_id === me) ? CLIENT_QUICK : undefined}
            look={cv ? 'client' : undefined}
            onClear={(w) => (w === 'reply' ? setReply(null) : w === 'quote' ? setQuoteId(null) : setEditing(null))}
            onSend={(o) => {
              actions.send({ ...o, reply_to: reply?.id ?? null, quote_of: quoteId });
              setReply(null);
              setQuoteId(null);
              live.stop();
              if (WIN.test(o.body)) celebrate('small');
            }}
            onEdit={(m, body, mentions) => actions.edit(m, body, mentions)}
            onTyping={live.ping}
            onStopTyping={live.stop}
          />
        </div>
      )}

      <MessageMenu
        target={menu?.el ?? null}
        mine={menu?.m.author_id === me}
        reacted={menu ? menu.m.chat_reactions.filter((r) => r.user_id === me).map((r) => r.emoji) : []}
        actions={menu ? menuActions(menu.m) : []}
        onReact={(e) => { if (menu) { haptic('light'); react(menu.m, e); } setMenu(null); }}
        onClose={() => setMenu(null)}
      />
      <PinSheet open={!!pinFor} onClose={() => setPinFor(null)} onPick={(days) => { const m = pinFor; setPinFor(null); if (m) void actions.pin(m, true, days).then(() => haptic('success')).catch(fail); }} />
      <DeleteSheet m={deleting} admin={isAdmin && deleting?.author_id !== me} onClose={() => setDeleting(null)}
        onConfirm={() => { const m = deleting; setDeleting(null); if (m) void actions.remove(m).catch(fail); }} />
      <InfoSheet m={info} receipts={receipts.data ?? []} me={me} people={people} onClose={() => setInfo(null)} />
      <WhoSheet m={who ? loaded.get(who.m.id) ?? who.m : null} emoji={who?.emoji ?? null} people={people} onClose={() => setWho(null)} />
      <HeartBurst at={burst} onDone={endBurst} />
      <Lightbox items={images?.items ?? []} index={images?.index ?? 0} onClose={() => setImages(null)} />
      <ChatInfoSheet
        open={sheet} onClose={() => setSheet(false)} chatRef={chatRef} title={title} avatar={avatar(84)}
        subtitle={kind === 'p' ? (team ? 'Team chat · the client never sees it' : isClient ? row?.title ?? '' : `Client chat${row?.client_name ? ` with ${row.client_name}` : ''}`) : pair ? otherPerson?.email ?? '' : `${dmOthers.length + 1} people`}
        row={row} members={members} people={people} online={online} canPin={canPin}
        canSetZone={kind === 'p' && !isClient && (isAdmin || !!profile?.is_project_manager)} timezone={row?.client_timezone ?? null}
        onJump={(x) => void jump(x)} onImages={openImages}
      />
    </div>
  );
}

/** Up to 3 pins under the header; each tap jumps to one and moves on to the next. */
function PinnedBar({ pins, people, onJump }: { pins: { id: number; message: Pick<ChatMessage, 'id' | 'author_id' | 'body' | 'attachments' | 'deleted_at'> }[]; people: Map<string, { full_name: string }>; onJump: (id: number) => void }) {
  const [at, setAt] = useState(0);
  if (!pins.length) return null;
  const i = at % pins.length;
  const p = pins[i];
  return (
    <button type="button" onClick={() => { onJump(p.message.id); setAt(i + 1); }}
      className="z-10 mx-3 mt-2 flex shrink-0 items-center gap-3 rounded-2xl bg-[var(--c-raised)] px-3 py-2 text-left shadow-[0_6px_20px_-12px_rgba(0,0,0,.5)]">
      <span className="flex h-8 flex-col justify-between gap-0.5" aria-hidden="true">
        {pins.map((x, j) => <span key={x.id} className={clsx('w-[3px] flex-1 rounded-full', j === i ? 'bg-iris' : 'bg-[var(--c-control)]')} />)}
      </span>
      <Pin className="size-4 shrink-0 text-iris" />
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-extrabold text-iris">Pinned{pins.length > 1 ? ` · ${i + 1} of ${pins.length}` : ''}</span>
        <span className="block truncate text-[13px] text-[color:var(--c-muted)]">{people.get(p.message.author_id)?.full_name?.split(' ')[0] ?? 'Someone'}: {previewOf(p.message)}</span>
      </span>
    </button>
  );
}


const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
