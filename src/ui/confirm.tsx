/**
 * "Are you sure?" in the app's own look, in place of the browser's grey window.confirm box.
 *   const confirm = useConfirm();
 *   if (await confirm({ title: 'Delete this entry?', confirm: 'Delete', danger: true })) remove();
 * It answers true for the main button and false for Cancel, Escape, a tap outside or a drag down.
 * Midnight: the white paper sheet with a black main capsule (red when it deletes or ends something) over a
 * grey Cancel. Classic: the kit sheet, a centred glass card on a computer, Cancel and the main button at the foot.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Button, Sheet, useMidnight } from '@/ui/kit';
import { PaperSheet } from '@/m/sheet';

export interface ConfirmOptions {
  /** The question, in sentence case: "Delete this entry?" */
  title: string;
  /** What happens, if it needs saying: "This can't be undone." */
  body?: ReactNode;
  /** The main button. Defaults to "OK". */
  confirm?: string;
  /** Defaults to "Cancel". */
  cancel?: string;
  /** Deletes, removes or ends something: the main button is red. */
  danger?: boolean;
}
type Ask = (o: ConfirmOptions) => Promise<boolean>;

// Without the provider (a test, a page outside the app) it still asks, the plain way.
const fallback: Ask = async (o) => window.confirm([o.title, typeof o.body === 'string' ? o.body : ''].filter(Boolean).join('\n\n'));
const Ctx = createContext<Ask>(fallback);
export const useConfirm = () => useContext(Ctx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<ConfirmOptions | null>(null);
  const [open, setOpen] = useState(false);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const back = useRef<HTMLElement | null>(null);

  const answer = useCallback((v: boolean) => {
    const r = resolver.current;
    resolver.current = null;
    setOpen(false);
    r?.(v);
    // Back to whatever was focused before it opened (the button that asked).
    const el = back.current;
    back.current = null;
    if (el?.isConnected) window.setTimeout(() => el.focus({ preventScroll: true }), 0);
  }, []);

  const confirm = useCallback<Ask>((o) => new Promise<boolean>((resolve) => {
    resolver.current?.(false); // a second question replaces the first, which counts as cancelled
    resolver.current = resolve;
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsk(o);
    setOpen(true);
  }), []);

  // Escape answers this, not the sheet underneath it: caught first, on the way down, and stopped there.
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); answer(false); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [open, answer]);
  // Never leave a caller waiting if the app goes away mid-question.
  useEffect(() => () => resolver.current?.(false), []);

  const value = useMemo(() => confirm, [confirm]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <ConfirmDialog ask={ask} open={open} onAnswer={answer} />
    </Ctx.Provider>
  );
}

function ConfirmDialog({ ask, open, onAnswer }: { ask: ConfirmOptions | null; open: boolean; onAnswer: (v: boolean) => void }) {
  const midnight = useMidnight();
  const cancel = useCallback(() => onAnswer(false), [onAnswer]);
  if (!ask) return null;
  const yes = ask.confirm ?? 'OK';
  const no = ask.cancel ?? 'Cancel';

  if (midnight) {
    return (
      <PaperSheet open={open} onClose={cancel} label={ask.title} z={95}>
        <div className="pb-1 pt-1">
          <h2 className="m-display text-[26px] leading-[1.1] tracking-[-0.035em]">{ask.title}</h2>
          {ask.body && <div className="mt-2 text-[15px] leading-snug text-[#6e6e76]">{ask.body}</div>}
          <div className="mt-5 grid gap-2">
            <button type="button" autoFocus onClick={() => onAnswer(true)}
              className={clsx('m-press h-14 w-full rounded-[28px] text-[16px] font-bold text-white outline-none focus-visible:ring-[3px] focus-visible:ring-iris focus-visible:ring-offset-2',
                // #d92d20, not #ff453a: white on it passes 4.5:1.
                ask.danger ? 'bg-[#d92d20]' : 'bg-[#0b0b10]')}>
              {yes}
            </button>
            <button type="button" onClick={cancel}
              className="m-press h-14 w-full rounded-[28px] bg-[#f2f2f5] text-[16px] font-bold text-[#0b0b10] outline-none focus-visible:ring-[3px] focus-visible:ring-iris">
              {no}
            </button>
          </div>
        </div>
      </PaperSheet>
    );
  }
  return (
    <Sheet open={open} onClose={cancel} width={440} z={95} label={ask.title}
      footer={(
        <>
          <Button variant="glass" onClick={cancel}>{no}</Button>
          <Button variant={ask.danger ? 'danger' : 'primary'} autoFocus onClick={() => onAnswer(true)}>{yes}</Button>
        </>
      )}>
      <div className="pt-3 sm:pt-4">
        <h2 className="text-lg font-extrabold leading-snug">{ask.title}</h2>
        {ask.body && <div className="text-2 mt-1.5 text-[14px] leading-relaxed">{ask.body}</div>}
      </div>
    </Sheet>
  );
}
