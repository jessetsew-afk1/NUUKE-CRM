/** The classic look's tick: an empty ring that fills green with a check when the task is done. */
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { Check } from 'lucide-react';

export function Tick({ done, label, onClick, className }: { done: boolean; label: string; onClick: () => void; className?: string }) {
  return (
    <motion.button type="button" role="checkbox" aria-checked={done} aria-label={label} title={label} whileTap={{ scale: 0.85 }} onClick={onClick}
      className={clsx("relative grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors after:absolute after:-inset-2 after:content-['']",
        done ? 'border-ok bg-ok text-white' : 'border-[var(--text-3)] hover:border-ok', className)}>
      <AnimatePresence>
        {done && (
          <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 22 }}>
            <Check className="size-3.5" strokeWidth={3} />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}
