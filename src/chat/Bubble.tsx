import { memo, useMemo, useRef, useState, type ReactNode } from 'react';
import { motion, useMotionValue, useTransform } from 'framer-motion';
import clsx from 'clsx';
import { AlertCircle, Ban, CornerUpLeft, Download, FileText, Link2, Lock, Play, RotateCw, SmilePlus, X } from 'lucide-react';
import type { Profile } from '@/lib/types';
import { sizeLabel } from '@/data/projects';
import { useToast } from '@/ui/toast';
import { bigEmoji, firstUrl, haptic, PersonAvatar, RoleBadge, Ticks, timeOf, URL_RE, type Tick } from './bits';
import { cancelUpload, chatDownloadUrl, roleBadge, useChatUrl, type Attachment, type ChatMessage, type LocalFile } from './data';
import { VoicePlayer } from './Voice';
import { RoleTag, withoutLinks } from './ClientBits';
import { Initial } from '@/m/ui';
import { firstName } from '@/lib/format';

const LONG_PRESS = 380;
const REPLY_AT = 60;

export interface BubbleProps {
  m: ChatMessage;
  me: string;
  mine: boolean;
  author: Profile | undefined;
  people: Map<string, Profile>;
  /** First and last of a run from the same person (names on the first, avatar and tail on the last). */
  first: boolean;
  last: boolean;
  group: boolean;
  tick?: Tick;
  reply?: ChatMessage | null;
  quote?: ChatMessage | null;
  query?: string;
  flash?: boolean;
  fresh?: boolean;
  nextVoice?: number | null;
  onMenu: (m: ChatMessage, el: HTMLElement) => void;
  onReply: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string) => void;
  onHeart: (m: ChatMessage, el: HTMLElement) => void;
  onJump: (id: number) => void;
  onQuote?: (id: number) => void;
  onImages: (atts: Attachment[], index: number) => void;
  onWho: (m: ChatMessage, emoji: string) => void;
  onRetry: (m: ChatMessage) => void;
  onDiscard: (m: ChatMessage) => void;
  /** The client's chat in the phone look (board C6): initials, first names with role tags, roomier bubbles. */
  look?: 'client';
  /** Client look: the tag beside a team member's name (Account lead, Editor…), and the author's colour. */
  role?: string | null;
  tone?: number;
  /** Client look: a review card for the files this message links, and the links it stands for (hidden from the text). */
  card?: ReactNode;
  cardUrls?: string[];
}

