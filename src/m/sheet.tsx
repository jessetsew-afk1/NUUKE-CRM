/**
 * Midnight surfaces for the production and client screens: the white bottom sheet that floats
 * off the edges, the full-screen big-type chooser, a full-screen layer, the iris switch, the
 * sliding capsule tabs and the round 44 px buttons. Shared so every screen moves the same way.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useDragControls, type DragControls, type PanInfo } from 'framer-motion';
import clsx from 'clsx';
import { ChevronLeft, X } from 'lucide-react';
import { Floating, spring } from '@/ui/kit';

/** Locks the page behind an overlay while it's open (counted, so stacked layers don't fight). */
let locks = 0;
export function useScrollLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    locks += 1;
    document.body.style.overflow = 'hidden';
    return () => { locks = Math.max(0, locks - 1); if (!locks) document.body.style.overflow = ''; };
  }, [on]);
}

function useEscape(on: boolean, close: () => void) {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!on) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') ref.current(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [on]);
}

/**
 * The white sheet: 34 px corners, 8 px off the edges, rises with a spring, drag it down to close.
 * Inside it the theme flips to light (.m-paper), so the CRM's own inputs read right on it.
 * `footer` stays pinned under the scrolling body, for the sheet's main action on short phones.
 */
export function PaperSheet({ open, onClose, children, label, className, z = 85, footer }:
  { open: boolean; onClose: () => void; children: ReactNode; label: string; className?: string; z?: number; footer?: ReactNode }) {
  useScrollLock(open);
  useEscape(open, onClose);
  const drag = useDragControls();
  const end = (_: unknown, i: PanInfo) => { if (i.offset.y > 110 || i.velocity.y > 700) onClose(); };
  return (
    <Floating>
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 flex items-end justify-center" style={{ zIndex: z }}>
            <motion.button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 cursor-default bg-black/60"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            <motion.section role="dialog" aria-modal="true" aria-label={label}
              drag="y" dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.05, bottom: 0.6 }} onDragEnd={end} dragListener={false} dragControls={drag}
              initial={{ y: '105%' }} animate={{ y: 0 }} exit={{ y: '105%' }} transition={{ type: 'spring', stiffness: 380, damping: 36 }}
              className={clsx('m-paper relative mx-2 flex max-h-[calc(100dvh-env(safe-area-inset-top)-24px)] w-full max-w-[520px] flex-col overflow-hidden rounded-[34px] bg-white text-[#0b0b10] shadow-[0_30px_80px_rgba(0,0,0,0.6)]', className)}
              style={{ marginBottom: 'max(8px, env(safe-area-inset-bottom))' }}>
              <Handle drag={drag} />
              <div className={clsx('min-h-0 flex-1 overflow-y-auto overscroll-contain px-[18px]', footer ? 'pb-2' : 'pb-[18px]')}>{children}</div>
              {footer && <div className="shrink-0 px-[18px] pb-[18px] pt-2 shadow-[0_-12px_16px_-12px_rgba(0,0,0,0.12)]">{footer}</div>}
            </motion.section>
          </div>
        )}
      </AnimatePresence>
    </Floating>
  );
}

/** The grab bar: dragging it pulls the sheet down. */
function Handle({ drag }: { drag: DragControls }) {
  return (
    <div aria-hidden onPointerDown={(e) => drag.start(e)} className="flex h-8 shrink-0 cursor-grab touch-none items-center justify-center">
      <span className="h-[5px] w-10 rounded-full bg-[#dcdce2]" />
    </div>
  );
}

/**
 * A full-screen layer over everything (tab bar included), for decks, viewers and big moments. It scrolls when its
 * content is taller than the screen (iPhone SE), so the main button is always reachable; give the content
 * column `min-h-full` rather than `h-full` so it can grow.
 */
