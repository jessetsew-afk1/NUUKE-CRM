/**
 * Midnight's shift screens: hold the big ring to clock in, a "you're on" moment with a peek at
 * the day, the capsule shift pill, and the full-screen break with a breathing orb. The logic
 * (clock in, breaks) stays in the shell; these are the faces.
 */
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { format } from 'date-fns';
import clsx from 'clsx';
import { ChevronDown, Clock, Coffee, Gamepad2 } from 'lucide-react';
import type { AttendanceState } from '@/lib/types';
import { duration, time } from '@/lib/format';
import { Floating } from '@/ui/kit';
import { useScrollLock } from '@/m/sheet';

const mmss = (s: number) => {
  const v = Math.max(0, Math.floor(Math.abs(s)));
  const h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), x = v % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(x).padStart(2, '0')}`;
};

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), ms); return () => window.clearInterval(t); }, [ms]);
  return now;
}

/* ================================================================ the gate */
export function MidnightGate({ name, greeting, state, waiting, grace, busy, onStart, onSignOut }: {
  name: string; greeting: string; state: AttendanceState; waiting?: number; grace: number; busy: boolean;
  onStart: () => void; onSignOut: () => void;
}) {
  useScrollLock(true);
  const now = useNow(15_000);
  const [hold, setHold] = useState(0);
  const raf = useRef(0);
  const t0 = useRef(0);
  const fired = useRef(false);
  const start = state.scheduled_start ? Date.parse(state.scheduled_start) : null;
  const late = start ? Math.floor((now.getTime() - start) / 60_000) : 0;
  const resume = !!state.first_in;

  const down = () => {
    if (busy) return;
    fired.current = false;
    t0.current = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0.current) / 1100);
      setHold(p);
      if (p >= 1) { fired.current = true; navigator.vibrate?.(18); onStart(); return; }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  const up = () => { cancelAnimationFrame(raf.current); if (!fired.current) setHold(0); };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { if (!busy) setHold(0); }, [busy]);

  const sub = [state.scheduled_start ? `Your shift ${late > 0 ? 'started' : 'starts'} at ${time(state.scheduled_start)}` : resume ? 'Welcome back' : 'Ready when you are',
    waiting ? `${waiting} task${waiting === 1 ? '' : 's'} waiting` : null].filter(Boolean).join(' · ');

  return (
    <Floating>
      <motion.div role="dialog" aria-modal="true" aria-label="Start your shift" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        className="fixed inset-0 z-[70] flex flex-col items-center overflow-y-auto bg-black px-6 text-center text-white"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 56px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
        <p className="m-rise text-[15px] font-bold text-[#9a9aa3]">{format(now, 'EEEE d MMMM')}</p>
        <div className="m-rise m-display tabular mt-1.5 text-[92px] tracking-[-0.06em]" style={{ animationDelay: '.05s' }}>{format(now, 'h:mm')}</div>
        <h1 className="m-rise mt-3.5 font-display text-[28px] font-extrabold tracking-[-0.03em]" style={{ animationDelay: '.1s' }}>{greeting}, {name}</h1>
        <p className="m-rise mt-1.5 text-[15px] text-[#9a9aa3]" style={{ animationDelay: '.14s' }}>{resume ? 'Pick up where you left off.' : sub}</p>
        {!resume && start && late > 0 && (
          <p className={clsx('m-rise mt-4 rounded-[18px] px-4 py-2.5 text-[14px] font-bold', late <= grace ? 'bg-[#0d2a20] text-[#5fe3b6]' : 'bg-[#2a1f08] text-[#ffc46b]')}
            style={{ animationDelay: '.18s' }}>
            {late <= grace
              ? `${late} minute${late === 1 ? '' : 's'} past ${time(state.scheduled_start)} · still on time until ${time(new Date(start + grace * 60_000))}`
              : `You're ${late} minutes late. This will be recorded.`}
          </p>
        )}
        <div className="grid min-h-[260px] flex-1 place-items-center">
          <button type="button" aria-label={resume ? 'Press and hold to resume my shift' : 'Press and hold to start my shift'} disabled={busy}
            onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); down(); }}
            onPointerUp={up} onPointerCancel={up} onPointerLeave={up} onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); down(); } }}
            onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') up(); }}
            className="m-pop relative size-[216px] select-none rounded-full" style={{ touchAction: 'none', WebkitTouchCallout: 'none', animationDelay: '.2s' }}>
            <svg width="216" height="216" viewBox="0 0 216 216" aria-hidden className="absolute inset-0">
              <circle cx="108" cy="108" r="100" fill="none" stroke="#1c1c21" strokeWidth="10" />
              <circle cx="108" cy="108" r="100" fill="none" stroke="#7c5cff" strokeWidth="10" strokeLinecap="round" strokeDasharray="628" opacity={hold > 0 || busy ? 1 : 0}
                strokeDashoffset={Math.round(628 * (1 - (busy ? 1 : hold)))} transform="rotate(-90 108 108)" />
            </svg>
            <span className="absolute inset-[18px] flex flex-col items-center justify-center gap-1.5 rounded-full text-[#0b0b10] transition-[transform,background-color] duration-200"
              style={{ background: hold > 0 || busy ? '#e9e4ff' : '#fff', transform: `scale(${1 - hold * 0.06})`, boxShadow: `0 0 60px rgba(124,92,255,${(0.15 + hold * 0.6).toFixed(2)})` }}>
              <Clock className="size-[34px]" strokeWidth={2.2} />
              <span className="text-[16px] font-extrabold">{busy ? 'Starting…' : hold > 0 ? 'Keep holding' : resume ? 'Hold to resume' : 'Hold to start'}</span>
            </span>
          </button>
        </div>
        <button type="button" onClick={onSignOut} className="text-[14px] font-semibold text-[#9a9aa3] underline-offset-4 hover:underline">Not you? Sign out</button>
      </motion.div>
    </Floating>
  );
}