export const Bubble = memo(function Bubble(p: BubbleProps) {
  const { m, mine, author, first, last, group } = p;
  const bubble = useRef<HTMLDivElement>(null);
  const press = useRef<{ t: number; x: number; y: number } | null>(null);
  const lastTap = useRef(0);
  const x = useMotionValue(0);
  const arrow = useTransform(x, [0, REPLY_AT], [0, 1]);
  const armed = useRef(false);
  const deleted = !!m.deleted_at;
  const client = p.look === 'client';
  // The text as shown: in the client look, without the file links its review card stands for.
  const body = p.card && p.cardUrls?.length ? withoutLinks(m.body, p.cardUrls) : m.body;
  const card = !deleted && p.card ? p.card : null;
  const cardOnly = !!card && !body.trim() && !m.attachments.length && !m.pending?.files.length && !m.reply_to && !m.quote_of;
  const emoji = !deleted && !card && !m.attachments.length && !m.pending?.files.length && !m.reply_to && !m.quote_of ? bigEmoji(m.body) : 0;
  const mentionsMe = m.mentions.includes(p.me);

  const startPress = (e: React.PointerEvent) => {
    if (deleted || m.pending || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const el = bubble.current;
    press.current = {
      t: window.setTimeout(() => { press.current = null; if (el) { haptic('medium'); p.onMenu(m, el); } }, LONG_PRESS),
      x: e.clientX, y: e.clientY,
    };
  };
  const movePress = (e: React.PointerEvent) => {
    const s = press.current;
    if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) { window.clearTimeout(s.t); press.current = null; }
  };
  const endPress = () => { if (press.current) { window.clearTimeout(press.current.t); press.current = null; } };
  const tap = (e: React.MouseEvent) => {
    if (deleted || m.pending || (e.target as HTMLElement).closest('a,button,audio,video,[role=slider]')) return;
    const now = Date.now();
    if (now - lastTap.current < 300 && bubble.current) { lastTap.current = 0; p.onHeart(m, bubble.current); }
    else lastTap.current = now;
  };

  // A run of bubbles from one person: small corners where they touch, and on the tail side.
  const radius = mine
    ? clsx('rounded-[20px] rounded-br-[6px]', !first && 'rounded-tr-[6px]')
    : clsx('rounded-[20px] rounded-bl-[6px]', !first && 'rounded-tl-[6px]');

  const meta = (
    <span className={clsx('float-right ml-2 mt-[5px] inline-flex select-none items-center gap-1 text-[11px] font-semibold leading-none',
      mine && !cardOnly ? 'text-white/70' : 'text-[color:var(--c-faint)]', emoji && '!float-none mt-1')}>
      {m.edited_at && !deleted && <span>edited</span>}
      <span>{timeOf(m.created_at)}</span>
      {mine && !deleted && p.tick && <Ticks state={p.tick} className={cardOnly ? '' : 'text-white/80'} />}
    </span>
  );

  let content: ReactNode;
  if (deleted) {
    content = (
      <div className={clsx('flow-root px-3.5 py-2 text-[14px] italic', mine ? 'text-white/80' : 'text-[color:var(--c-muted)]')}>
        <Ban className="-mt-0.5 mr-1.5 inline size-4" />
        {m.deleted_by && m.deleted_by !== m.author_id ? 'Removed by an admin' : 'This message was deleted'}
        {meta}
      </div>
    );
  } else if (cardOnly) {
    content = (
      <div className="p-2.5">
        {card}
        <div className="flex justify-end">{meta}</div>
      </div>
    );
  } else if (emoji) {
    content = (
      <div className="px-1 text-center">
        <div className="leading-none" style={{ fontSize: emoji === 1 ? 56 : 44 }}>{m.body.trim()}</div>
        <div className={clsx('flex justify-end', mine && 'text-[color:var(--c-faint)]')}>{meta}</div>
      </div>
    );
  } else {
    const url = firstUrl(body);
    const images = m.attachments.filter((a) => a.kind === 'image');
    const others = m.attachments.filter((a) => a.kind !== 'image');
    const media = images.length > 0 && !body.trim() && !m.reply_to && !m.quote_of;
    content = (
      <div className={clsx(media ? 'p-1' : client ? 'px-3.5 py-2.5' : 'px-3.5 py-2', 'min-w-[64px]')}>
        {m.reply_to && <Quote m={p.reply} people={p.people} mine={mine} onClick={() => p.onJump(m.reply_to!)} />}
        {m.quote_of && <Quote m={p.quote} people={p.people} mine={mine} discuss onClick={() => p.onQuote?.(m.quote_of!)} />}
        {m.pending?.files.length ? <LocalFiles files={m.pending.files} /> : null}
        {images.length > 0 && <Album atts={images} onOpen={(i) => p.onImages(images, i)} tight={media} />}
        {others.map((a) => (
          <div key={a.path} className={clsx(images.length || m.reply_to ? 'mt-1.5' : '')}>
            {a.kind === 'voice' ? <VoicePlayer att={a} mine={mine} messageId={m.id} next={p.nextVoice} />
              : a.kind === 'video' ? <ChatVideo att={a} />
                : <FileCard att={a} mine={mine} />}
          </div>
        ))}
        {body.trim() ? (
          <div className={clsx('chat-text flow-root whitespace-pre-wrap break-words text-[15px] leading-[1.4]', (m.attachments.length || m.pending?.files.length) && 'mt-1.5 px-0.5')}>
            <MessageText text={body} mentions={m.mentions} people={p.people} me={p.me} mine={mine} query={p.query} />
            {meta}
          </div>
        ) : (
          <div className={clsx('flex justify-end', media && 'absolute bottom-2 right-2 rounded-full bg-black/45 px-2 py-1 [&>span]:!mt-0 [&>span]:!text-white')}>{meta}</div>
        )}
        {url && !m.attachments.length && <LinkCard url={url} mine={mine} />}
      </div>
    );
  }

  const reactions = useMemo(() => {
    const g = new Map<string, { n: number; mine: boolean }>();
    for (const r of m.chat_reactions) {
      const cur = g.get(r.emoji) ?? { n: 0, mine: false };
      g.set(r.emoji, { n: cur.n + 1, mine: cur.mine || r.user_id === p.me });
    }
    return [...g.entries()];
  }, [m.chat_reactions, p.me]);

  return (
    <div data-mid={m.id} className={clsx('chat-msg relative flex flex-col', mine ? 'items-end' : 'items-start', first ? 'mt-3' : 'mt-[3px]')}>
      {group && first && !mine && author && (client ? (
        <div className="mb-1 ml-10 flex min-w-0 items-center gap-1.5 text-[12px] font-extrabold text-[#c4c4cc]">
          <span className="truncate">{firstName(author.full_name)}</span>
          {p.role && <RoleTag name={author.full_name} role={p.role} tone={p.tone} />}
        </div>
      ) : (
        <div className="mb-1 ml-10 flex items-center gap-1.5 text-[12px] font-extrabold text-[color:var(--c-muted)]">
          <span className="truncate">{author.full_name}</span>
          <RoleBadge badge={roleBadge(author)} />
        </div>
      ))}
      <div className="relative flex max-w-[86%] items-end gap-2 sm:max-w-[72%]" style={{ flexDirection: mine ? 'row-reverse' : 'row' }}>
        <motion.span aria-hidden="true" style={{ opacity: arrow, scale: arrow }}
          className={clsx('absolute top-1/2 -translate-y-1/2 grid size-8 place-items-center rounded-full bg-[var(--c-control)]', mine ? '-left-10' : 'left-0')}>
          <CornerUpLeft className="size-4" />
        </motion.span>
        {!mine && group && (
          <span className="w-8 shrink-0" style={{ visibility: last ? 'visible' : 'hidden' }}>
            {client ? <Initial name={author?.full_name ?? '?'} size={32} tone={p.tone} /> : <PersonAvatar who={author} size={32} />}
          </span>
        )}
        <motion.div
          drag={deleted || m.pending ? false : 'x'}
          dragDirectionLock
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={{ left: 0, right: 0.55 }}
          dragSnapToOrigin
          style={{ x }}
          onDrag={(_, info) => {
            const over = info.offset.x * 0.55 >= REPLY_AT;
            if (over && !armed.current) haptic('light');
            armed.current = over;
          }}
          onDragEnd={() => { if (armed.current) p.onReply(m); armed.current = false; }}
          initial={p.fresh ? (mine ? { opacity: 0, y: 18, scale: 0.96 } : { opacity: 0, scale: 0.92 }) : false}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: mine ? 520 : 460, damping: mine ? 34 : 24 }}
          className="relative min-w-0"
        >
          <div
            ref={bubble}
            onPointerDown={startPress}
            onPointerMove={movePress}
            onPointerUp={endPress}
            onPointerCancel={endPress}
            onContextMenu={(e) => { if (deleted || m.pending || !bubble.current) return; e.preventDefault(); p.onMenu(m, bubble.current); }}
            onClick={tap}
            style={{ WebkitTouchCallout: 'none' }}
            className={clsx(
              'relative select-none overflow-hidden',
              emoji ? '' : radius,
              cardOnly ? 'bg-white text-[#0b0b10]'
                : !emoji && (mine ? 'bg-[var(--c-mine)] text-[color:var(--c-mine-ink)]' : 'bg-[var(--c-other)] text-[color:var(--c-other-ink)]'),
              !emoji && !mine && 'shadow-[0_1px_1px_rgba(0,0,0,.04)]',
              mentionsMe && !mine && 'ring-2 ring-iris',
              m.pending?.state === 'sending' && 'opacity-80',
              p.flash && 'chat-flash',
            )}
          >
            {content}
          </div>
          {card && !cardOnly && <div className={clsx('mt-[3px] rounded-[20px] bg-white p-2.5 text-[#0b0b10]', mine ? 'rounded-br-[6px]' : 'rounded-bl-[6px]')}>{card}</div>}
          {reactions.length > 0 && (
            <div className={clsx('relative z-[1] -mt-1.5 flex flex-wrap gap-1', mine ? 'justify-end pr-2' : 'pl-2')}>
              {reactions.map(([e, r]) => (
                <ReactionPill key={e} emoji={e} n={r.n} mine={r.mine} onTap={() => p.onReact(m, e)} onHold={() => p.onWho(m, e)} />
              ))}
            </div>
          )}
        </motion.div>
        {!deleted && !m.pending && (
          <div className={clsx('chat-hover absolute top-1/2 flex -translate-y-1/2 items-center gap-1', mine ? 'right-full mr-1' : 'left-full ml-1')}>
            <button type="button" aria-label="Reply" onClick={() => p.onReply(m)} className="grid size-8 place-items-center rounded-full hover:bg-[var(--c-control)]"><CornerUpLeft className="size-4" /></button>
            <button type="button" aria-label="React" onClick={() => bubble.current && p.onMenu(m, bubble.current)} className="grid size-8 place-items-center rounded-full hover:bg-[var(--c-control)]"><SmilePlus className="size-4" /></button>
          </div>
        )}
      </div>
      {m.pending?.state === 'failed' && (
        <div className="mt-1 flex items-center gap-2 text-[12px] font-bold text-bad">
          <AlertCircle className="size-4" />
          <span className="max-w-[220px] truncate">{m.pending.error ?? 'Not sent'}</span>
          <button type="button" onClick={() => p.onRetry(m)} className="inline-flex h-7 items-center gap-1 rounded-full bg-bad px-2.5 text-white"><RotateCw className="size-3.5" />Retry</button>
          <button type="button" onClick={() => p.onDiscard(m)} aria-label="Delete this unsent message" className="grid size-7 place-items-center rounded-full bg-[var(--c-control)] text-[color:var(--text)]"><X className="size-3.5" /></button>
        </div>
      )}
    </div>
  );
});

