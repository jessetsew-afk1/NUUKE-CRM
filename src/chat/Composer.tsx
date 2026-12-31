import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { ArrowUp, ChevronLeft, CornerUpLeft, File as FileIcon, Image as ImageIcon, Lock, Mic, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { Profile } from '@/lib/types';
import { useToast } from '@/ui/toast';
import { haptic, PersonAvatar, RoleBadge } from './bits';
import { previewOf } from './Bubble';
import { readDraft, uuid, writeDraft, type ChatMember, type ChatMessage, type LocalFile } from './data';
import { useRecorder } from './Voice';

const MAX_FILE = 25 * 1024 * 1024;
const CANCEL_AT = 60;
const LOCK_AT = 100;
const fine = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export interface ComposerProps {
  draftKey: string;
  placeholder: string;
  team: boolean;
  me: string;
  members: ChatMember[];
  people: Map<string, Profile>;
  reply: ChatMessage | null;
  quote: ChatMessage | null;
  editing: ChatMessage | null;
  quick?: string[];
  /** The client's chat in the phone look (board C6). */
  look?: 'client';
  onClear: (what: 'reply' | 'quote' | 'edit') => void;
  onSend: (o: { body: string; files: LocalFile[]; mentions: string[] }) => void;
  onEdit: (m: ChatMessage, body: string, mentions: string[]) => Promise<void>;
  onTyping: () => void;
  onStopTyping: () => void;
}

/** The floating capsule: text with @mentions, photos and files, and hold-to-record voice notes. */
export function Composer(p: ComposerProps) {
  const toast = useToast();
  const [text, setText] = useState(() => readDraft(p.draftKey));
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [mention, setMention] = useState<{ q: string; at: number } | null>(null);
  const [pick, setPick] = useState(0);
  const chosen = useRef(new Set<string>());
  const box = useRef<HTMLTextAreaElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const attachBox = useRef<HTMLDivElement>(null);
  const docs = useRef<HTMLInputElement>(null);

  // Editing loads the message; leaving edit puts the draft back.
  useEffect(() => {
    if (p.editing) {
      setText(p.editing.body);
      chosen.current = new Set(p.editing.mentions);
      box.current?.focus();
    } else setText(readDraft(p.draftKey));
  }, [p.editing, p.draftKey]);
  useEffect(() => { if (p.reply || p.quote) box.current?.focus(); }, [p.reply, p.quote]);
  useEffect(() => {
    if (!attachOpen) return;
    const close = (e: PointerEvent) => { if (!attachBox.current?.contains(e.target as Node)) setAttachOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [attachOpen]);
  useEffect(() => {
    if (p.editing) return;
    const t = window.setTimeout(() => writeDraft(p.draftKey, text), 400);
    return () => window.clearTimeout(t);
  }, [text, p.draftKey, p.editing]);
  // Grow with the text (an empty box stays one line, however long the placeholder).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = '';
    if (text) el.style.height = `${Math.min(Math.max(el.scrollHeight, el.clientHeight), 144)}px`;
  }, [text]);

  const suggestions = useMemo(() => {
    if (!mention) return [];
    const q = mention.q.toLowerCase();
    return p.members.filter((m) => m.id !== p.me && (!q || m.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || m.name.toLowerCase().startsWith(q))).slice(0, 8);
  }, [mention, p.members, p.me]);

  const onChange = (v: string) => {
    setText(v);
    if (v.trim()) p.onTyping();
    const caret = box.current?.selectionStart ?? v.length;
    const before = v.slice(0, caret);
    const m = before.match(/(?:^|\s)@([\p{L}\p{N}_.'-]{0,24})$/u);
    setMention(m ? { q: m[1], at: caret - m[1].length - 1 } : null);
    setPick(0);
  };

  const insertMention = (who: ChatMember) => {
    if (!mention) return;
    const end = mention.at + 1 + mention.q.length;
    const next = `${text.slice(0, mention.at)}@${who.name} ${text.slice(end)}`;
    chosen.current.add(who.id);
    setText(next);
    setMention(null);
    haptic('selection');
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      const pos = mention.at + who.name.length + 2;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const mentionsIn = (body: string) => [...chosen.current].filter((id) => {
    const name = p.people.get(id)?.full_name;
    return !!name && (body.includes(`@${name}`) || new RegExp(`@${name.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(body));
  });

  const addFiles = async (list: FileList | File[]) => {
    const picked = [...list];
    const big = picked.filter((f) => f.size > MAX_FILE);
    if (big.length) toast({ title: big.length === 1 ? `${big[0].name} is over 25 MB` : `${big.length} files are over 25 MB`, tone: 'warning' });
    const ok = picked.filter((f) => f.size <= MAX_FILE).slice(0, Math.max(0, 10 - files.length));
    const next = await Promise.all(ok.map(async (f): Promise<LocalFile> => {
      const kind = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : 'file';
      const preview = kind === 'image' || kind === 'video' ? URL.createObjectURL(f) : undefined;
      const size = kind === 'image' && preview ? await imageSize(preview) : null;
      return { key: uuid(), file: f, name: f.name || `${kind}-${Date.now()}`, kind, preview, progress: 0, ...(size ?? {}) };
    }));
    setFiles((cur) => [...cur, ...next]);
    setAttachOpen(false);
  };

  const send = async () => {
    const body = text.trim();
    if (p.editing) {
      if (!body && !p.editing.attachments.length) return;
      try {
        await p.onEdit(p.editing, body, mentionsIn(body));
        haptic('light');
        p.onClear('edit');
      } catch (e) {
        toast({ title: (e as Error).message, tone: 'danger' });
      }
      return;
    }
    if (!body && !files.length) return;
    p.onSend({ body, files, mentions: mentionsIn(body) });
    haptic('light');
    setText('');
    setFiles([]);
    chosen.current = new Set();
    writeDraft(p.draftKey, '');
    p.onStopTyping();
    setMention(null);
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && suggestions.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % suggestions.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + suggestions.length) % suggestions.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertMention(suggestions[pick]); return; }
      if (e.key === 'Escape') { setMention(null); return; }
    }
    if (e.key === 'Escape' && p.editing) { p.onClear('edit'); return; }
    if (e.key === 'Enter' && !e.shiftKey && fine()) { e.preventDefault(); void send(); }
  };

  /* -------------------------------------------------------------- voice notes */
  const rec = useRecorder();
  const [hold, setHold] = useState<{ x: number; y: number; dx: number; dy: number; t: number } | null>(null);
  const [locked, setLocked] = useState(false);
  const held = useRef(false);
  const sendVoice = async () => {
    const r = await rec.stop();
    setLocked(false);
    setHold(null);
    if (!r) return;
    const ext = r.mime.includes('mp4') ? 'm4a' : r.mime.includes('ogg') ? 'ogg' : 'webm';
    p.onSend({ body: '', mentions: [], files: [{ key: uuid(), file: r.blob, name: `voice-${Date.now()}.${ext}`, kind: 'voice', progress: 0, duration: r.duration, waveform: r.waveform }] });
    haptic('light');
  };
  const cancelVoice = () => { held.current = false; rec.cancel(); setLocked(false); setHold(null); haptic('rigid'); };
  const micDown = async (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setHold({ x: e.clientX, y: e.clientY, dx: 0, dy: 0, t: Date.now() });
    held.current = true;
    try {
      await rec.start();
      // Let go while the microphone was still starting (or while iOS asked for permission).
      if (!held.current) { rec.cancel(); return; }
      haptic('medium');
    } catch (err) {
      setHold(null);
      toast({ title: (err as Error).name === 'NotAllowedError' ? 'Allow the microphone to send voice notes' : (err as Error).message, tone: 'warning' });
    }
  };
  const micMove = (e: React.PointerEvent) => {
    if (!hold || locked) return;
    const dx = Math.min(0, e.clientX - hold.x);
    const dy = Math.min(0, e.clientY - hold.y);
    if (dx < -CANCEL_AT) { cancelVoice(); return; }
    if (dy < -LOCK_AT) { setLocked(true); held.current = true; haptic('rigid'); return; }
    setHold({ ...hold, dx, dy });
  };
  const micUp = () => {
    held.current = false;
    if (!hold || locked) return;
    if (Date.now() - hold.t < 350) {
      rec.cancel();
      setHold(null);
      toast({ title: 'Hold to record, let go to send', tone: 'info', duration: 2200 });
      return;
    }
    void sendVoice();
  };

  const recording = rec.active || !!hold;
  const canSend = !!text.trim() || files.length > 0 || !!p.editing;
  const bar = p.editing ? { icon: <Pencil className="size-4" />, title: 'Edit message', body: previewOf(p.editing), clear: 'edit' as const }
    : p.quote ? { icon: <Lock className="size-4" />, title: `Discuss in Team · ${p.people.get(p.quote.author_id)?.full_name ?? 'Client'}`, body: previewOf(p.quote), clear: 'quote' as const }
      : p.reply ? { icon: <CornerUpLeft className="size-4" />, title: `Replying to ${p.reply.author_id === p.me ? 'yourself' : p.people.get(p.reply.author_id)?.full_name ?? 'Someone'}`, body: previewOf(p.reply), clear: 'reply' as const }
        : null;

  const client = p.look === 'client';
  const onPaste = (e: React.ClipboardEvent) => { if (e.clipboardData.files.length) { e.preventDefault(); void addFiles(e.clipboardData.files); } };
  // The round buttons: 44 px, or 34 px inside the client look's field.
  const round = client ? 'size-[34px]' : 'size-11';

  const mentionList = (
    <AnimatePresence>
      {mention && suggestions.length > 0 && (
        <motion.ul initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }}
          transition={{ type: 'spring', stiffness: 520, damping: 34 }} role="listbox" aria-label="Mention someone"
          className="chat-pop absolute inset-x-3 bottom-full z-20 mb-2 max-h-[300px] overflow-y-auto rounded-[22px] p-1.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,.6)]">
          {suggestions.map((m, i) => (
            <li key={m.id}>
              <button type="button" role="option" aria-selected={i === pick} onMouseEnter={() => setPick(i)} onClick={() => insertMention(m)}
                className={clsx('flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left', i === pick && 'bg-[var(--fill-2)]')}>
                <PersonAvatar who={m.profile} size={34} />
                <span className="min-w-0 flex-1 truncate font-bold">{m.name}</span>
                <RoleBadge badge={m.badge} />
              </button>
            </li>
          ))}
        </motion.ul>
      )}
    </AnimatePresence>
  );

  const quickRow = p.quick && !text && !files.length && !bar && !recording && (
    <div className={clsx('no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3', client ? 'mb-1 py-1' : 'mb-2')}>
      {p.quick.map((q) => (
        <motion.button key={q} type="button" whileTap={{ scale: 0.94 }} onClick={() => { haptic('light'); p.onSend({ body: q, files: [], mentions: [] }); }}
          className={clsx('h-9 shrink-0 rounded-full border px-3.5 text-[13px] font-bold',
            client ? 'border-[#26262b] bg-[#0b0b10] text-[#e8e8ee]' : 'border-[var(--hairline)] bg-[var(--c-raised)]')}>{q}</motion.button>
      ))}
    </div>
  );

  const barBlock = (
    <AnimatePresence initial={false}>
      {bar && (
        <motion.div key={bar.clear} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
          <div className={clsx('flex items-center gap-2.5', client ? 'mb-2 rounded-[20px] bg-[#16161a] py-2 pl-4 pr-2' : 'px-4 pb-1 pt-2.5')}>
            <span className="text-iris">{bar.icon}</span>
            <span className="min-w-0 flex-1 border-l-2 border-iris pl-2.5">
              <span className="block truncate text-[12px] font-extrabold text-iris">{bar.title}</span>
              <span className="block truncate text-[13px] text-[color:var(--c-muted)]">{bar.body}</span>
            </span>
            <button type="button" aria-label="Cancel" onClick={() => p.onClear(bar.clear)} className="grid size-8 place-items-center rounded-full bg-[var(--c-control)]"><X className="size-4" /></button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const filesRow = files.length > 0 && (
    <div className={clsx('no-scrollbar flex gap-2 overflow-x-auto', client ? 'mb-2' : 'px-3 pt-3')}>
      {files.map((f) => (
        <div key={f.key} className="relative size-16 shrink-0 overflow-hidden rounded-2xl bg-[var(--c-control)]">
          {f.kind === 'image' && f.preview ? <img src={f.preview} alt="" className="size-full object-cover" />
            : f.kind === 'video' && f.preview ? <video src={f.preview} muted playsInline className="size-full object-cover" />
              : <span className="grid size-full place-items-center p-1 text-center text-[10px] font-bold"><FileIcon className="mb-0.5 size-5" />{f.name.slice(-14)}</span>}
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => { if (f.preview) URL.revokeObjectURL(f.preview); setFiles((cur) => cur.filter((x) => x.key !== f.key)); }}
            className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-black/60 text-white"><X className="size-3.5" /></button>
        </div>
      ))}
    </div>
  );

  const recordingRow = (
    <div className={clsx('flex min-w-0 flex-1 items-center gap-3', client ? 'h-11' : 'h-11 pl-2')}>
      {locked ? (
        <button type="button" onClick={cancelVoice} aria-label="Delete recording" className={clsx('grid place-items-center rounded-full bg-[var(--c-control)] text-bad', client ? 'size-[34px]' : 'size-10')}><Trash2 className="size-5" /></button>
      ) : null}
      <span className="size-2.5 animate-pulse rounded-full bg-bad" />
      <span className="font-bold tabular-nums">{fmt(rec.elapsed)}</span>
      {!locked && (
        <span className="flex min-w-0 items-center gap-1 truncate text-[14px] font-semibold text-[color:var(--c-muted)]"
          style={{ opacity: 1 - Math.min(1, Math.abs(hold?.dx ?? 0) / CANCEL_AT), transform: `translateX(${(hold?.dx ?? 0) / 2}px)` }}>
          <ChevronLeft className="size-4" />Slide to cancel
        </span>
      )}
      {locked && <span className="truncate text-[14px] font-semibold text-[color:var(--c-muted)]">Recording…</span>}
    </div>
  );

  const attach = (
    <div ref={attachBox} className={clsx('relative', client && 'shrink-0')}>
      <motion.button type="button" whileTap={{ scale: 0.9 }} aria-label="Attach" aria-expanded={attachOpen} onClick={() => { setMention(null); setAttachOpen((o) => !o); }}
        className={clsx('grid size-11 shrink-0 place-items-center rounded-full', client ? 'bg-[#1c1c21] text-white' : 'bg-[var(--c-control)]')}>
        <motion.span animate={{ rotate: attachOpen ? 45 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 28 }}><Plus className="size-5" strokeWidth={2.4} /></motion.span>
      </motion.button>
      <AnimatePresence>
        {attachOpen && (
          <motion.div initial={{ opacity: 0, y: 8, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 520, damping: 32 }}
            className="chat-pop absolute bottom-full left-0 z-20 mb-2 w-[220px] origin-bottom-left rounded-[22px] p-1.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,.6)]">
            <button type="button" onClick={() => photos.current?.click()} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left font-bold hover:bg-[var(--fill-2)]"><ImageIcon className="size-5 text-iris" />Photos & videos</button>
            <button type="button" onClick={() => docs.current?.click()} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left font-bold hover:bg-[var(--fill-2)]"><FileIcon className="size-5 text-iris" />File</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  const field = (
    <label className="min-w-0 flex-1 self-center">
      <span className="sr-only">Message</span>
      <textarea ref={box} rows={1} value={text} onChange={(e) => onChange(e.target.value)} onKeyDown={onKey} onBlur={() => p.onStopTyping()}
        placeholder={p.editing ? 'Edit your message' : p.placeholder} enterKeyHint={fine() ? 'send' : 'enter'}
        className={clsx('block max-h-36 w-full resize-none bg-transparent text-[16px] leading-[1.35] outline-none placeholder:text-[color:var(--c-faint)] sm:text-[15px]',
          client ? 'py-[11px]' : 'px-1 py-2.5', text ? 'overflow-y-auto' : 'overflow-hidden')} />
    </label>
  );

  const action = (
    <AnimatePresence mode="popLayout" initial={false}>
      {canSend && !recording ? (
        <motion.button key="send" type="button" aria-label={p.editing ? 'Save' : 'Send'} onClick={() => void send()}
          initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} whileTap={{ scale: 0.88 }}
          transition={{ type: 'spring', stiffness: 600, damping: 26 }}
          className={clsx('grid shrink-0 place-items-center rounded-full bg-iris text-white shadow-[0_8px_20px_-8px_rgba(124,92,255,.9)]', round)}>
          <ArrowUp className={client ? 'size-4' : 'size-5'} strokeWidth={2.8} />
        </motion.button>
      ) : locked ? (
        <motion.button key="voice-send" type="button" aria-label="Send voice message" onClick={() => void sendVoice()}
          initial={{ scale: 0.4 }} animate={{ scale: 1 }} exit={{ scale: 0.4, opacity: 0 }}
          className={clsx('grid shrink-0 place-items-center rounded-full bg-iris text-white', round)}><ArrowUp className={client ? 'size-4' : 'size-5'} strokeWidth={2.8} /></motion.button>
      ) : (
        <motion.div key="mic" className="relative shrink-0" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }}>
          {rec.active && (
            <>
              <span className="chat-rec-ring pointer-events-none absolute inset-0 rounded-full bg-iris/30" style={{ transform: `scale(${1.8 + rec.level * 0.9})` }} />
              <motion.span initial={{ opacity: 0, y: 0 }} animate={{ opacity: 1, y: -64 + Math.max(-30, hold?.dy ?? 0) / 2 }}
                className="glass-strong pointer-events-none absolute left-1/2 top-0 grid h-14 w-10 -translate-x-1/2 place-items-center rounded-full">
                <Lock className="size-4" />
              </motion.span>
            </>
          )}
          <button type="button" aria-label="Hold to record a voice message"
            onPointerDown={(e) => void micDown(e)} onPointerMove={micMove} onPointerUp={micUp} onPointerCancel={cancelVoice}
            onContextMenu={(e) => e.preventDefault()}
            style={{ transform: rec.active ? 'scale(1.8)' : undefined, transition: 'transform .25s cubic-bezier(.34,1.56,.64,1)', touchAction: 'none', WebkitTouchCallout: 'none' }}
            className={clsx('relative grid select-none place-items-center rounded-full', round, rec.active ? 'bg-iris text-white' : client ? 'bg-[#26262b] text-white' : 'bg-[var(--c-control)]')}>
            <Mic className={client ? 'size-[18px]' : 'size-5'} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const inputs = (
    <>
      <input ref={photos} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={docs} type="file" multiple hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
    </>
  );

  // The client's chat in the phone look (board C6): a round + outside, a 44 px field holding the send or mic button,
  // which takes an iris ring while there's something to send. It sits just above the tab bar, so no safe-area padding.
  if (client) {
    return (
      <div className="relative px-3 pb-2.5 pt-1" onPaste={onPaste}>
        {mentionList}
        {quickRow}
        {barBlock}
        {filesRow}
        <div className="flex items-end gap-2">
          {!recording && attach}
          <div className={clsx('flex min-h-11 min-w-0 flex-1 items-end gap-2 rounded-[22px] bg-[#16161a] pl-4 pr-[5px] transition-shadow duration-200',
            canSend && !recording && 'shadow-[0_0_0_2px_#7c5cff]')}>
            {recording ? recordingRow : field}
            <div className="py-[5px]">{action}</div>
          </div>
        </div>
        {inputs}
      </div>
    );
  }

  return (
    <div className="relative px-3 pb-[max(env(safe-area-inset-bottom),12px)] pt-1.5" onPaste={onPaste}>
      {mentionList}

      {quickRow}

      <div className={clsx('rounded-[28px] border bg-[var(--c-composer)] shadow-[0_10px_30px_-12px_rgba(0,0,0,.45)] backdrop-blur-xl',
        p.team ? 'border-iris/50' : 'border-[var(--hairline)]')}>
        {barBlock}

        {filesRow}

        <div className="flex items-end gap-2 p-1.5">
          {recording ? recordingRow : (
            <>
              {attach}
              {field}
            </>
          )}

          {action}
        </div>
      </div>
      {inputs}
    </div>
  );
}

function imageSize(url: string) {
  return new Promise<{ width: number; height: number } | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