/* ==================================================== "you're on" moment */
export interface Peek { id: number; title: string; sub: string; dot: string; white?: boolean }
export function MidnightOn({ signedIn, breakMinutes, late, peek, cta, onGo, worked, onBreak, busy }: {
  signedIn: string | null; breakMinutes: number; late: number; peek: Peek[]; cta: string; onGo: () => void;
  worked: number; onBreak: () => void; busy?: boolean;
}) {
  useScrollLock(true);
  return (
    <Floating>
      <motion.div role="dialog" aria-modal="true" aria-label="Shift started" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[70] flex flex-col overflow-y-auto bg-black px-4 text-white"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 56px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
        <div className="mx-auto flex w-full max-w-[480px] flex-1 flex-col">
          <div className="m-rise flex items-center gap-2.5">
            <span className="flex h-[52px] min-w-0 flex-1 items-center gap-2.5 rounded-full bg-[#121215] px-4">
              <span className="m-live size-2.5 shrink-0 rounded-full bg-mint" aria-hidden />
              <span className="font-extrabold">On shift</span>
              <span className="tabular ml-auto font-display text-[17px] font-extrabold">{duration(worked)}</span>
            </span>
            <button type="button" aria-label="Take a break" title="Take a break" disabled={busy} onClick={onBreak}
              className="m-press grid size-[52px] shrink-0 place-items-center rounded-full bg-white text-[#0b0b10] disabled:opacity-50">
              <Coffee className="size-[22px]" strokeWidth={2.3} />
            </button>
          </div>
          <div className="m-pop mx-auto mt-10 grid size-[92px] place-items-center rounded-full bg-mint">
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          </div>
          <h1 className="m-rise m-display mt-5 text-center text-[38px]" style={{ animationDelay: '.1s' }}>{late >= 15 ? 'You\u2019re on.' : 'You\u2019re on. Nice.'}</h1>
          <p className="m-rise mt-1.5 text-center text-[15px] text-[#9a9aa3]" style={{ animationDelay: '.14s' }}>
            {[signedIn ? `Signed in at ${time(signedIn)}` : null, late >= 15 ? `${late} min after your start` : null, `${breakMinutes} minutes of break today`].filter(Boolean).join(' · ')}
          </p>
          {peek.length > 0 && (
            <div className="mt-7 grid gap-2">
              {peek.map((p, i) => (
                <div key={p.id} className={clsx('m-rise flex items-center gap-3 rounded-[22px] px-4 py-3.5', p.white ? 'bg-white text-[#0b0b10]' : 'bg-[#121215]')}
                  style={{ animationDelay: `${0.18 + i * 0.05}s` }}>
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.dot }} />
                  <span className="min-w-0 flex-1 truncate font-bold">{p.title}</span>
                  <span className="shrink-0 text-[13px] font-bold opacity-65">{p.sub}</span>
                </div>
              ))}
            </div>
          )}
          <div className="min-h-8 flex-1" />
          <button type="button" onClick={onGo} className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">{cta}</button>
        </div>
      </motion.div>
    </Floating>
  );
}