function ReactionPill({ emoji, n, mine, onTap, onHold }: { emoji: string; n: number; mine: boolean; onTap: () => void; onHold: () => void }) {
  const t = useRef<number>();
  const held = useRef(false);
  return (
    <motion.button
      type="button"
      layout
      initial={{ scale: 0.4, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 600, damping: 20 }}
      onPointerDown={() => { held.current = false; t.current = window.setTimeout(() => { held.current = true; haptic('medium'); onHold(); }, LONG_PRESS); }}
      onPointerUp={() => window.clearTimeout(t.current)}
      onPointerLeave={() => window.clearTimeout(t.current)}
      onClick={() => { if (!held.current) { haptic('light'); onTap(); } }}
      onContextMenu={(e) => { e.preventDefault(); onHold(); }}
      aria-label={`${emoji} ${n}${mine ? ', including you' : ''}`}
      className={clsx('inline-flex h-[26px] items-center gap-1 rounded-full border-2 border-[var(--c-canvas,var(--canvas))] px-2 text-[13px] font-extrabold',
        mine ? 'bg-iris/25 text-[color:var(--text)] ring-1 ring-iris' : 'bg-[var(--c-control)] text-[color:var(--text)]')}
    >
      <span>{emoji}</span>{n > 1 && <span className="text-[11px]">{n}</span>}
    </motion.button>
  );
}

