/**
 * Midnight building blocks shared by the new screens: the big title, countdown rings,
 * hold-to-confirm, capsule chips and section headings. They read the theme's CSS variables,
 * so they look right in the classic CRM too.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import clsx from 'clsx';

/**
 * A screen's title. On a phone in Midnight it is 42 px, the size of every page title in the designs;
 * `hero` is the bigger 46 px one the day screens (Today, the day plan) open with. `subRight` sits at the end
 * of the subtitle line instead of beside the title, for titles that can be long ("Wednesday").
 */
export function BigTitle({ children, sub, right, subRight, className, hero }:
  { children: ReactNode; sub?: ReactNode; right?: ReactNode; subRight?: ReactNode; className?: string; hero?: boolean }) {
  return (
    <div className={clsx('mb-3 mt-1 flex items-end justify-between gap-3 px-1', className)}>
      <div className="min-w-0 flex-1">
        <h1 className={clsx('m-display text-[40px] sm:text-[44px]', hero ? 'max-sm:in-[.midnight]:text-[46px] in-[.midnight]:tracking-[-0.05em]' : 'max-sm:in-[.midnight]:text-[42px]')}>{children}</h1>
        {subRight ? (
          <div className="mt-1.5 flex items-center justify-between gap-3">
            <p className="text-2 min-w-0 truncate text-[14px] font-semibold">{sub}</p>
            <div className="flex shrink-0 items-center gap-2">{subRight}</div>
          </div>
        ) : sub && <p className="text-2 mt-1.5 text-[14px] font-semibold">{sub}</p>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2 pb-1">{right}</div>}
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <h2 className="mx-1 mb-2.5 mt-6 flex items-baseline justify-between gap-3 font-sans text-[16px] font-extrabold tracking-normal in-[.midnight]:text-[17px]">
      <span>{children}</span>{right && <span className="text-2 text-[13px] font-semibold">{right}</span>}
    </h2>
  );
}

/**
 * Pauses an element's long-running CSS animation (a glow, a pulsing dot) while it is scrolled out of view.
 * Use the returned ref on the animated element.
 */
export function useOffscreenPause<T extends Element>() {
  const io = useRef<IntersectionObserver | null>(null);
  return useCallback((el: T | null) => {
    io.current?.disconnect();
    io.current = null;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    io.current = new IntersectionObserver(([e]) => { if (e.isIntersecting) el.removeAttribute('data-offscreen'); else el.setAttribute('data-offscreen', ''); });
    io.current.observe(el);
  }, []);
}

/** On a phone, a sideways row fades out at its edges instead of slicing a chip in half. */
export const FADE_X = 'max-sm:[mask-image:linear-gradient(to_right,transparent,#000_16px,#000_calc(100%-24px),transparent)]';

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
    // The 4 px of padding above and below (cancelled by the margin) leaves room for each chip's 44 px hit area.
    <div role="tablist" aria-label={label} className={clsx('no-scrollbar relative -mx-4 -my-1 flex gap-1.5 overflow-x-auto py-1 pl-4 pr-6 sm:mx-0 sm:pl-0 sm:pr-0', FADE_X)}>
      {options.map((o) => {
        const on = o.v === value;
        return (
          <button key={o.v} type="button" role="tab" aria-selected={on} onClick={() => onChange(o.v)}
            className={clsx("m-press relative flex h-[38px] flex-none items-center gap-1.5 rounded-full px-3.5 text-[14px] font-bold after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']", on ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'glass')}>
            {o.label}{o.n != null && <span className="text-[12px] opacity-60">{o.n}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Hold to confirm: the button fills while held and fires once full, so nothing big happens by a stray tap.
 * Keyboard: hold Space or Enter. `fill` swaps the colour that fills while held (the alarm fills mint);
 * `holding` is the label shown while it fills ("Keep holding…").
 */
export function HoldButton({ onDone, children, ms = 900, tone = 'ink', disabled, busy, className, hint, fill, fillInk, holding, buttonClassName }:
  { onDone: () => void; children: ReactNode; ms?: number; tone?: 'ink' | 'white' | 'iris' | 'red' | 'dark'; disabled?: boolean; busy?: boolean; className?: string; hint?: ReactNode;
    fill?: string; fillInk?: string; holding?: ReactNode; buttonClassName?: string }) {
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
    // The raised dark capsule on black (the sales Today board's "hold" row), filling iris.
    dark: 'bg-[#1c1c21] text-white',
  }[tone];
  // On the white button the fill is solid iris, and the label is white wherever the fill has reached it.
  const fillColor = fill ?? (tone === 'iris' || tone === 'red' ? 'rgba(255,255,255,.28)' : tone === 'white' || tone === 'dark' ? '#7c5cff' : 'color-mix(in srgb, var(--color-iris) 55%, transparent)');
  // The label over the fill: white over iris, or the ink the caller gives for its own fill (dark on mint).
  const overInk = fillInk ?? 'white';
  const label = busy ? 'Working…' : p > 0 && holding ? holding : children;
  return (
    <div className={className}>
      <button type="button" disabled={disabled || busy}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); go(); }}
        onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
        onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); go(); } }}
        onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stop(); }}
        onContextMenu={(e) => e.preventDefault()}
        className={clsx('relative flex h-[58px] w-full select-none items-center justify-center overflow-hidden rounded-[29px] text-[16px] font-extrabold disabled:opacity-45', look, buttonClassName)}
        style={{ touchAction: 'none', WebkitTouchCallout: 'none' }}>
        <motion.span aria-hidden className="absolute inset-y-0 left-0" style={{ width: `${p * 100}%`, background: fillColor }} />
        <span className="relative">{label}</span>
        {tone === 'white' && p > 0 && (
          <span aria-hidden className="absolute inset-0 flex items-center justify-center" style={{ color: overInk, clipPath: `inset(0 ${100 - p * 100}% 0 0)` }}>{label}</span>
        )}
      </button>
      {hint && <p className="text-3 mt-2 text-center text-[12px] font-semibold in-[.midnight]:text-[13px] in-[.midnight]:font-normal in-[.midnight]:text-[#9a9aa3]">{hint}</p>}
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

