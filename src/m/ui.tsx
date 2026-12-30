/**
 * Midnight building blocks shared by the new screens: the big title, countdown rings,
 * hold-to-confirm, capsule chips and section headings. They read the theme's CSS variables,
 * so they look right in the classic CRM too.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import clsx from 'clsx';

export function BigTitle({ children, sub, right, className }: { children: ReactNode; sub?: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={clsx('mb-3 mt-1 flex items-end justify-between gap-3 px-1', className)}>
      <div className="min-w-0">
        <h1 className="m-display text-[40px] sm:text-[44px]">{children}</h1>
        {sub && <p className="text-2 mt-1.5 text-[14px] font-semibold">{sub}</p>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2 pb-1">{right}</div>}
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <h2 className="mx-1 mb-2.5 mt-6 flex items-baseline justify-between gap-3 font-sans text-[16px] font-extrabold tracking-normal">
      <span>{children}</span>{right && <span className="text-2 text-[13px] font-semibold">{right}</span>}
    </h2>
  );
}

/** A conic countdown ring with something in the middle. `share` is the part of the clock left (0–1). */
export function Ring({ share, color, size = 46, thick = 5, track = 'var(--fill-2)', hole = 'var(--glass)', children }:
  { share: number; color: string; size?: number; thick?: number; track?: string; hole?: string; children?: ReactNode }) {
  const pct = Math.max(0.03, Math.min(1, share)) * 100;
  return (
    <span aria-hidden className="relative grid shrink-0 place-items-center rounded-full"
      style={{ width: size, height: size, background: `conic-gradient(${color} ${pct}%, ${track} 0)` }}>
      <span className="grid place-items-center rounded-full text-center" style={{ width: size - thick * 2, height: size - thick * 2, background: hole }}>{children}</span>
    </span>
  );
}

/** Capsule filter chips that scroll sideways on a phone. */
export function Chips<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: { v: V; label: string; n?: number }[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      {options.map((o) => {
        const on = o.v === value;
        return (
          <button key={o.v} type="button" role="tab" aria-selected={on} onClick={() => onChange(o.v)}
            className={clsx('m-press flex h-[38px] flex-none items-center gap-1.5 rounded-full px-3.5 text-[14px] font-bold', on ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'glass')}>
            {o.label}{o.n != null && <span className="text-[12px] opacity-60">{o.n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Hold to confirm: the button fills while held and fires once full, so nothing big happens by a stray tap.
 * Keyboard: hold Space or Enter.
 */
export function HoldButton({ onDone, children, ms = 900, tone = 'ink', disabled, busy, className, hint }:
  { onDone: () => void; children: ReactNode; ms?: number; tone?: 'ink' | 'white' | 'iris' | 'red'; disabled?: boolean; busy?: boolean; className?: string; hint?: ReactNode }) {
  const [p, setP] = useState(0);
  const raf = useRef(0);
  const start = useRef(0);
  const fired = useRef(false);
  const stop = () => { cancelAnimationFrame(raf.current); if (!fired.current) setP(0); };
  const go = () => {
    if (disabled || busy) return;
    fired.current = false;
    start.current = performance.now();
    const step = (t: number) => {
      const v = Math.min(1, (t - start.current) / ms);
      setP(v);
      if (v >= 1) { fired.current = true; navigator.vibrate?.(18); onDone(); window.setTimeout(() => setP(0), 400); return; }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const look = {
    ink: 'bg-[var(--btn)] text-[color:var(--btn-text)]',
    white: 'bg-white text-[#0b0b10]',
    iris: 'bg-iris text-white',
    red: 'bg-bad text-white',
  }[tone];
  const fillColor = tone === 'iris' || tone === 'red' ? 'rgba(255,255,255,.28)' : tone === 'white' ? 'rgba(124,92,255,.35)' : 'color-mix(in srgb, var(--color-iris) 55%, transparent)';
  return (
    <div className={className}>
      <button type="button" disabled={disabled || busy}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); go(); }}
        onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
        onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); go(); } }}
        onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stop(); }}
        onContextMenu={(e) => e.preventDefault()}
        className={clsx('relative flex h-[58px] w-full select-none items-center justify-center overflow-hidden rounded-[29px] text-[16px] font-extrabold disabled:opacity-45', look)}
        style={{ touchAction: 'none', WebkitTouchCallout: 'none' }}>
        <motion.span aria-hidden className="absolute inset-y-0 left-0" style={{ width: `${p * 100}%`, background: fillColor }} />
        <span className="relative">{busy ? 'Working…' : children}</span>
      </button>
      {hint && <p className="text-3 mt-2 text-center text-[12px] font-semibold">{hint}</p>}
    </div>
  );
}

/** Pill for P1 / P2 and other short labels. */
export function Tag({ children, bg, ink, className }: { children: ReactNode; bg: string; ink: string; className?: string }) {
  return <span className={clsx('inline-flex h-5 flex-none items-center rounded-full px-[7px] text-[10px] font-black', className)} style={{ background: bg, color: ink }}>{children}</span>;
}

const PATHS = {
  book: 'M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19',
  film: 'M4 8h16v11H4zM4 8l2.5-4M10 8l2.5-4M16 8l2.5-4',
  phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
};
export function DeptIcon({ kind, size = 17, className }: { kind: keyof typeof PATHS; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d={PATHS[kind]} />
    </svg>
  );
}

/** A round initial avatar in a person's colour. */
const HUES = ['#ffd54a', '#7c5cff', '#34d3a0', '#5ab8ff', '#ff9a6b', '#ff6b9a'];
export function Initial({ name, size = 40, className }: { name: string; size?: number; className?: string }) {
  const n = name.trim() || '?';
  const hue = HUES[[...n].reduce((s, c) => s + c.charCodeAt(0), 0) % HUES.length];
  return (
    <span className={clsx('grid shrink-0 place-items-center rounded-full font-display font-black text-[#111]', className)}
      style={{ width: size, height: size, background: hue, fontSize: size * 0.4 }}>{n[0].toUpperCase()}</span>
  );
}