/* ===================================================================== text */
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Links, @mention chips and search highlights. */
export function MessageText({ text, mentions, people, me, mine, query }: { text: string; mentions: string[]; people: Map<string, Profile>; me: string; mine: boolean; query?: string }) {
  const names = mentions.map((id) => ({ id, name: people.get(id)?.full_name })).filter((x): x is { id: string; name: string } => !!x.name)
    .sort((a, b) => b.name.length - a.name.length);
  const parts: ReactNode[] = [];
  const pattern = new RegExp([URL_RE.source, ...names.map((n) => `@${escape(n.name)}`), ...names.map((n) => `@${escape(n.name.split(/\s+/)[0])}\\b`)].join('|'), 'gi');
  let at = 0;
  let k = 0;
  for (const match of text.matchAll(pattern)) {
    const i = match.index ?? 0;
    if (i > at) parts.push(<Highlight key={k++} text={text.slice(at, i)} query={query} />);
    const s = match[0];
    if (s.startsWith('@')) {
      const who = names.find((n) => s.slice(1).toLowerCase() === n.name.toLowerCase() || s.slice(1).toLowerCase() === n.name.split(/\s+/)[0].toLowerCase());
      parts.push(
        <span key={k++} className={clsx('rounded-md px-1 font-bold', mine ? 'bg-white/20' : who?.id === me ? 'bg-iris text-white' : 'bg-[var(--c-mention)] text-iris')}>{s}</span>,
      );
    } else {
      parts.push(<a key={k++} href={s} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{s}</a>);
    }
    at = i + s.length;
  }
  if (at < text.length) parts.push(<Highlight key={k++} text={text.slice(at)} query={query} />);
  return <>{parts}</>;
}

function Highlight({ text, query }: { text: string; query?: string }) {
  const q = query?.trim();
  if (!q || q.length < 2) return <>{text}</>;
  const bits = text.split(new RegExp(`(${escape(q)})`, 'gi'));
  return <>{bits.map((b, i) => (i % 2 ? <mark key={i}>{b}</mark> : b))}</>;
}

