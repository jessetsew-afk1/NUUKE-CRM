/**
 * What goes inside Midnight's white sheet (PaperSheet): capsule choices, labelled fields and small headings,
 * in the sheet's own light look (black for chosen, #f2f2f5 for the rest), so every white sheet reads the same.
 */
import { forwardRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import clsx from 'clsx';

/** A small grey heading over a group in a white sheet. */
export function PaperLabel({ children, right, className }: { children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={clsx('mb-2 mt-5 flex items-baseline justify-between gap-3 text-[13px] font-extrabold text-[#6e6e76] first:mt-1', className)}>
      <span>{children}</span>{right}
    </div>
  );
}

/** Capsule choices on white paper. `multi` lets several be on at once (it is only about the ARIA role). */
export function PaperChips<V extends string>({ options, isOn, onToggle, label, multi }:
  { options: { v: V; label: ReactNode; n?: number }[]; isOn: (v: V) => boolean; onToggle: (v: V) => void; label: string; multi?: boolean }) {
  return (
    <div role={multi ? 'group' : 'radiogroup'} aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = isOn(o.v);
        return (
          <button key={o.v} type="button" role={multi ? undefined : 'radio'} aria-checked={multi ? undefined : on} aria-pressed={multi ? on : undefined}
            onClick={() => onToggle(o.v)}
            className={clsx('m-press flex h-[38px] max-w-full items-center gap-1.5 rounded-full px-3.5 text-[14px] font-bold', on ? 'bg-[#0b0b10] text-white' : 'bg-[#f2f2f5] text-[#0b0b10]')}>
            <span className="truncate">{o.label}</span>{o.n != null && <span className="shrink-0 text-[12px] opacity-60">{o.n.toLocaleString()}</span>}
          </button>
        );
      })}
    </div>
  );
}

type FieldProps = { label: ReactNode; hint?: ReactNode; className?: string };

/** A labelled input in a soft grey well; 16 px text so iOS doesn't zoom in. */
export const PaperField = forwardRef<HTMLInputElement, FieldProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>>(function PaperField(
  { label, hint, className, ...rest }, ref,
) {
  return (
    <label className={clsx('block rounded-[20px] bg-[#f4f4f7] px-4 py-2.5 transition-shadow focus-within:ring-[3px] focus-within:ring-iris', className)}>
      <span className="flex items-baseline justify-between gap-2 text-[12px] font-bold text-[#6e6e76]"><span>{label}</span>{hint && <span className="font-semibold text-[#9a9aa3]">{hint}</span>}</span>
      <input ref={ref} {...rest} className="mt-0.5 w-full min-w-0 bg-transparent text-[16px] font-semibold text-[#0b0b10] outline-none placeholder:font-medium placeholder:text-[#9a9aa3]" />
    </label>
  );
});

export function PaperArea({ label, hint, className, ...rest }: FieldProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'>) {
  return (
    <label className={clsx('block rounded-[20px] bg-[#f4f4f7] px-4 py-2.5 transition-shadow focus-within:ring-[3px] focus-within:ring-iris', className)}>
      <span className="flex items-baseline justify-between gap-2 text-[12px] font-bold text-[#6e6e76]"><span>{label}</span>{hint && <span className="font-semibold text-[#9a9aa3]">{hint}</span>}</span>
      <textarea {...rest} className="mt-0.5 w-full resize-none bg-transparent text-[16px] font-medium text-[#0b0b10] outline-none placeholder:text-[#9a9aa3]" />
    </label>
  );
}

/** The sheet's main button: a black capsule on white. */
export function PaperButton({ children, onClick, disabled, className, type = 'button' }:
  { children: ReactNode; onClick?: () => void; disabled?: boolean; className?: string; type?: 'button' | 'submit' }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled}
      className={clsx('m-press h-14 w-full rounded-[28px] bg-[#0b0b10] text-[16px] font-bold text-white disabled:bg-[#e4e4ea] disabled:text-[#9a9aa3]', className)}>
      {children}
    </button>
  );
}