/**
 * A round initial avatar in a person's colour. Midnight uses the designs' pastels, which keep the dark letter
 * readable; the classic look keeps its brighter hues.
 */
const HUES = ['#ffd54a', '#7c5cff', '#34d3a0', '#5ab8ff', '#ff9a6b', '#ff6b9a'];
const PASTELS = ['#ffd54a', '#b9a8ff', '#a8f0d6', '#9fd6ff', '#ffc6a8', '#f7b3c8'];
/** Each pastel's deep partner, for a tag in that person's colour on black (the chat's role tags). */
const DEEPS = ['#2a2208', '#1f1840', '#0d2a20', '#0f2a3d', '#3a2014', '#3a1626'];
const hueOf = (n: string) => [...n].reduce((s, c) => s + c.charCodeAt(0), 0) % HUES.length;
/**
 * A person's Midnight colours: the pastel their initial wears, and a deep tint of it. `tone` picks one of the six
 * on purpose (a screen that shows a few people side by side gives each their own), else the name decides.
 */
export function pastelOf(name: string, tone?: number) {
  const k = tone != null ? tone % PASTELS.length : hueOf(name.trim() || '?');
  return { pastel: PASTELS[k], deep: DEEPS[k] };
}
export function Initial({ name, size = 40, className, tone }: { name: string; size?: number; className?: string; tone?: number }) {
  const n = name.trim() || '?';
  const k = tone != null ? tone % HUES.length : hueOf(n);
  return (
    <span className={clsx('grid shrink-0 place-items-center rounded-full bg-[var(--hue)] font-display font-black text-[#111] in-[.midnight]:bg-[var(--pastel)]', className)}
      style={{ width: size, height: size, fontSize: size * 0.4, '--hue': HUES[k], '--pastel': PASTELS[k] } as CSSProperties}>{n[0].toUpperCase()}</span>
  );
}