/** What a message says in a line: for quotes, the pinned bar and the menu. */
export function previewOf(m: Pick<ChatMessage, 'body' | 'attachments' | 'deleted_at'> | null | undefined) {
  if (!m) return 'Message';
  if (m.deleted_at) return 'This message was deleted';
  if (m.body.trim()) return m.body.trim().replace(/\s+/g, ' ');
  const a = m.attachments[0];
  if (!a) return 'Message';
  if (a.kind === 'voice') return `Voice message${a.duration ? ` · ${Math.floor(a.duration / 60)}:${String(Math.round(a.duration % 60)).padStart(2, '0')}` : ''}`;
  if (a.kind === 'image') return m.attachments.length > 1 ? `${m.attachments.length} photos` : 'Photo';
  if (a.kind === 'video') return 'Video';
  return a.name || 'File';
}

function Quote({ m, people, mine, discuss, onClick }: { m: ChatMessage | null | undefined; people: Map<string, Profile>; mine: boolean; discuss?: boolean; onClick: () => void }) {
  const who = m ? people.get(m.author_id)?.full_name ?? 'Someone' : '…';
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={clsx('mb-1.5 block w-full min-w-[160px] rounded-xl border-l-[3px] px-2.5 py-1.5 text-left',
        mine ? 'border-white/80 bg-white/15' : 'border-iris bg-[var(--c-quote)]')}>
      <span className={clsx('flex items-center gap-1 text-[12px] font-extrabold', mine ? 'text-white' : 'text-iris')}>
        {discuss && <Lock className="size-3" />}{discuss ? `From the client chat · ${who}` : who}
      </span>
      <span className={clsx('line-clamp-2 text-[13px]', mine ? 'text-white/85' : 'text-[color:var(--c-muted)]')}>{previewOf(m)}</span>
    </button>
  );
}

/* ============================================================= attachments */
function ChatImage({ att, className, onClick, cover }: { att: Attachment; className?: string; onClick?: () => void; cover?: number }) {
  const url = useChatUrl(att.path);
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onClick?.(); }} className={clsx('relative block overflow-hidden bg-[var(--c-control)]', className)} aria-label={`Open ${att.name}`}>
      {url.data ? <img src={url.data} alt={att.name} loading="lazy" decoding="async" className="size-full object-cover" draggable={false} />
        : <span className="skeleton absolute inset-0 !rounded-none" />}
      {cover ? <span className="absolute inset-0 grid place-items-center bg-black/50 text-[22px] font-black text-white">+{cover}</span> : null}
    </button>
  );
}

function Album({ atts, onOpen, tight }: { atts: Attachment[]; onOpen: (i: number) => void; tight: boolean }) {
  const r = tight ? 'rounded-[16px]' : 'rounded-xl';
  if (atts.length === 1) {
    const a = atts[0];
    const ratio = a.width && a.height ? Math.min(1.6, Math.max(0.6, a.height / a.width)) : 1;
    return <div style={{ width: 'min(260px, 64vw)', aspectRatio: `1 / ${ratio}` }}><ChatImage att={a} onClick={() => onOpen(0)} className={clsx('size-full', r)} /></div>;
  }
  const shown = atts.slice(0, 4);
  return (
    <div className="grid w-[min(260px,64vw)] grid-cols-2 gap-1">
      {shown.map((a, i) => (
        <ChatImage key={a.path} att={a} onClick={() => onOpen(i)} cover={i === 3 && atts.length > 4 ? atts.length - 4 : 0}
          className={clsx('aspect-square', r, atts.length === 3 && i === 0 && 'col-span-2 !aspect-[16/10]')} />
      ))}
    </div>
  );
}

function ChatVideo({ att }: { att: Attachment }) {
  const url = useChatUrl(att.path);
  if (!url.data) return <div className="skeleton h-[180px] w-[min(260px,64vw)]" />;
  return <video src={url.data} controls playsInline preload="metadata" className="max-h-[340px] w-[min(260px,64vw)] rounded-xl bg-black" />;
}

function FileCard({ att, mine }: { att: Attachment; mine: boolean }) {
  const toast = useToast();
  const open = async () => {
    try { window.open(await chatDownloadUrl(att.path, att.name), '_blank', 'noopener'); } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  const ext = att.name.split('.').pop()?.toUpperCase().slice(0, 4) ?? 'FILE';
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); void open(); }}
      className={clsx('flex w-[min(260px,64vw)] items-center gap-3 rounded-2xl p-2.5 text-left', mine ? 'bg-white/15' : 'bg-[var(--c-quote)]')}>
      <span className={clsx('grid size-11 shrink-0 place-items-center rounded-xl', mine ? 'bg-white text-iris' : 'bg-iris text-white')}>
        {ext.length <= 4 && ext !== 'FILE' ? <span className="text-[10px] font-black">{ext}</span> : <FileText className="size-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-bold">{att.name}</span>
        <span className={clsx('block text-[12px]', mine ? 'text-white/70' : 'text-[color:var(--c-muted)]')}>{sizeLabel(att.size)}</span>
      </span>
      <Download className="size-4 shrink-0 opacity-70" />
    </button>
  );
}

