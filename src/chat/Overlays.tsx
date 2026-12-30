import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Download, Plus, X } from 'lucide-react';
import { Floating } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { haptic } from './bits';
import { chatDownloadUrl, useChatUrl, type Attachment } from './data';

export const QUICK = ['❤️', '👍', '😂', '😮', '🙏', '✅'];
const MORE = ['🔥', '🎉', '👏', '💯', '😍', '🥳', '😊', '🙌', '👀', '🤔', '😅', '😢', '😡', '🤝', '💪', '⭐', '🚀', '✨', '📌', '📞', '📅', '💰', '✍️', '👌', '🙂', '😎', '🤯', '😴', '🙈', '❌'];

export interface MenuAction { key: string; label: string; icon: ReactNode; danger?: boolean; onSelect: () => void }

/** The long-press menu: the bubble lifts over a blur, reactions above it, actions below. */
export function MessageMenu({ target, mine, reacted, actions, onReact, onClose }: {
  target: HTMLElement | null; mine: boolean; reacted: string[]; actions: MenuAction[];
  onReact: (emoji: string) => void; onClose: () => void;
}) {
  const copy = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    setRect(target ? target.getBoundingClientRect() : null);
    setMore(false);
  }, [target]);
  // A copy of the real bubble, so what lifts is exactly what you pressed.
  useLayoutEffect(() => {
    if (target && rect && copy.current) copy.current.replaceChildren(target.cloneNode(true));
  }, [target, rect]);
  useEffect(() => {
    if (!target) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [target, onClose]);

  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const menuH = actions.length * 48 + 16;
  const height = rect ? Math.min(rect.height, vh * 0.4) : 0;
  const top = rect ? Math.max(76, Math.min(rect.top, vh - height - menuH - 24)) : 0;
  const side = rect ? (mine ? { right: Math.max(12, vw - rect.right) } : { left: Math.max(12, rect.left) }) : {};

  return (
    <Floating>
      <AnimatePresence>
        {target && rect && (
          <motion.div className="chat-root fixed inset-0 z-[95] !bg-transparent" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
            <div className="absolute inset-0 bg-black/45 backdrop-blur-[10px]" onClick={onClose} />
            <div className="absolute flex flex-col" style={{ top: top - 60, ...side, alignItems: mine ? 'flex-end' : 'flex-start', maxWidth: vw - 24 }}>
              <motion.div initial={{ opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 520, damping: 30 }}
                className="chat-pop mb-2 flex h-[50px] items-center gap-0.5 rounded-full px-1.5 shadow-[0_16px_40px_-12px_rgba(0,0,0,.6)]">
                {QUICK.map((e, i) => (
                  <motion.button key={e} type="button" onClick={() => onReact(e)} aria-label={`React ${e}`}
                    initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.02 * i, type: 'spring', stiffness: 600, damping: 18 }}
                    whileTap={{ scale: 1.3 }}
                    className={clsx('grid size-10 place-items-center rounded-full text-[24px]', reacted.includes(e) && 'bg-iris/30')}>{e}</motion.button>
                ))}
                <button type="button" aria-label="More reactions" onClick={() => setMore((m) => !m)} className="grid size-10 place-items-center rounded-full bg-[var(--fill-2)]"><Plus className="size-5" /></button>
              </motion.div>
              <motion.div initial={{ scale: 1 }} animate={{ scale: 1.03 }} transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                style={{ width: rect.width, maxHeight: vh * 0.4, transformOrigin: mine ? 'right center' : 'left center' }}
                className="pointer-events-none overflow-hidden rounded-[20px] shadow-[0_20px_50px_-15px_rgba(0,0,0,.7)]">
                <div ref={copy} />
              </motion.div>
              <motion.div initial={{ opacity: 0, y: -8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                className="chat-pop mt-2 w-[230px] rounded-[22px] p-1.5 shadow-[0_16px_40px_-12px_rgba(0,0,0,.6)]">
                {more ? (
                  <div className="grid grid-cols-6 gap-1 p-1">
                    {MORE.map((e) => <button key={e} type="button" onClick={() => onReact(e)} className="grid aspect-square place-items-center rounded-xl text-[22px] hover:bg-[var(--fill-2)]">{e}</button>)}
                  </div>
                ) : actions.map((a) => (
                  <button key={a.key} type="button" onClick={() => { haptic('selection'); a.onSelect(); }}
                    className={clsx('flex h-11 w-full items-center justify-between gap-3 rounded-2xl px-3 text-left text-[15px] font-semibold hover:bg-[var(--fill-2)]', a.danger && 'text-bad')}>
                    {a.label}<span className="opacity-80">{a.icon}</span>
                  </button>
                ))}
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Floating>
  );
}

/** Press and hold to confirm (fills in 900 ms, snaps back if let go early). */
export function HoldButton({ label, onConfirm, danger }: { label: string; onConfirm: () => void; danger?: boolean }) {
  const [holding, setHolding] = useState(false);
  const t = useRef<number>();
  const start = () => { setHolding(true); haptic('light'); t.current = window.setTimeout(() => { setHolding(false); haptic('success'); onConfirm(); }, 900); };
  const stop = () => { window.clearTimeout(t.current); setHolding(false); };
  return (
    <button type="button" onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === 'Enter') onConfirm(); }}
      className={clsx('relative h-14 w-full select-none overflow-hidden rounded-full font-extrabold', danger ? 'bg-bad/15 text-bad' : 'bg-iris/15 text-iris')}>
      <span className={clsx('absolute inset-y-0 left-0 rounded-full', danger ? 'bg-bad' : 'bg-iris')}
        style={{ width: holding ? '100%' : '0%', transition: holding ? 'width .9s linear' : 'width .25s cubic-bezier(.34,1.56,.64,1)' }} />
      <span className={clsx('relative', holding && 'text-white')}>{label}</span>
    </button>
  );
}

