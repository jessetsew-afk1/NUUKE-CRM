/**
 * Swipe review, one clip at a time: it plays on its own, the next one is already loading.
 * Right (→) = good · Left (←) = not usable · Up (↑) = needs changes (with a note).
 * Used by Isaiah for prospects' free clips and by clients for their deliverables.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from 'framer-motion';
import { ArrowUp, Check, Volume2, VolumeX, X } from 'lucide-react';
import { Button } from '@/ui/kit';
import { useToast } from '@/ui/toast';

export type Decision = 'approved' | 'rejected' | 'changes';
export interface SwipeItem { id: number; url?: string | null; title: string; subtitle?: string; image?: boolean }

const QUICK = ['Too long', 'Cut the intro', 'Captions off', 'Wrong moment', 'Audio issue', 'Off brand'];

export function SwipeReview({ items, onDecide, onClose, changesTo = 'the team', doneBody }: {
  items: SwipeItem[];
  onDecide: (item: SwipeItem, d: Decision, note: string) => Promise<unknown>;
  onClose: () => void;
  /** Who gets the change notes, for the wording ("What should Ashar change?"). */
  changesTo?: string;
  doneBody?: string;
}) {
  const toast = useToast();
  const [i, setI] = useState(0);
  const [muted, setMuted] = useState(true);
  const [asking, setAsking] = useState<'changes' | 'rejected' | null>(null);
  const [note, setNote] = useState('');
  const [tally, setTally] = useState({ approved: 0, rejected: 0, changes: 0 });
  const item = items[i];
  const next = items[i + 1];
  const done = i >= items.length;

  const decide = async (d: Decision, n = '') => {
    if (!item) return;
    const it = item;
    setI((x) => x + 1); setAsking(null); setNote('');
    setTally((t) => ({ ...t, [d]: t[d] + 1 }));
    try { await onDecide(it, d, n.trim()); }
    catch (e) {
      toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' });
      setTally((t) => ({ ...t, [d]: t[d] - 1 }));
      setI((x) => Math.max(0, x - 1));
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (asking) { if (e.key === 'Escape') setAsking(null); return; }
      if (e.key === 'Escape') onClose();
      else if (done) return;
      else if (e.key === 'ArrowRight') void decide('approved');
      else if (e.key === 'ArrowLeft') setAsking('rejected');
      else if (e.key === 'ArrowUp') setAsking('changes');
      else if (e.key === 'm') setMuted((m) => !m);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // Lock the page behind while reviewing.
  useEffect(() => { const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = o; }; }, []);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[80] flex flex-col bg-[#07060c] text-white"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-extrabold">{done ? 'All reviewed' : item?.title}</div>
          <div className="truncate text-[12px] text-white/60">
            {done ? `${tally.approved} good · ${tally.changes} changes · ${tally.rejected} not usable` : `${i + 1} of ${items.length}${item?.subtitle ? ` · ${item.subtitle}` : ''}`}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!done && !item?.image && (
            <button type="button" onClick={() => setMuted((m) => !m)} className="grid size-10 place-items-center rounded-full bg-white/10" aria-label={muted ? 'Unmute' : 'Mute'}>
              {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </button>
          )}
          <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full bg-white/10" aria-label="Close"><X className="size-5" /></button>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden px-4">
        {done ? (
          <div className="px-6 text-center">
            <Check className="mx-auto size-14 text-ok" />
            <p className="mt-3 text-[18px] font-extrabold">All done</p>
            <p className="mt-1 text-[13px] text-white/60">{doneBody ?? `${changesTo[0].toUpperCase()}${changesTo.slice(1)} gets your notes straight away.`}</p>
            <Button className="mt-5" variant="iris" onClick={onClose}>Close</Button>
          </div>
        ) : (
          <>
            {next?.url && !next.image && <video src={next.url} preload="auto" muted className="hidden" />}
            <AnimatePresence>
              {item && <SwipeCard key={item.id} item={item} muted={muted}
                onSwipe={(dir) => (dir === 'right' ? void decide('approved') : setAsking(dir === 'left' ? 'rejected' : 'changes'))} />}
            </AnimatePresence>
          </>
        )}
      </div>

      {!done && !asking && (
        <div className="flex items-center justify-center gap-5 px-4 pb-6 pt-3">
          <RoundBtn label="Not usable" color="#FF453A" onClick={() => setAsking('rejected')}><X className="size-7" /></RoundBtn>
          <RoundBtn label="Changes" color="#FF9F0A" onClick={() => setAsking('changes')}><ArrowUp className="size-7" /></RoundBtn>
          <RoundBtn label="Good" color="#30C46C" onClick={() => void decide('approved')}><Check className="size-7" /></RoundBtn>
        </div>
      )}
      <AnimatePresence>
        {!done && asking && (
          <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
            className="mx-auto w-full max-w-lg rounded-t-[26px] bg-[#16141f] p-4 pb-6">
            <div className="mb-2 text-[15px] font-extrabold">{asking === 'changes' ? `What should ${changesTo} change?` : 'Why isn\'t it usable? (optional)'}</div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {QUICK.map((qk) => (
                <button key={qk} type="button" onClick={() => setNote((n) => (n ? `${n}, ${qk.toLowerCase()}` : qk))}
                  className="rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold active:bg-white/20">{qk}</button>
              ))}
            </div>
            <textarea autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Type a note"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && (asking === 'rejected' || note.trim())) { e.preventDefault(); void decide(asking, note); } }}
              className="w-full rounded-2xl bg-white/10 p-3 text-[16px] outline-none placeholder:text-white/40" />
            <div className="mt-3 flex gap-2">
              <Button variant="ghost" className="!text-white" onClick={() => { setAsking(null); setNote(''); }}>Back</Button>
              <Button className="flex-1" variant={asking === 'changes' ? 'iris' : 'danger'} disabled={asking === 'changes' && !note.trim()} onClick={() => void decide(asking, note)}>
                {asking === 'changes' ? `Send to ${changesTo}` : 'Mark not usable'}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function SwipeCard({ item, muted, onSwipe }: { item: SwipeItem; muted: boolean; onSwipe: (d: 'left' | 'right' | 'up') => void }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-260, 260], [-14, 14]);
  const good = useTransform(x, [30, 140], [0, 1]);
  const bad = useTransform(x, [-140, -30], [1, 0]);
  const up = useTransform(y, [-140, -30], [1, 0]);
  const end = (_: unknown, info: PanInfo) => {
    const { offset: o, velocity: v } = info;
    if (o.y < -110 || v.y < -700) onSwipe('up');
    else if (o.x > 110 || v.x > 700) onSwipe('right');
    else if (o.x < -110 || v.x < -700) onSwipe('left');
  };
  return (
    <motion.div drag dragSnapToOrigin dragElastic={0.9} onDragEnd={end} style={{ x, y, rotate }}
      initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
      exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.18 } }}
      className="relative aspect-[9/16] h-[min(70vh,760px)] max-w-[92vw] cursor-grab touch-none overflow-hidden rounded-[28px] bg-black shadow-2xl active:cursor-grabbing">
      {!item.url ? <div className="grid size-full place-items-center text-white/60">Loading…</div>
        : item.image ? <img src={item.url} alt={item.title} draggable={false} className="pointer-events-none size-full object-contain" />
          : <video src={item.url} autoPlay loop muted={muted} playsInline className="pointer-events-none size-full object-cover" />}
      <motion.span style={{ opacity: good }} className="absolute left-5 top-6 rotate-[-12deg] rounded-xl border-4 border-[#30C46C] px-3 py-1 text-[22px] font-black text-[#30C46C]">GOOD</motion.span>
      <motion.span style={{ opacity: bad }} className="absolute right-5 top-6 rotate-[12deg] rounded-xl border-4 border-[#FF453A] px-3 py-1 text-[22px] font-black text-[#FF453A]">NOPE</motion.span>
      <motion.span style={{ opacity: up }} className="absolute bottom-8 left-1/2 -translate-x-1/2 rounded-xl border-4 border-[#FF9F0A] px-3 py-1 text-[22px] font-black text-[#FF9F0A]">CHANGES</motion.span>
    </motion.div>
  );
}
function RoundBtn({ label, color, onClick, children }: { label: string; color: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-1.5">
      <span className="grid size-16 place-items-center rounded-full border-2 bg-white/5 transition active:scale-90" style={{ borderColor: color, color }}>{children}</span>
      <span className="text-[11.5px] font-bold text-white/70">{label}</span>
    </button>
  );
}
