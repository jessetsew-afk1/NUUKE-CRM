import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Check, CircleCheck, CircleX, Info, PartyPopper, X } from 'lucide-react';
import clsx from 'clsx';

type ToastTone = 'info' | 'success' | 'warning' | 'danger' | 'celebrate';
export interface ToastInput {
  title: string;
  body?: string | null;
  tone?: ToastTone;
  icon?: ReactNode;
  action?: { label: string; onClick: () => void };
  /** Tapping the banner itself (not a swipe) does this, then dismisses it: e.g. open what it's about. */
  onTap?: () => void;
  duration?: number;
}
interface ToastItem extends ToastInput { id: number }

const Ctx = createContext<(t: ToastInput) => void>(() => {});
export const useToast = () => useContext(Ctx);

const ICON: Record<ToastTone, ReactNode> = {
  info: <Info className="size-5 text-info" />,
  success: <CircleCheck className="size-5 text-ok" />,
  warning: <AlertTriangle className="size-5 text-warn" />,
  danger: <CircleX className="size-5 text-bad" />,
  celebrate: <PartyPopper className="size-5 text-iris" />,
};

const DOT: Record<ToastTone, [string, ReactNode]> = {
  info: ['#7c5cff', <Info key="i" className="size-3.5" strokeWidth={3} />],
  success: ['#34d3a0', <Check key="s" className="size-3.5" strokeWidth={3.4} />],
  warning: ['#ff9f0a', <AlertTriangle key="w" className="size-3" strokeWidth={3} />],
  danger: ['#ff453a', <X key="d" className="size-3.5" strokeWidth={3.4} />],
  celebrate: ['#7c5cff', <PartyPopper key="c" className="size-3" strokeWidth={2.6} />],
};
function Dot({ tone }: { tone: ToastTone }) {
  const [bg, icon] = DOT[tone];
  return <span className="grid size-[22px] shrink-0 place-items-center rounded-full text-white" style={{ background: bg }}>{icon}</span>;
}

/** iOS-style banners that drop in from the top. Swipe up to dismiss. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback((t: ToastInput) => {
    const id = ++seq.current;
    setItems((xs) => [{ ...t, id }, ...xs].slice(0, 3));
    window.setTimeout(() => dismiss(id), t.duration ?? (t.tone === 'danger' ? 7000 : 4500));
  }, [dismiss]);
  const value = useMemo(() => push, [push]);
  // A swipe up to dismiss ends in a click too: only a press that didn't drag counts as a tap.
  const dragged = useRef(false);
  // The phone look (Midnight) uses the white capsule from its designs.
  const midnight = typeof document !== 'undefined' && document.documentElement.classList.contains('midnight');

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[100] flex flex-col items-center gap-2 px-3">
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={midnight ? { y: -30, opacity: 0, scale: 0.9 } : { y: -80, opacity: 0, scale: 0.9 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: -60, opacity: 0, scale: 0.92 }}
              transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              drag="y"
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.6, bottom: 0.1 }}
              onPointerDown={() => { dragged.current = false; }}
              onDragStart={() => { dragged.current = true; }}
              onDragEnd={(_, info) => { if (info.offset.y < -30) dismiss(t.id); }}
              onClick={t.onTap ? (e) => {
                if (dragged.current || (e.target as Element).closest('[data-toast-action]')) return;
                t.onTap!();
                dismiss(t.id);
              } : undefined}
              className={clsx(midnight
                ? clsx('pointer-events-auto flex max-w-[min(420px,calc(100vw-32px))] cursor-grab items-center gap-2.5 bg-white py-2 pl-3.5 text-[#0b0b10] shadow-[0_14px_34px_rgba(0,0,0,0.5)] active:cursor-grabbing',
                  t.body ? 'rounded-[24px]' : 'min-h-[46px] rounded-full', t.action ? 'pr-2' : 'pr-4')
                : 'glass-strong pointer-events-auto flex w-full max-w-[420px] cursor-grab items-start gap-3 rounded-[22px] px-4 py-3 active:cursor-grabbing',
                t.onTap && '!cursor-pointer')}
              role="status"
            >
              {midnight ? <Dot tone={t.tone ?? 'info'} /> : <div className="mt-0.5 shrink-0">{t.icon ?? ICON[t.tone ?? 'info']}</div>}
              {/* Tappable: the words are a button too, so it can be reached and opened from the keyboard. */}
              {(() => {
                const words = (
                  <>
                    <span className={clsx('block', midnight ? 'text-[14px] font-bold leading-tight' : 'text-[14px] font-bold leading-snug')}>{t.title}</span>
                    {t.body && <span className={clsx('block', midnight ? 'mt-0.5 text-[13px] leading-tight text-[#6e6e76]' : 'text-2 mt-0.5 text-[13px] leading-snug')}>{t.body}</span>}
                  </>
                );
                return t.onTap
                  ? <button type="button" className="min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-iris">{words}</button>
                  : <div className="min-w-0 flex-1">{words}</div>;
              })()}
              {t.action && (
                <button
                  type="button"
                  data-toast-action
                  onClick={() => { t.action!.onClick(); dismiss(t.id); }}
                  className={midnight
                    ? 'h-[34px] shrink-0 rounded-full bg-[#efeaff] px-3.5 text-[13px] font-extrabold text-[#4b2fd6]'
                    : 'shrink-0 rounded-xl bg-[var(--btn)] px-3 py-1.5 text-xs font-bold text-[color:var(--btn-text)]'}
                >
                  {t.action.label}
                </button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}