/** Double-tap: a big heart pops and scatters, then fades into the reaction pill. */
export function HeartBurst({ at, onDone }: { at: { x: number; y: number } | null; onDone: () => void }) {
  useEffect(() => {
    if (!at) return;
    const t = window.setTimeout(onDone, 900);
    return () => window.clearTimeout(t);
  }, [at, onDone]);
  return (
    <Floating>
      <AnimatePresence>
        {at && (
          <div className="pointer-events-none fixed z-[96]" style={{ left: at.x, top: at.y }}>
            <motion.span className="absolute -translate-x-1/2 -translate-y-1/2 text-[64px]"
              initial={{ scale: 0, opacity: 0 }} animate={{ scale: [0, 1.35, 1], opacity: [0, 1, 1, 0] }} transition={{ duration: 0.85, times: [0, 0.35, 0.6, 1] }}>❤️</motion.span>
            {Array.from({ length: 8 }, (_, i) => {
              const a = (i / 8) * Math.PI * 2;
              return (
                <motion.span key={i} className="absolute size-2.5 rounded-full" style={{ background: i % 2 ? '#ff5c8a' : '#7c5cff' }}
                  initial={{ x: 0, y: 0, opacity: 1, scale: 1 }} animate={{ x: Math.cos(a) * 70, y: Math.sin(a) * 70, opacity: 0, scale: 0.4 }}
                  transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1], delay: 0.12 }} />
              );
            })}
          </div>
        )}
      </AnimatePresence>
    </Floating>
  );
}

/** Photos full screen: swipe or arrow between an album's pictures, download. */
export function Lightbox({ items, index, onClose }: { items: Attachment[]; index: number; onClose: () => void }) {
  const [i, setI] = useState(index);
  const toast = useToast();
  useEffect(() => setI(index), [index, items]);
  const cur = items[i];
  const url = useChatUrl(cur?.path);
  useEffect(() => {
    if (!items.length) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setI((n) => Math.min(items.length - 1, n + 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [items, onClose]);
  const save = async () => {
    try { window.open(await chatDownloadUrl(cur.path, cur.name), '_blank', 'noopener'); } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  return (
    <Floating>
      <AnimatePresence>
        {cur && (
          <motion.div className="fixed inset-0 z-[97] flex flex-col bg-black text-white" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="flex items-center gap-2 px-3 pb-2 pt-[max(env(safe-area-inset-top),12px)]">
              <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full bg-white/10"><X className="size-5" /></button>
              <span className="flex-1 text-center text-[14px] font-bold">{items.length > 1 ? `${i + 1} of ${items.length}` : cur.name}</span>
              <button type="button" onClick={() => void save()} aria-label="Download" className="grid size-11 place-items-center rounded-full bg-white/10"><Download className="size-5" /></button>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
              <motion.img key={cur.path} src={url.data} alt={cur.name} draggable={false}
                drag={items.length > 1 ? 'x' : false} dragConstraints={{ left: 0, right: 0 }} dragElastic={0.6}
                onDragEnd={(_, info) => {
                  if (info.offset.x < -70) setI((n) => Math.min(items.length - 1, n + 1));
                  else if (info.offset.x > 70) setI((n) => Math.max(0, n - 1));
                }}
                initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: url.data ? 1 : 0, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                className="max-h-full max-w-full select-none object-contain" />
              {items.length > 1 && i > 0 && (
                <button type="button" aria-label="Previous" onClick={() => setI(i - 1)} className="absolute left-3 grid size-11 place-items-center rounded-full bg-white/10"><ChevronLeft className="size-5" /></button>
              )}
              {items.length > 1 && i < items.length - 1 && (
                <button type="button" aria-label="Next" onClick={() => setI(i + 1)} className="absolute right-3 grid size-11 place-items-center rounded-full bg-white/10"><ChevronRight className="size-5" /></button>
              )}
            </div>
            <div className="h-[max(env(safe-area-inset-bottom),16px)]" />
          </motion.div>
        )}
      </AnimatePresence>
    </Floating>
  );
}