/* ============================================================ the pill */
export function MidnightShiftPill({ state, worked, breakUsed, onBreak, onOpenBreak, busy }: {
  state: AttendanceState; worked: number; breakUsed: number; onBreak: () => void; onOpenBreak: () => void; busy: boolean;
}) {
  const allowance = state.break_allowance_seconds;
  if (state.on_break) {
    const left = allowance - breakUsed;
    return (
      <button type="button" onClick={onOpenBreak} aria-label="On break, open the break screen"
        className="m-press flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[#2a1f08] pl-3.5 pr-4 text-[#ffc46b]">
        <Coffee className="size-4" strokeWidth={2.4} />
        <span className="tabular font-display text-[15px] font-extrabold">{left >= 0 ? mmss(left) : `+${mmss(left)}`}</span>
      </button>
    );
  }
  return (
    // One line always: on the narrowest phones (iPhone SE, 375 pt) the live dot goes so the time never wraps.
    <div className="flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[var(--glass)] pl-3.5 pr-1 max-[379px]:pl-3">
      <span className="m-live size-2.5 shrink-0 rounded-full bg-mint max-[379px]:hidden" aria-hidden />
      <span className="sr-only">On shift</span>
      <span className="tabular font-display text-[15px] font-extrabold">{duration(worked)}</span>
      {/* 36 px to look at, 44 px to hit. */}
      <button type="button" disabled={busy} onClick={onBreak}
        aria-label={`Take a break, ${duration(Math.max(0, allowance - breakUsed))} left today`} title="Take a break"
        className="m-press relative ml-1 grid size-9 shrink-0 place-items-center rounded-full bg-white text-[#0b0b10] after:absolute after:-inset-1 after:content-[''] disabled:opacity-50">
        <Coffee className="size-[18px]" strokeWidth={2.3} />
      </button>
    </div>
  );
}

/* =========================================================== the break */
export function MidnightBreak({ open, allowance, breakUsed, busy, onResume, onHide, onGames }: {
  open: boolean; allowance: number; breakUsed: number; busy: boolean; onResume: () => void; onHide: () => void; onGames: () => void;
}) {
  useScrollLock(open);
  const now = useNow(1000);
  if (!open) return null;
  const left = allowance - breakUsed;
  const breath = Math.floor(now.getTime() / 4000) % 2 ? 'Breathe out' : 'Breathe in';
  return (
    <Floating>
      <motion.div role="dialog" aria-modal="true" aria-label="On break" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        className="fixed inset-0 z-[72] flex flex-col items-center overflow-y-auto bg-[#07070a] px-6 text-center text-white"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 24px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
        <div className="flex w-full max-w-[480px] justify-end">
          <button type="button" onClick={onHide} aria-label="Hide the break screen" className="m-press grid size-11 place-items-center rounded-full bg-[#1c1c21]">
            <ChevronDown className="size-5" strokeWidth={2.4} />
          </button>
        </div>
        <p className="m-rise mt-2 text-[14px] font-extrabold tracking-[0.12em] text-[#9a9aa3]">ON BREAK</p>
        <div className={clsx('m-rise m-display tabular mt-2 text-[72px] tracking-[-0.05em]', left < 0 && 'text-bad')}>{left >= 0 ? mmss(left) : `+${mmss(left)}`}</div>
        <p className="mt-1 text-[15px] text-[#9a9aa3]">{left >= 0 ? `left of today\u2019s ${Math.round(allowance / 60)} minutes` : 'over today\u2019s break. Time to head back.'}</p>
        <div className="relative grid min-h-[280px] w-full flex-1 place-items-center">
          <div aria-hidden className="m-breathe size-[250px] rounded-full blur-[2px]"
            style={{ background: 'radial-gradient(circle at 40% 35%, #b9a8ff, #7c5cff 45%, rgba(124,92,255,.15) 70%, transparent 72%)' }} />
          <span className="absolute font-display text-[22px] font-extrabold tracking-[-0.02em]" aria-live="off">{breath}</span>
        </div>
        <div className="w-full max-w-[480px]">
          <button type="button" disabled={busy} onClick={onResume} className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10] disabled:opacity-60">
            {busy ? 'Resuming…' : 'Resume my shift'}
          </button>
          <button type="button" onClick={onGames} className="m-press mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-full text-[15px] font-bold text-[#9a9aa3]">
            <Gamepad2 className="size-4" />Play a mini game
          </button>
        </div>
      </motion.div>
    </Floating>
  );
}
