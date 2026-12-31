/**
 * The NUUKE UI kit — small, glassy, springy. Every control presses in a little
 * (iOS-style) and every surface is frosted glass over the aurora.
 */
import {
  forwardRef, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes,
  type ReactNode, type RefObject, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, type HTMLMotionProps } from 'framer-motion';
import clsx from 'clsx';
import { format, isValid, parseISO } from 'date-fns';
import { CalendarDays, Check, ChevronDown, Loader2, X } from 'lucide-react';

export const spring = { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.8 };
export const softSpring = { type: 'spring' as const, stiffness: 260, damping: 30 };

/* ================================================================== Button */
type Variant = 'primary' | 'glass' | 'ghost' | 'iris' | 'danger' | 'success';
type Size = 'sm' | 'md' | 'lg' | 'xl';

interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
  children?: ReactNode;
  block?: boolean;
}

const variants: Record<Variant, string> = {
  primary: 'bg-[var(--btn)] text-[color:var(--btn-text)] shadow-[0_6px_20px_-6px_rgba(11,11,16,0.45)] hover:brightness-110',
  glass: 'glass hover:bg-[var(--glass-strong)]',
  ghost: 'hover:bg-[var(--fill)] text-[color:var(--text)]',
  iris: 'bg-iris text-white shadow-[0_8px_24px_-8px_rgba(124,92,255,0.75)] hover:brightness-110',
  danger: 'bg-bad text-white shadow-[0_8px_24px_-10px_rgba(255,69,58,0.7)] hover:brightness-105',
  success: 'bg-ok text-white shadow-[0_8px_24px_-10px_rgba(48,196,108,0.7)] hover:brightness-105',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-xl',
  md: 'h-10 px-4 text-sm gap-2 rounded-[14px]',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-2xl',
  xl: 'h-16 px-8 text-lg gap-3 rounded-[22px]',
};
// The phone look (Midnight): capsules you can touch. Pills, and at least 44 px tall from md up.
// Inside the white paper sheets (.m-paper) --btn flips to ink, so primary reads dark on white there.
const midnightSizes: Record<Size, string> = {
  sm: '[.midnight_&]:rounded-full [.midnight_&]:px-3.5 [.midnight_&]:font-bold',
  md: '[.midnight_&]:h-11 [.midnight_&]:rounded-full [.midnight_&]:px-[18px] [.midnight_&]:text-[15px] [.midnight_&]:font-bold',
  lg: '[.midnight_&]:h-[52px] [.midnight_&]:rounded-full [.midnight_&]:px-6 [.midnight_&]:text-[16px] [.midnight_&]:font-extrabold',
  xl: '[.midnight_&]:h-[58px] [.midnight_&]:rounded-full [.midnight_&]:text-[16px] [.midnight_&]:font-extrabold',
};