export function Layer({ open, children, className, z = 75, onClose, label }:
  { open: boolean; children: ReactNode; className?: string; z?: number; onClose?: () => void; label: string }) {
  useScrollLock(open);
  useEscape(open && !!onClose, () => onClose?.());
  return (
    <Floating>
      <AnimatePresence>
        {open && (
          <motion.div role="dialog" aria-modal="true" aria-label={label}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}
            className={clsx('fixed inset-0 overflow-y-auto overflow-x-hidden overscroll-contain bg-black text-white', className)} style={{ zIndex: z }}>
            {/* Keeps the iPhone's clock clear when the page scrolls under it (the shell's strip is below this layer). */}
            <div aria-hidden className="pointer-events-none sticky top-0 z-30 bg-black/80 backdrop-blur-xl"
              style={{ height: 'env(safe-area-inset-top)', marginBottom: 'calc(-1 * env(safe-area-inset-top))' }} />
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </Floating>
  );
}

/** Full-screen big-type choices over blur (Move a task, filters): one thumb, no tiny targets. */
export function BigChoices<V extends string>({ open, onClose, kicker, title, options, value, onPick, foot, extra }: {
  open: boolean; onClose: () => void; kicker: string; title: ReactNode; value?: V;
  options: { v: V; label: string; icon?: ReactNode }[]; onPick: (v: V) => void; foot?: ReactNode; extra?: ReactNode;
}) {
  return (
    <Layer open={open} onClose={onClose} label={kicker} className="!bg-black/85 backdrop-blur-[20px]" z={78}>
      <div className="mx-auto flex h-full max-w-[520px] flex-col px-6" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 56px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}>
        <p className="m-word m-word-quick text-[14px] font-bold text-[#9a9aa3]">{kicker}</p>
        <p className="m-word m-word-quick mb-5 mt-0.5 line-clamp-2 text-[18px] font-extrabold" style={{ animationDelay: '.03s' }}>{title}</p>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {options.map((o, i) => (
            <button key={o.v} type="button" onClick={() => onPick(o.v)}
              className={clsx('m-word m-word-quick m-press flex w-full items-center gap-4 py-1.5 text-left font-display text-[38px] font-black leading-[1.12] tracking-[-0.045em]',
                o.v === value ? 'text-white' : 'text-[#55555d] hover:text-[#c9c9d1]')}
              style={{ animationDelay: `${0.06 + i * 0.045}s` }}>
              {o.icon}{o.label}
            </button>
          ))}
          {foot && <div className="m-word m-word-quick mt-5 text-[14px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.3s' }}>{foot}</div>}
        </div>
        {extra}
        <button type="button" aria-label="Close" onClick={onClose}
          className="m-press mx-auto mt-4 grid size-14 shrink-0 place-items-center rounded-full bg-[#1c1c21] text-white"><X className="size-5" strokeWidth={2.4} /></button>
      </div>
    </Layer>
  );
}

/** The iris switch: the knob springs across, the whole row is the target. */
export function MSwitch({ on, onChange, label, sub, className, paper }:
  { on: boolean; onChange: (v: boolean) => void; label: ReactNode; sub?: ReactNode; className?: string; paper?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)}
      className={clsx('m-press flex w-full items-center gap-3 rounded-[22px] px-4 py-3.5 text-left', paper ? 'bg-[#f2f2f5] text-[#0b0b10]' : 'bg-[var(--glass)]', className)}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold">{label}</span>
        {sub && <span className={clsx('block text-[12px]', paper ? 'text-[#6e6e76]' : 'text-2')}>{sub}</span>}
      </span>
      <span aria-hidden className={clsx('relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-300', on ? 'bg-iris' : paper ? 'bg-[#c9c9d1]' : 'bg-[#3a3a42]')}>
        <motion.span layout transition={{ type: 'spring', stiffness: 500, damping: 30 }} className="absolute top-[3px] size-[26px] rounded-full bg-white shadow"
          style={{ left: on ? 23 : 3 }} />
      </span>
    </button>
  );
}

