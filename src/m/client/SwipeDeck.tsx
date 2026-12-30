/**
 * The client's review deck: one clip at a time, full screen. Right = good, left = won't work,
 * up = changes (with a note). The next clip waits behind and steps forward. At the end a
 * summary of what they said, in big type.
 */
import { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useTransform, type PanInfo } from 'framer-motion';
import clsx from 'clsx';
import { ArrowUp, Heart, Volume2, VolumeX, X } from 'lucide-react';
import { useToast } from '@/ui/toast';
import { Layer, PaperSheet } from '@/m/sheet';

export type DeckDecision = 'approved' | 'rejected' | 'changes';
/** One card. `by` is the first name of the person who made it, when known. */
export interface DeckItem { id: number; url?: string | null; title: string; meta?: string; image?: boolean; by?: string }

const NOPE = ['Not our style', 'Wrong products', 'Quality looks off', 'We don\u2019t need it'];
const CHANGE = ['Shorter', 'Calmer music', 'Brighter', 'Add our logo', 'Change the text', 'Captions off'];
const GRADS = ['linear-gradient(165deg,#9fd6ff 0%,#3a5bd9 55%,#1b1f5e 100%)', 'linear-gradient(165deg,#ffd54a 0%,#ff7a45 55%,#7a2a1a 100%)', 'linear-gradient(165deg,#f3c4ff 0%,#8f3bd6 55%,#2a0f4a 100%)'];