/** Files still going up: local previews with a progress ring (tap Retry if it fails). */
function LocalFiles({ files }: { files: LocalFile[] }) {
  return (
    <div className="grid w-[min(260px,64vw)] grid-cols-2 gap-1">
      {files.map((f) => (
        <div key={f.key} className={clsx('relative overflow-hidden rounded-xl bg-black/20', files.length === 1 && 'col-span-2', f.kind === 'image' || f.kind === 'video' ? 'aspect-square' : 'h-14')}>
          {f.preview && f.kind === 'image' && <img src={f.preview} alt="" className="size-full object-cover" />}
          {f.kind === 'video' && <span className="absolute inset-0 grid place-items-center"><Play className="size-7 text-white" fill="white" /></span>}
          {(f.kind === 'file' || f.kind === 'voice') && <span className="flex h-full items-center gap-2 px-3 text-[13px] font-bold"><FileText className="size-4" /><span className="truncate">{f.kind === 'voice' ? 'Voice message' : f.name}</span></span>}
          {!f.done && <ProgressRing value={f.progress} onCancel={() => cancelUpload(f.key)} />}
        </div>
      ))}
    </div>
  );
}

/** Tap the ring to stop the upload (the message then offers Retry). */
function ProgressRing({ value, onCancel }: { value: number; onCancel: () => void }) {
  const c = 2 * Math.PI * 16;
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onCancel(); }} aria-label="Cancel upload" className="absolute inset-0 grid place-items-center bg-black/25">
      <svg width="44" height="44" viewBox="0 0 40 40" className="-rotate-90" aria-label={`Uploading, ${Math.round(value * 100)}%`} role="img">
        <circle cx="20" cy="20" r="16" fill="rgba(0,0,0,.45)" stroke="rgba(255,255,255,.3)" strokeWidth="3" />
        <circle cx="20" cy="20" r="16" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.04, value))} style={{ transition: 'stroke-dashoffset .2s' }} />
      </svg>
      <X className="absolute size-4 text-white" />
    </button>
  );
}

/* =========================================================== link previews */
const SPECIAL: [RegExp, string][] = [[/loom\.com$/, 'Loom'], [/(docs|drive)\.google\.com$/, 'Google Drive'], [/frame\.io$/, 'Frame.io'], [/figma\.com$/, 'Figma'], [/(youtube\.com|youtu\.be)$/, 'YouTube'], [/calendly\.com$/, 'Calendly']];

/** Domain and path only (the browser can't read other sites' titles); YouTube gets its thumbnail. */
function LinkCard({ url, mine }: { url: string; mine: boolean }) {
  const info = useMemo(() => {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, '');
      const label = SPECIAL.find(([re]) => re.test(host))?.[1];
      const yt = /youtube\.com|youtu\.be/.test(host) ? (u.searchParams.get('v') ?? (host === 'youtu.be' ? u.pathname.slice(1) : null)) : null;
      return { host, label, path: decodeURIComponent(u.pathname + u.search).replace(/\/$/, ''), yt };
    } catch { return null; }
  }, [url]);
  const [img, setImg] = useState(true);
  if (!info) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}
      className={clsx('mt-2 block overflow-hidden rounded-xl !no-underline', mine ? 'bg-white/15' : 'bg-[var(--c-quote)]')}>
      {info.yt && img && <img src={`https://i.ytimg.com/vi/${encodeURIComponent(info.yt)}/hqdefault.jpg`} alt="" onError={() => setImg(false)} className="aspect-video w-full object-cover" />}
      <span className="flex items-center gap-2 px-3 py-2">
        <Link2 className="size-4 shrink-0 opacity-70" />
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-extrabold">{info.label ?? info.host}</span>
          <span className={clsx('block truncate text-[12px]', mine ? 'text-white/70' : 'text-[color:var(--c-muted)]')}>{info.label ? info.host : ''}{info.path || ''}</span>
        </span>
      </span>
    </a>
  );
}