/** Two or three choices in a capsule; a white pill slides to the chosen one. */
export function MSeg<V extends string>({ value, onChange, options, label, id, className, small }:
  { value: V; onChange: (v: V) => void; options: { v: V; label: ReactNode }[]; label: string; id: string; className?: string; small?: boolean }) {
  return (
    <div role="tablist" aria-label={label} className={clsx('relative grid rounded-full bg-[#16161a] p-[3px]', small ? 'h-9' : 'h-11', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = o.v === value;
        return (
          <button key={o.v} type="button" role="tab" aria-selected={on} onClick={() => onChange(o.v)}
            className={clsx("relative min-w-0 rounded-full px-2 font-extrabold transition-colors duration-300 after:absolute after:inset-x-0 after:content-['']",
              small ? 'text-[13px] after:-inset-y-[7px]' : 'text-[14px] after:-inset-y-[3px]', on ? 'text-[#0b0b10]' : 'text-white')}>
            {on && <motion.span layoutId={`mseg-${id}`} transition={{ type: 'spring', stiffness: 420, damping: 30 }} className="absolute inset-0 rounded-full bg-white" />}
            <span className="relative truncate">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Round 44 px buttons for the top bar of a screen. */
export function RoundButton({ label, onClick, children, className, tone = 'fill' }:
  { label: string; onClick?: () => void; children: ReactNode; className?: string; tone?: 'fill' | 'white' | 'iris' | 'glass' }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={clsx('m-press grid size-11 shrink-0 place-items-center rounded-full',
        tone === 'white' ? 'bg-white text-[#0b0b10]' : tone === 'iris' ? 'bg-iris text-white' : tone === 'glass' ? 'bg-black/40 text-white backdrop-blur-md' : 'bg-[var(--fill)] text-[color:var(--text)]', className)}>
      {children}
    </button>
  );
}

export function BackButton({ onClick, label = 'Back' }: { onClick: () => void; label?: string }) {
  return <RoundButton label={label} onClick={onClick}><ChevronLeft className="size-5" strokeWidth={2.4} /></RoundButton>;
}

/** The progress-circle icon for a task status (empty → quarter → half → three quarters → full). */
const STATUS_ICON: Record<string, [number, string, 'solid' | 'dashed']> = {
  backlog: [0, '#6e6e76', 'dashed'], todo: [0, '#c9c9d1', 'solid'], in_progress: [50, '#ff9f0a', 'solid'], review: [75, '#7c5cff', 'solid'], done: [100, '#34d3a0', 'solid'],
};
export function StatusIcon({ status, size = 18 }: { status: string; size?: number }) {
  const [pct, c, style] = STATUS_ICON[status] ?? STATUS_ICON.todo;
  const b = size >= 26 ? 3 : 2;
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, border: `${b}px ${style} ${c}` }}>
      <span className="rounded-full" style={{ width: size - b * 4, height: size - b * 4, background: `conic-gradient(${c} ${pct}%, transparent 0)` }} />
    </span>
  );
}

/** A pinned-note marker (rounded, with one sharp corner). */
export function PinMark({ n, color = '#7c5cff', size = 28, className }: { n: number | string; color?: string; size?: number; className?: string }) {
  return (
    <span className={clsx('grid place-items-center border-[3px] border-white font-extrabold text-white shadow-[0_6px_16px_rgba(0,0,0,0.35)]', className)}
      style={{ width: size, height: size, background: color, borderRadius: `${size / 2}px ${size / 2}px ${size / 2}px 4px`, fontSize: size * 0.42 }}>{n}</span>
  );
}

/** Confetti bits that burst out once around a big moment. */
export function Burst({ n = 16 }: { n?: number }) {
  return (
    <div aria-hidden className="pointer-events-none absolute left-1/2 top-[38%] size-0">
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        const r = 110 + (i % 3) * 32;
        return (
          <motion.span key={i} className="absolute size-2.5"
            style={{ borderRadius: i % 2 ? 5 : 2, background: ['#7c5cff', '#34d3a0', '#ff9a6b', '#ffd54a'][i % 4] }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
            animate={{ x: Math.cos(a) * r, y: Math.sin(a) * r, opacity: [0, 1, 1, 0], scale: 1, rotate: 180 }}
            transition={{ duration: 1.4, delay: 0.15 + i * 0.02, ease: [0.2, 0.8, 0.2, 1] }} />
        );
      })}
    </div>
  );
}

export { spring };