export function SwipeDeck({ open, items, who, team, onDecide, onClose }: {
  open: boolean; items: DeckItem[]; who: string; team: string;
  onDecide: (item: DeckItem, d: DeckDecision, note: string) => Promise<unknown>; onClose: () => void;
}) {
  const toast = useToast();
  // The deck is fixed when it opens, so the list refreshing underneath doesn't reshuffle it.
  const [deck, setDeck] = useState<DeckItem[]>(items);
  const [i, setI] = useState(0);
  const [muted, setMuted] = useState(true);
  const [sheet, setSheet] = useState<'changes' | 'rejected' | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [results, setResults] = useState<{ item: DeckItem; d: DeckDecision; note: string }[]>([]);
  const [fly, setFly] = useState<DeckDecision | null>(null);
  useEffect(() => { if (open) { setDeck(items); setI(0); setResults([]); setSheet(null); setFly(null); } }, [open]);
  useEffect(() => { // urls can arrive after the deck opens
    if (open) setDeck((d) => d.map((x) => ({ ...x, url: x.url ?? items.find((y) => y.id === x.id)?.url })));
  }, [items, open]);

  const item = deck[i];
  const nextItem = deck[i + 1];
  const done = i >= deck.length;

  const commit = async (d: DeckDecision, n = '') => {
    if (!item) return;
    const it = item;
    setSheet(null); setPicked([]); setNote(''); setFly(d);
    window.setTimeout(() => { setFly(null); setI((x) => x + 1); }, 340);
    setResults((r) => [...r, { item: it, d, note: n }]);
    try { await onDecide(it, d, n); }
    catch (e) {
      toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' });
      setResults((r) => r.filter((x) => x.item.id !== it.id));
      setI((x) => Math.max(0, x - 1));
    }
  };
  const noteText = () => [picked.join(', '), note.trim()].filter(Boolean).join(' · ');
  const ready = sheet === 'changes' ? !!noteText() : sheet === 'rejected' ? picked.length > 0 || !!note.trim() : false;

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (sheet || done) return;
      if (e.key === 'ArrowRight') void commit('approved');
      else if (e.key === 'ArrowLeft') setSheet('rejected');
      else if (e.key === 'ArrowUp') setSheet('changes');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const n = (d: DeckDecision) => results.filter((r) => r.d === d).length;
  const word = (num: number, one: string, many: string) => `${num} ${num === 1 ? one : many}.`;
  // Who hears about it: the person who made the clip ("Aqsa"), or the team when several people did.
  const makers = [...new Set(results.map((r) => r.item.by ?? ''))];
  const told = makers.length === 1 && makers[0] ? makers[0] : `${team[0].toUpperCase()}${team.slice(1)}`;

  return (
    <Layer open={open} onClose={onClose} label="Review clips" z={77}>
      {!done ? (
        <div className="relative mx-auto h-full max-w-[520px] overflow-hidden" style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <div className="absolute inset-x-4 z-[3] flex gap-1" style={{ top: 'calc(env(safe-area-inset-top) + 10px)' }}>
            {deck.map((d, k) => (
              <span key={d.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                <span className="block h-full bg-white transition-[width] duration-500" style={{ width: k < i ? '100%' : k === i ? '35%' : '0%' }} />
              </span>
            ))}
          </div>
          <div className="absolute inset-x-4 z-[3] flex items-center gap-2.5" style={{ top: 'calc(env(safe-area-inset-top) + 24px)' }}>
            <button type="button" aria-label="Close" onClick={onClose} className="m-press grid size-10 place-items-center rounded-full bg-black/40 backdrop-blur-md"><X className="size-4" strokeWidth={2.6} /></button>
            <span className="flex-1 text-center text-[14px] font-extrabold">{`${i + 1} of ${deck.length}`}</span>
            <button type="button" aria-label={muted ? 'Turn sound on' : 'Turn sound off'} onClick={() => setMuted((m) => !m)}
              className="m-press grid size-10 place-items-center rounded-full bg-black/40 backdrop-blur-md">{muted ? <VolumeX className="size-[18px]" /> : <Volume2 className="size-[18px]" />}</button>
          </div>
          <div className="absolute inset-x-2.5 bottom-[calc(env(safe-area-inset-bottom)+156px)]" style={{ top: 'calc(env(safe-area-inset-top) + 4px)' }}>
            {nextItem && (
              <div aria-hidden className="absolute inset-0 overflow-hidden rounded-[30px] transition-[transform,opacity] duration-300"
                style={{ background: GRADS[(i + 1) % 3], transform: `scale(${fly ? 1 : 0.92})`, opacity: fly ? 1 : 0.5 }}>
                {nextItem.url && (nextItem.image ? <img src={nextItem.url} alt="" className="size-full object-cover" /> : <video src={nextItem.url} muted preload="auto" playsInline className="size-full object-cover" />)}
              </div>
            )}
            {item && <Card key={item.id} item={item} grad={GRADS[i % 3]} muted={muted} paused={!!sheet} fly={fly} nudge={i === 0}
              onSwipe={(d) => (d === 'right' ? void commit('approved') : setSheet(d === 'left' ? 'rejected' : 'changes'))} />}
          </div>
          <div className="absolute inset-x-0 flex items-end justify-center gap-[22px]" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 30px)' }}>
            <Round label="Not usable" onClick={() => setSheet('rejected')} className="size-16 border-2 border-[#3a1714] bg-[#1a0d0c] text-bad"><X className="size-6" strokeWidth={2.8} /></Round>
            <Round label="Changes" onClick={() => setSheet('changes')} className="size-[54px] border-2 border-[#3a2a10] bg-[#1a1408] text-[#ffb547]"><ArrowUp className="size-5" strokeWidth={2.6} /></Round>
            <Round label="Good" onClick={() => void commit('approved')} className="size-16 bg-mint text-[#04140d] shadow-[0_10px_30px_rgba(52,211,160,0.35)]"><Heart className="size-[26px] fill-current" /></Round>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-6" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(80px, 10dvh))', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
          <p className="m-word font-extrabold text-[#b8a6ff]">Thanks, {who}</p>
          <h1 className="m-display mt-2.5 text-[clamp(38px,6dvh,50px)] leading-[0.95] tracking-[-0.05em]">
            <span className="m-word block text-mint" style={{ animationDelay: '.06s' }}>{word(n('approved'), 'good', 'good')}</span>
            <span className="m-word block text-[#ffb547]" style={{ animationDelay: '.12s' }}>{word(n('changes'), 'change', 'changes')}</span>
            <span className="m-word block text-[#6e6e76]" style={{ animationDelay: '.18s' }}>{word(n('rejected'), 'not usable', 'not usable')}</span>
          </h1>
          <p className="m-word mt-4 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.24s' }}>
            {told} has been told.{n('changes') ? ' We\u2019ll ping you when the changes are ready.' : ''}
          </p>
          <div className="mt-5 grid gap-1.5">
            {results.map((r, k) => {
              const c = { approved: ['Good', '#0d2a20', '#34d3a0', r.item.image ? 'Approved' : 'Approved \u00b7 posting soon'], changes: ['Changes', '#2a1f08', '#ffb547', ''], rejected: ['Not usable', '#2a0f0d', '#ff8a82', ''] }[r.d];
              return (
                <div key={r.item.id} className="m-rise flex items-center gap-3 rounded-[20px] bg-[#121215] py-2.5 pl-2.5 pr-3.5" style={{ animationDelay: `${0.28 + k * 0.05}s` }}>
                  <span className="h-[52px] w-[34px] shrink-0 overflow-hidden rounded-[10px]" style={{ background: GRADS[k % 3] }}>
                    {r.item.url && (r.item.image ? <img src={r.item.url} alt="" className="size-full object-cover" /> : <video src={`${r.item.url}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />)}
                  </span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-extrabold">{r.item.title}</span><span className="block truncate text-[13px] text-[#9a9aa3]">{r.note || c[3] || 'Sent to the team'}</span></span>
                  <span className="flex h-[26px] shrink-0 items-center rounded-full px-2.5 text-[12px] font-extrabold" style={{ background: c[1], color: c[2] }}>{c[0]}</span>
                </div>
              );
            })}
          </div>
          <div className="min-h-6 flex-1" />
          <button type="button" onClick={onClose} className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Back to overview</button>
        </div>
      )}

      <PaperSheet open={!!sheet} onClose={() => { setSheet(null); setPicked([]); setNote(''); }} label={sheet === 'changes' ? 'What should change?' : 'Why won\u2019t it work?'} z={90}>
        <h2 className="m-display text-[28px] tracking-[-0.035em]">{sheet === 'changes' ? 'What should change?' : 'Why won\u2019t it work?'}</h2>
        <p className="mb-3.5 mt-1 text-[14px] text-[#6e6e76]">{sheet === 'changes' ? (item?.by ? `Your note goes straight to ${item.by}, who made it.` : `Your note goes straight to ${team}.`) : 'Pick one so the team knows what to avoid next time.'}</p>
        <div className="flex flex-wrap gap-1.5">
          {(sheet === 'changes' ? CHANGE : NOPE).map((c) => {
            const on = picked.includes(c);
            return (
              <button key={c} type="button" aria-pressed={on}
                onClick={() => setPicked((p) => (sheet === 'rejected' ? (on ? [] : [c]) : on ? p.filter((x) => x !== c) : [...p, c]))}
                className={clsx('m-press h-[38px] rounded-full px-3.5 text-[14px] font-bold', on ? 'bg-[#0b0b10] text-white' : 'bg-[#f2f2f5]')}>{c}</button>
            );
          })}
        </div>
        <label className={clsx('mt-3 block rounded-[20px] bg-[#f4f4f7] px-4 py-3 transition-shadow', note.trim() && 'ring-[3px] ring-iris')}>
          <span className="block text-[12px] font-bold text-[#6e6e76]">{sheet === 'changes' ? 'Add a note' : 'Anything else? (optional)'}</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={sheet === 'changes' ? 'e.g. Can the music be calmer?' : 'e.g. We stopped selling these'}
            className="mt-1 w-full resize-none bg-transparent text-[16px] font-medium outline-none placeholder:text-[#9a9aa3]" />
        </label>
        <button type="button" disabled={!ready} onClick={() => sheet && void commit(sheet, noteText())}
          className="m-press mt-3.5 h-14 w-full rounded-[28px] bg-[#0b0b10] text-[16px] font-bold text-white disabled:bg-[#e4e4ea] disabled:text-[#9a9aa3]">
          {sheet === 'changes' ? 'Send to the team' : 'Mark not usable'}
        </button>
      </PaperSheet>
    </Layer>
  );
}

function Round({ label, onClick, className, children }: { label: string; onClick: () => void; className: string; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="m-press flex flex-col items-center gap-1.5 text-[12px] font-bold text-[#9a9aa3] [--press:0.9]">
      <span className={clsx('grid place-items-center rounded-full', className)}>{children}</span>{label}
    </button>
  );
}

function Card({ item, grad, muted, paused, fly, nudge, onSwipe }: {
  item: DeckItem; grad: string; muted: boolean; paused: boolean; fly: DeckDecision | null; nudge: boolean; onSwipe: (d: 'left' | 'right' | 'up') => void;
}) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-300, 300], [-16, 16]);
  const good = useTransform(x, [20, 110], [0, 1]);
  const bad = useTransform(x, [-110, -20], [1, 0]);
  const up = useTransform(y, [-110, -20], [1, 0]);
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(0);
  useEffect(() => { const v = video.current; if (!v) return; if (paused) v.pause(); else void v.play().catch(() => {}); }, [paused]);
  useEffect(() => {
    if (fly === 'approved') void animate(x, 560, { duration: 0.32, ease: [0.4, 0, 1, 1] });
    else if (fly === 'rejected') void animate(x, -560, { duration: 0.32, ease: [0.4, 0, 1, 1] });
    else if (fly === 'changes') void animate(y, -1000, { duration: 0.34, ease: [0.4, 0, 1, 1] });
  }, [fly, x, y]);
  // A first-time hint: the top card shows all three moves once (right, left, up) and settles back.
  useEffect(() => {
    if (!nudge || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const go = { duration: 1.6, times: [0, 0.25, 0.55, 0.8, 1], ease: [0.4, 0, 0.2, 1] as const };
    const id = window.setTimeout(() => {
      void animate(x, [0, 26, -22, 0, 0], go);
      void animate(y, [0, 0, 0, -16, 0], go);
    }, 1200);
    return () => window.clearTimeout(id);
  }, [nudge, x, y]);
  const end = (_: unknown, info: PanInfo) => {
    const { offset: o, velocity: v } = info;
    if (o.x > 100 || v.x > 700) onSwipe('right');
    else if (o.x < -100 || v.x < -700) { void animate(x, 0); void animate(y, 0); onSwipe('left'); }
    else if (o.y < -90 || v.y < -700) { void animate(x, 0); void animate(y, 0); onSwipe('up'); }
  };
  return (
    <motion.div drag={!fly} dragSnapToOrigin dragElastic={0.9} dragConstraints={{ top: -400, bottom: 40, left: 0, right: 0 }} onDragEnd={end}
      style={{ x, y, rotate, background: grad }} initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 26 }}
      className="absolute inset-0 cursor-grab touch-none select-none overflow-hidden rounded-[30px] shadow-[0_30px_60px_rgba(0,0,0,0.6)] active:cursor-grabbing">
      {item.url && (item.image
        ? <img src={item.url} alt={item.title} draggable={false} className="pointer-events-none size-full object-cover" />
        : <video ref={video} src={item.url} autoPlay loop muted={muted} playsInline onTimeUpdate={(e) => setT(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
          className="pointer-events-none size-full object-cover" />)}
      {paused && !item.image && <span aria-hidden className="absolute left-1/2 top-[42%] -ml-[37px] -mt-[37px] grid size-[74px] place-items-center rounded-full bg-white/15 backdrop-blur-md"><svg width="26" height="26" viewBox="0 0 24 24" fill="#fff"><path d="M8 5l12 7-12 7z" /></svg></span>}
      <motion.span style={{ opacity: good }} className="absolute left-[22px] top-[92px] -rotate-12 rounded-[14px] border-[3px] border-mint px-3.5 py-2 font-display text-[26px] font-black text-mint">GOOD</motion.span>
      <motion.span style={{ opacity: bad }} className="absolute right-[22px] top-[92px] rotate-12 rounded-[14px] border-[3px] border-bad px-3.5 py-2 font-display text-[22px] font-black text-bad">NOT USABLE</motion.span>
      <motion.span style={{ opacity: up }} className="absolute bottom-[200px] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[14px] border-[3px] border-[#ffb547] px-3.5 py-2 font-display text-[26px] font-black text-[#ffb547]">CHANGES</motion.span>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-5 pb-5 pt-20">
        {item.meta && <div className="text-[13px] font-extrabold opacity-80">{item.meta}</div>}
        <div className="m-display mt-1 text-[28px] leading-[1.05] tracking-[-0.035em]">{item.title}</div>
        {!item.image && <div className="mt-3.5 h-[3px] overflow-hidden rounded-full bg-white/25"><span className="block h-full bg-white" style={{ width: `${t * 100}%` }} /></div>}
      </div>
    </motion.div>
  );
}