/** True while the phone look is on (set on <html> before React starts, see index.html and src/m/look.ts). */
export const isMidnight = () => typeof document !== 'undefined' && document.documentElement.classList.contains('midnight');
// One watcher on <html class>, so components that render differently in Midnight follow a switch of look.
const lookListeners = new Set<() => void>();
let lookWatcher: MutationObserver | null = null;
function onLookChange(cb: () => void) {
  lookListeners.add(cb);
  if (!lookWatcher && typeof MutationObserver !== 'undefined') {
    lookWatcher = new MutationObserver(() => lookListeners.forEach((f) => f()));
    lookWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
  return () => { lookListeners.delete(cb); };
}
/** isMidnight() as a hook: re-renders when the look changes. */
export const useMidnight = () => useSyncExternalStore(onLookChange, isMidnight, () => false);

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'glass', size = 'md', loading, icon, iconRight, children, className, disabled, block, ...rest },
  ref,
) {
  return (
    <motion.button
      ref={ref}
      whileTap={disabled || loading ? undefined : { scale: 0.96 }}
      transition={spring}
      disabled={disabled || loading}
      className={clsx(
        'relative inline-flex select-none items-center justify-center whitespace-nowrap font-semibold transition-[filter,background,opacity] duration-200',
        'disabled:cursor-not-allowed disabled:opacity-45',
        variants[variant], sizes[size], midnightSizes[size], block && 'w-full', className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
      {iconRight}
    </motion.button>
  );
});

export function IconButton({
  label, children, className, active, badge, ...rest
}: { label: string; children: ReactNode; active?: boolean; badge?: number | boolean } & HTMLMotionProps<'button'>) {
  return (
    <motion.button
      whileTap={{ scale: 0.9 }}
      transition={spring}
      aria-label={label}
      title={label}
      className={clsx(
        'relative grid size-10 shrink-0 place-items-center rounded-[14px] transition-colors [.midnight_&]:rounded-full',
        active ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'hover:bg-[var(--fill-2)]',
        className,
      )}
      {...rest}
    >
      {children}
      {badge ? (
        <motion.span
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={spring}
          className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-bad px-1 text-[10px] font-bold leading-[18px] text-white ring-2 ring-[var(--canvas)]"
        >
          {typeof badge === 'number' ? (badge > 99 ? '99+' : badge) : ''}
        </motion.span>
      ) : null}
    </motion.button>
  );
}

/* =================================================================== Panel */
export function Panel({
  children, className, strong, padded = true, as: Tag = 'section', ...rest
}: { children: ReactNode; className?: string; strong?: boolean; padded?: boolean; as?: 'section' | 'div' | 'article' } & React.HTMLAttributes<HTMLElement>) {
  return (
    <Tag className={clsx(strong ? 'glass-strong' : 'glass', 'rounded-[var(--radius-glass)]', padded && 'p-5', className)} {...rest}>
      {children}
    </Tag>
  );
}

export function PanelHeader({ title, sub, right, className }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={clsx('mb-4 flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h3 className="text-[15px] font-bold">{title}</h3>
        {sub && <p className="text-2 mt-0.5 text-[13px]">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

/* ================================================================== Fields */
export function Label({ children, htmlFor, hint }: { children: ReactNode; htmlFor?: string; hint?: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="label flex items-center justify-between">
      <span>{children}</span>
      {hint && <span className="text-3 font-medium">{hint}</span>}
    </label>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode; hint?: ReactNode; error?: string | null; leading?: ReactNode }>(
  function Input({ label, hint, error, leading, className, id, ...rest }, ref) {
    const auto = useId();
    const fid = id ?? auto;
    return (
      <div className={className}>
        {label && <Label htmlFor={fid} hint={hint}>{label}</Label>}
        <div className="relative">
          {leading && <span className="text-3 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2">{leading}</span>}
          <input ref={ref} id={fid} className={clsx('field', leading && 'pl-10', error && 'border-bad/60')} {...rest} />
        </div>
        {error && <p className="mt-1.5 text-xs font-medium text-bad">{error}</p>}
      </div>
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: ReactNode; hint?: ReactNode }>(
  function Textarea({ label, hint, className, id, ...rest }, ref) {
    const auto = useId();
    const fid = id ?? auto;
    return (
      <div className={className}>
        {label && <Label htmlFor={fid} hint={hint}>{label}</Label>}
        <textarea ref={ref} id={fid} className="field" {...rest} />
      </div>
    );
  },
);

/* =============================================================== DateField */
/**
 * A YYYY-MM-DD day the app's way: "Mon 4 Jan" ("4 Jan" when `short`), with the year when it isn't this one.
 * Null for no (or a bad) date.
 */
export function dayLabel(v: string | null | undefined, short = false) {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = parseISO(v);
  if (!isValid(d)) return null;
  const day = short ? 'd MMM' : 'EEE d MMM';
  return format(d, d.getFullYear() === new Date().getFullYear() ? day : `${day} yyyy`);
}

type DateFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'size' | 'placeholder'> & {
  value: string | null | undefined;
  label?: ReactNode;
  hint?: ReactNode;
  /** What it says with no date. */
  placeholder?: string;
  /**
   * field: the look's own text box (glass in classic, the dark or paper well in Midnight), next to Inputs.
   * capsule: Midnight's 48 px pill ("Mon 4 Jan", 15/800) for white sheets. paper: a PaperField-style well with
   * the label inside. bare: just the words, for a chip that draws its own box.
   */
  variant?: 'field' | 'capsule' | 'paper' | 'bare';
  size?: 'sm' | 'md';
  /** A small × that empties it (sends the same change event as clearing the native field). */
  clearable?: boolean;
};

/**
 * Picks a day. It reads "Mon 4 Jan" (or "Pick a date") in the look's own field, and the browser's own date input
 * sits invisibly over it, so a tap or click still opens the native picker on iOS, Android and computers. The value
 * stays YYYY-MM-DD and onChange gets the native input's change event, exactly as with <input type="date">.
 */
export const DateField = forwardRef<HTMLInputElement, DateFieldProps>(function DateField(
  { value, label, hint, placeholder = 'Pick a date', variant = 'field', size = 'md', clearable, className, id, disabled, onClick, ...rest },
  ref,
) {
  const auto = useId();
  const fid = id ?? auto;
  const inner = useRef<HTMLInputElement | null>(null);
  // Compact fields (a table cell) drop the weekday so the day and year fit.
  const text = dayLabel(value, size === 'sm');
  const setRef = (el: HTMLInputElement | null) => {
    inner.current = el;
    if (typeof ref === 'function') ref(el); else if (ref) ref.current = el;
  };
  // Empties the native input the way the browser would, so React sends the caller's onChange with ''.
  const clear = () => {
    const el = inner.current;
    if (!el) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const native = (
    <input ref={setRef} id={fid} type="date" value={value ?? ''} disabled={disabled} {...rest}
      onClick={(e) => {
        onClick?.(e);
        // Desktop browsers only open the calendar from their own icon: open it from anywhere on the field.
        if (!e.defaultPrevented) { try { e.currentTarget.showPicker?.(); } catch { /* it still takes typing */ } }
      }}
      className="absolute inset-0 size-full min-w-0 cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed" />
  );
  const x = clearable && text && !disabled && (
    <button type="button" aria-label="Clear the date" onClick={clear}
      className="text-3 relative z-[1] -my-1 -mr-1 grid size-6 shrink-0 place-items-center rounded-full hover:bg-[var(--fill-2)] hover:text-[color:var(--text)]">
      <X className="size-3.5" strokeWidth={2.6} />
    </button>
  );
  const words = <span className={clsx('min-w-0 flex-1 truncate', !text && 'text-3')}>{text ?? placeholder}</span>;

  if (variant === 'bare') {
    return <span className={clsx('relative inline-flex min-w-0 items-center gap-1.5', disabled && 'opacity-50', className)}>{words}{native}{x}</span>;
  }
  if (variant === 'paper') {
    return (
      <div className={clsx('relative rounded-[20px] bg-[#f4f4f7] px-4 py-2.5 transition-shadow focus-within:ring-[3px] focus-within:ring-iris', disabled && 'opacity-50', className)}>
        <label htmlFor={fid} className="flex items-baseline justify-between gap-2 text-[12px] font-bold text-[#6e6e76]"><span>{label}</span>{hint && <span className="font-semibold text-[#9a9aa3]">{hint}</span>}</label>
        <span className="mt-0.5 flex items-center gap-2 text-[16px] font-semibold text-[#0b0b10]">
          <span className={clsx('min-w-0 flex-1 truncate', !text && 'font-medium text-[#9a9aa3]')}>{text ?? placeholder}</span>
          {!x && <CalendarDays className="size-4 shrink-0 text-[#9a9aa3]" />}
        </span>
        {native}
        {x && <span className="absolute right-3 top-1/2 -translate-y-1/2">{x}</span>}
      </div>
    );
  }
  const face = variant === 'capsule' ? (
    <span className={clsx('relative flex h-12 items-center justify-center gap-2 rounded-full bg-[var(--fill)] px-3 text-[15px] font-extrabold',
      'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-iris', disabled && 'opacity-50')}>
      <span className={clsx('truncate', !text && 'text-3')}>{text ?? placeholder}</span>{native}{x}
    </span>
  ) : (
    <span className={clsx('field relative flex items-center gap-2 focus-within:!border-[color-mix(in_srgb,var(--color-iris)_55%,transparent)] focus-within:!bg-[var(--glass-strong)] focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--color-iris)_16%,transparent)]',
      '[.midnight_&]:font-semibold', size === 'sm' ? 'h-8 !py-1 text-[12px]' : 'min-h-[2.75rem]', disabled && 'opacity-50')}>
      {words}{native}{x || <CalendarDays className={clsx('text-3 shrink-0', size === 'sm' ? 'size-3.5' : 'size-4')} />}
    </span>
  );
  return (
    <div className={className}>
      {label && <Label htmlFor={fid} hint={hint}>{label}</Label>}
      {face}
    </div>
  );
});

/* ================================================================== Picker */
export interface PickerOption<V extends string = string> {
  value: V;
  label: string;
  hint?: string;
  dot?: string;
  icon?: ReactNode;
  group?: string;
}

/* ================================================================ Floating */
/**
 * Where a menu or popover should sit so nothing can cover or clip it: drawn on
 * document.body above every card and sheet, under its anchor, flipped above it
 * when there's no room below, and kept inside the screen. Follows the anchor on
 * scroll and resize.
 */
export function useFloating(anchor: RefObject<HTMLElement | null>, open: boolean, opts: { align?: 'left' | 'right' | 'center'; width?: number; gap?: number; maxHeight?: number } = {}) {
  const { align = 'left', width, gap = 8, maxHeight = 320 } = opts;
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' });
  const [above, setAbove] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth; const vh = window.innerHeight; const pad = 8;
      const w = Math.min(width ?? r.width, vw - pad * 2);
      const below = vh - r.bottom - gap - pad; const up = r.top - gap - pad;
      const flip = below < Math.min(maxHeight, 200) && up > below;
      const room = Math.max(120, Math.min(maxHeight, flip ? up : below));
      let left = align === 'right' ? r.right - w : align === 'center' ? r.left + r.width / 2 - w / 2 : r.left;
      left = Math.max(pad, Math.min(left, vw - w - pad));
      setAbove(flip);
      setStyle({
        position: 'fixed', left, zIndex: 120, maxHeight: room,
        // A menu can grow wider than its button, but never past the right edge of the screen.
        ...(width ? { width: w } : { minWidth: w, maxWidth: vw - left - pad }),
        ...(flip ? { bottom: vh - r.top + gap } : { top: r.bottom + gap }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, anchor, align, width, gap, maxHeight]);
  return { style, above };
}

/** Render on document.body, out of every card's clipping and stacking. */
export const Floating = ({ children }: { children: ReactNode }) =>
  typeof document === 'undefined' ? null : createPortal(children, document.body);

/**
 * A glass dropdown. Keyboard: ↑ ↓ to move, Enter to choose, Esc to close, or type
 * the first letters of an option.
 */
export function Picker<V extends string = string>({
  value, onChange, options, placeholder = 'Choose…', label, className, size = 'md', disabled, align = 'left', menuClassName,
}: {
  value: V | null | undefined;
  onChange: (v: V) => void;
  options: PickerOption<V>[];
  placeholder?: string;
  label?: ReactNode;
  className?: string;
  size?: 'md' | 'lg';
  disabled?: boolean;
  align?: 'left' | 'right';
  menuClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const float = useFloating(button, open, { align, maxHeight: 320 });
  const typed = useRef({ text: '', at: 0 });
  const selected = options.find((o) => o.value === value);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    const close = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!root.current?.contains(t) && !menu.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open, options, value]);
  // Keep the highlighted option in view while using the arrow keys.
  useEffect(() => { if (open) menu.current?.querySelectorAll('[role=option]')[active]?.scrollIntoView({ block: 'nearest' }); }, [active, open]);

  const choose = (o: PickerOption<V>) => { onChange(o.value); setOpen(false); };

  const onKey = (e: React.KeyboardEvent) => {
    if (!open && ['ArrowDown', 'Enter', ' '].includes(e.key)) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); const o = options[active]; if (o) choose(o); }
    else if (e.key.length === 1) {
      const now = Date.now();
      typed.current.text = now - typed.current.at > 700 ? e.key.toLowerCase() : typed.current.text + e.key.toLowerCase();
      typed.current.at = now;
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  };

  let lastGroup: string | undefined;
  return (
    <div ref={root} className={clsx('relative', className)}>
      {label && <Label htmlFor={id}>{label}</Label>}
      <button
        ref={button}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={clsx('field flex items-center gap-2 text-left disabled:opacity-50', size === 'lg' && 'h-12 text-[15px]')}
      >
        {selected?.dot && <span className="size-2.5 shrink-0 rounded-full" style={{ background: selected.dot }} />}
        {selected?.icon}
        <span className={clsx('min-w-0 flex-1 truncate', !selected && 'text-3')}>{selected?.label ?? placeholder}</span>
        <ChevronDown className={clsx('size-4 shrink-0 transition-transform duration-300', open && 'rotate-180')} />
      </button>
      <Floating>
      <AnimatePresence>
        {open && (
          <motion.ul
            ref={menu}
            role="listbox"
            style={float.style}
            initial={{ opacity: 0, y: float.above ? 6 : -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: float.above ? 6 : -6, scale: 0.97 }}
            transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
            onKeyDown={onKey}
            className={clsx(
              'glass-strong scroll-y overflow-auto overscroll-contain rounded-2xl p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,.45)]',
              float.above ? (align === 'right' ? 'origin-bottom-right' : 'origin-bottom-left') : (align === 'right' ? 'origin-top-right' : 'origin-top-left'),
              menuClassName,
            )}
          >
            {options.map((o, i) => {
              const header = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              return (
                <li key={o.value}>
                  {header && <div className="text-3 px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wider [.midnight_&]:text-[12px] [.midnight_&]:normal-case [.midnight_&]:tracking-normal">{header}</div>}
                  <button
                    type="button"
                    role="option"
                    aria-selected={o.value === value}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(o)}
                    className={clsx(
                      'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm',
                      i === active && 'bg-[var(--fill-2)]',
                    )}
                  >
                    {o.dot && <span className="size-2.5 shrink-0 rounded-full" style={{ background: o.dot }} />}
                    {o.icon}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{o.label}</span>
                      {o.hint && <span className="text-3 block truncate text-xs">{o.hint}</span>}
                    </span>
                    {o.value === value && <Check className="size-4 text-iris" />}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
      </Floating>
    </div>
  );
}

/* =============================================================== Segmented */
export function Segmented<V extends string>({
  value, onChange, options, className, size = 'md',
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: ReactNode }[];
  className?: string;
  size?: 'sm' | 'md';
}) {
  // Never wider than its space: on a phone a long row scrolls sideways inside itself (like iOS chips)
  // instead of pushing the whole page wider than the screen. The chosen tab is kept in view.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const on = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !on || el.scrollWidth <= el.clientWidth) return;
    const left = on.offsetLeft - 8, right = on.offsetLeft + on.offsetWidth + 8;
    if (left < el.scrollLeft) el.scrollTo({ left, behavior: 'smooth' });
    else if (right > el.scrollLeft + el.clientWidth) el.scrollTo({ left: right - el.clientWidth, behavior: 'smooth' });
  }, [value]);
  return (
    <div ref={row} className={clsx('fill no-scrollbar inline-flex max-w-full overflow-x-auto rounded-[14px] p-1', className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'relative shrink-0 whitespace-nowrap rounded-[11px] font-semibold transition-colors',
            size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-[13px]',
            o.value === value ? 'text-[color:var(--text)]' : 'text-2 hover:text-[color:var(--text)]',
          )}
        >
          {/* A plain pill, not a shared-layout (layoutId) one: a layout animation inside a closing
              Sheet kept the sheet mounted (invisible) on top of the page, swallowing clicks. */}
          {o.value === value && (
            <motion.span
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={spring}
              className="absolute inset-0 rounded-[11px] bg-[var(--glass-strong)] shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
            />
          )}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/* =================================================================== Chips */
export function Chip({
  active, children, onClick, dot, count, className,
}: { active?: boolean; children: ReactNode; onClick?: () => void; dot?: string; count?: number; className?: string }) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.94 }}
      transition={spring}
      onClick={onClick}
      aria-pressed={active}
      title={typeof children === 'string' && children.length > 32 ? children : undefined}
      className={clsx(
        'inline-flex h-9 max-w-full items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold transition-colors',
        active ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'fill hover:bg-[var(--fill-2)]',
        className,
      )}
    >
      {dot && <span className="size-2 shrink-0 rounded-full" style={{ background: dot }} />}
      <span className="min-w-0 max-w-[240px] truncate">{children}</span>
      {count !== undefined && (
        <span className={clsx('tabular shrink-0 rounded-full px-1.5 text-[11px]', active ? 'bg-white/20' : 'bg-[var(--fill-2)]')}>{count}</span>
      )}
    </motion.button>
  );
}

export type Tone = 'neutral' | 'info' | 'good' | 'great' | 'warn' | 'bad' | 'iris';
export const toneColor: Record<Tone, string> = {
  neutral: '#8E8AA0', info: '#0A84FF', good: '#30C46C', great: '#7C5CFF', warn: '#FF9F0A', bad: '#FF453A', iris: '#7C5CFF',
};

export function Pill({ tone = 'neutral', children, className, solid }: { tone?: Tone; children: ReactNode; className?: string; solid?: boolean }) {
  const c = toneColor[tone];
  return (
    <span
      className={clsx('inline-flex h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold', className)}
      style={solid ? { background: c, color: '#fff' } : { background: `${c}1F`, color: c }}
      title={typeof children === 'string' && children.length > 32 ? children : undefined}
    >
      {!solid && <span className="size-1.5 shrink-0 rounded-full" style={{ background: c }} />}
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/* =================================================================== Sheet */
let openSheets = 0;
function lockScroll() {
  openSheets += 1;
  document.body.style.overflow = 'hidden';
  return () => {
    openSheets = Math.max(0, openSheets - 1);
    if (openSheets === 0) document.body.style.overflow = '';
  };
}

/**
 * A modal that is a centred card on desktop and a bottom sheet on phones. Pass
 * `layoutId` to have it grow out of the element that opened it (iOS App Store style).
 */
export function Sheet({
  open, onClose, children, title, width = 560, layoutId, footer, className, z = 80, label,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: ReactNode;
  width?: number;
  layoutId?: string;
  footer?: ReactNode;
  className?: string;
  /** Stacking order; raise it for something that opens over other sheets (a confirm). */
  z?: number;
  /** The dialog's accessible name when the title isn't plain text. */
  label?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const unlock = lockScroll();
    return () => { document.removeEventListener('keydown', onKey); unlock(); };
  }, [open, onClose]);

  // The phone look (Midnight) uses its white paper sheet: 8 px off the edges, 34 px corners, light inside.
  const midnight = isMidnight();
  // On document.body, so a sheet opened from inside a card covers the whole screen, not just that card.
  return (
    <Floating>
    <AnimatePresence>
      {open && (
        <div className={clsx('fixed inset-0 flex items-end justify-center', !midnight && 'sm:items-center sm:p-6')} style={{ zIndex: z }}>
          <motion.div
            className={midnight ? 'absolute inset-0 bg-black/60' : 'absolute inset-0 bg-[var(--scrim)] backdrop-blur-[6px]'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            layoutId={layoutId}
            role="dialog"
            aria-modal="true"
            aria-label={label ?? (typeof title === 'string' ? title : undefined)}
            initial={layoutId ? undefined : midnight ? { y: '105%' } : { y: 40, opacity: 0, scale: 0.98 }}
            animate={layoutId ? undefined : midnight ? { y: 0 } : { y: 0, opacity: 1, scale: 1 }}
            exit={layoutId ? undefined : midnight ? { y: '105%' } : { y: 30, opacity: 0, scale: 0.98 }}
            transition={midnight ? { type: 'spring', stiffness: 380, damping: 36 } : softSpring}
            style={midnight ? { maxWidth: Math.min(width, 520), marginBottom: 'max(8px, env(safe-area-inset-bottom))' } : { maxWidth: width }}
            className={clsx(
              midnight
                ? 'm-paper relative mx-2 flex max-h-[calc(100dvh-env(safe-area-inset-top)-24px)] w-full flex-col overflow-hidden rounded-[34px] bg-white text-[#0b0b10] shadow-[0_30px_80px_rgba(0,0,0,0.6)]'
                : 'glass-strong relative flex max-h-[min(92dvh,calc(100dvh-env(safe-area-inset-top)-1rem))] w-full flex-col overflow-hidden rounded-t-[30px] pb-[env(safe-area-inset-bottom)] sm:rounded-[30px] sm:pb-0',
              className,
            )}
          >
            <div className={midnight ? 'mx-auto mt-2.5 h-[5px] w-10 shrink-0 rounded-full bg-[#dcdce2]' : 'mx-auto mt-2 h-1.5 w-10 rounded-full bg-[var(--fill-2)] sm:hidden'} />
            {title && (
              <div className={clsx('flex items-center justify-between gap-3 pb-2', midnight ? 'px-[18px] pt-3' : 'px-6 pt-5')}>
                <h2 className={midnight ? 'm-display text-[26px]' : 'text-lg font-extrabold'}>{title}</h2>
                <IconButton label="Close" onClick={onClose} className="-mr-2"><X className="size-5" /></IconButton>
              </div>
            )}
            <div className={clsx('scroll-y min-h-0 flex-1 pt-2', midnight ? 'px-[18px] pb-[18px]' : 'px-6 pb-6')}>{children}</div>
            {footer && <div className={clsx('hairline flex items-center justify-end gap-2 border-t py-4', midnight ? 'px-[18px]' : 'px-6')}>{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
    </Floating>
  );
}

/* ================================================================ Progress */
export function ProgressBar({
  value, max = 100, className, height = 10, tone, glow = true,
}: { value: number; max?: number; className?: string; height?: number; tone?: string; glow?: boolean }) {
  const p = Math.max(0, Math.min(1, max ? value / max : 0));
  const done = p >= 1;
  return (
    <div className={clsx('fill relative overflow-hidden rounded-full', className)} style={{ height }}>
      <motion.div
        className={clsx('absolute inset-y-0 left-0 rounded-full', glow && 'sheen')}
        initial={false}
        animate={{ width: `${p * 100}%` }}
        transition={softSpring}
        style={{
          background: tone ?? (done ? 'linear-gradient(90deg,#30C46C,#34D3A0)' : 'linear-gradient(90deg,#7C5CFF,#5AB8FF)'),
          boxShadow: glow ? `0 0 16px ${done ? 'rgba(48,196,108,.55)' : 'rgba(124,92,255,.55)'}` : undefined,
        }}
      />
    </div>
  );
}

export function Ring({
  value, max = 100, size = 120, stroke = 12, children, color,
}: { value: number; max?: number; size?: number; stroke?: number; children?: ReactNode; color?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, max ? value / max : 0));
  const gid = useId().replace(/:/g, '');
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id={`ring-${gid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={color ?? '#7C5CFF'} />
            <stop offset="1" stopColor={color ?? '#5AB8FF'} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--fill-2)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#ring-${gid})`} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - p) }}
          transition={softSpring}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/* ==================================================================== Misc */
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx('size-5 animate-spin text-iris', className)} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('skeleton', className)} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="fill-2 inline-grid min-w-[20px] place-items-center rounded-md px-1.5 font-mono text-[11px] font-semibold leading-5">
      {children}
    </kbd>
  );
}

export function Stat({
  label, value, sub, icon, accent, className,
}: { label: ReactNode; value: ReactNode; sub?: ReactNode; icon?: ReactNode; accent?: string; className?: string }) {
  return (
    <Panel className={clsx('relative overflow-hidden', className)}>
      {accent && <div className="absolute -right-8 -top-8 size-28 rounded-full opacity-25 blur-2xl [.midnight_&]:hidden" style={{ background: accent }} />}
      <div className="text-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide [.midnight_&]:font-extrabold [.midnight_&]:normal-case [.midnight_&]:tracking-normal">
        {icon && <span className="grid size-7 place-items-center rounded-xl" style={{ background: `${accent ?? '#7C5CFF'}22`, color: accent ?? '#7C5CFF' }}>{icon}</span>}
        {label}
      </div>
      <div className="tabular mt-3 font-display text-[30px] font-extrabold leading-none tracking-tight">{value}</div>
      {sub && <div className="text-2 mt-2 text-[13px]">{sub}</div>}
    </Panel>
  );
}

export function PageHeader({
  title, sub, right, eyebrow,
}: { title: ReactNode; sub?: ReactNode; right?: ReactNode; eyebrow?: ReactNode }) {
  // The phone look: the big Archivo title the Midnight screens use (as BigTitle in src/m/ui.tsx), with a
  // sentence-case grey kicker instead of the iris uppercase eyebrow. Actions sit on the right.
  const midnight = useMidnight();
  if (midnight) {
    return (
      <div className="mb-5 mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-3 px-1">
        <div className="min-w-0 max-w-full">
          {eyebrow && <div className="mb-1.5 text-[14px] font-bold text-[#9a9aa3]">{eyebrow}</div>}
          <h1 className="m-display break-words text-[40px] sm:text-[44px]">{title}</h1>
          {sub && <p className="text-2 mt-2 max-w-2xl text-[14px] font-semibold leading-snug">{sub}</p>}
        </div>
        {right && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{right}</div>}
      </div>
    );
  }
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-[12px] font-bold uppercase tracking-[0.14em] text-iris">{eyebrow}</div>}
        <h1 className="text-[30px] font-extrabold leading-tight sm:text-[34px]">{title}</h1>
        {sub && <p className="text-2 mt-1 max-w-2xl text-[14px]">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

export function Empty({ title, body, art, action }: { title: ReactNode; body?: ReactNode; art?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {art}
      <h3 className="mt-4 text-lg font-extrabold">{title}</h3>
      {body && <p className="text-2 mt-1 max-w-sm text-sm">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-3 text-sm font-medium">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={clsx('relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors duration-300', checked ? 'bg-ok [.midnight_&]:bg-iris' : 'bg-[var(--fill-2)]')}
      >
        <motion.span
          layout
          transition={spring}
          className="absolute top-[3px] size-6 rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.25)]"
          style={{ left: checked ? 23 : 3 }}
        />
      </button>
      {label}
    </label>
  );
}

export function useClickOutside<T extends HTMLElement>(onOutside: () => void, active = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onOutside(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onOutside, active]);
  return ref;
}

export type { ButtonHTMLAttributes };
