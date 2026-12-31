/**
 * The team's first run in the phone look (the "Onboarding" board): the iris orb guide walks a new
 * team member through what their admin set up for them, turns on notifications and points them at
 * their agent. Roles are assigned, so the first step confirms the role rather than asking for it.
 * Once per person per device, and never on top of the shift gate: it waits until that's done.
 * Clients have their own welcome (src/m/client/Welcome.tsx). In the classic look on a computer the roles,
 * tabs and agent are already in the sidebar, so it is just the notifications step, as a glass card.
 */
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import clsx from 'clsx';
import { Bell, BellOff, BellRing, ChevronLeft } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { pushPermission, snoozePushReminder, turnOnPush } from '@/app/push';
import { Agent } from '@/agent/Agent';
import { firstName } from '@/lib/format';
import type { Role } from '@/lib/types';
import { Logo } from '@/shell/Logo';
import { Button } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { useLook } from './look';
import { BackButton, Layer, useScrollLock } from './sheet';
import { tabsFor } from './TabBar';

/* ---------------------------------------------------- the shift gate's signal */
// ShiftGate (src/shell/Shell.tsx) reports while its screens are up (or still loading); onboarding waits for it.
let gateUp = false;
const gateListeners = new Set<() => void>();
export function useReportShiftGate(up: boolean) {
  // Before paint, so onboarding never flashes up for a frame ahead of the gate.
  useLayoutEffect(() => {
    gateUp = up;
    gateListeners.forEach((f) => f());
    return () => { gateUp = false; gateListeners.forEach((f) => f()); };
  }, [up]);
}
const onGate = (f: () => void) => { gateListeners.add(f); return () => { gateListeners.delete(f); }; };
export const useShiftGateUp = () => useSyncExternalStore(onGate, () => gateUp);

/* ------------------------------------------------- the first run's own signal */
// The first run (and the client's Welcome) report while they're up or about to come up, so the push reminder
// (src/app/PushReminder.tsx) never lands on top of them. Counted: the first run and its card both report.
let firstRunUps = 0;
const firstRunListeners = new Set<() => void>();
export function useReportFirstRun(up: boolean) {
  useLayoutEffect(() => {
    if (!up) return;
    firstRunUps += 1;
    firstRunListeners.forEach((f) => f());
    return () => { firstRunUps -= 1; firstRunListeners.forEach((f) => f()); };
  }, [up]);
}
const onFirstRun = (f: () => void) => { firstRunListeners.add(f); return () => { firstRunListeners.delete(f); }; };
export const useFirstRunUp = () => useSyncExternalStore(onFirstRun, () => firstRunUps > 0);

/* ------------------------------------------------------------- once per device */
const KEY = (id: string) => `nuuke-onboarded:${id}`;
function seen(id: string) {
  // If storage can't be read (private mode), skip it rather than show it every time.
  try { return localStorage.getItem(KEY(id)) === '1'; } catch { return true; }
}
function markSeen(id: string) { try { localStorage.setItem(KEY(id), '1'); } catch { /* private mode */ } }

const ROLE: Record<Exclude<Role, 'client'>, { label: string; title: string; sub: string; tile: string; mark: string; ping: string; why: string }> = {
  sales: { label: 'Sales', title: 'Sales & calls', sub: 'Dialer, leads, meetings', tile: '#7c5cff', mark: 'S',
    ping: 'Meeting with Dana in 15 minutes', why: 'Hear about meetings, new leads and messages, even with NUUKE closed.' },
  production: { label: 'Production', title: 'Production', sub: 'Edits, tasks and projects', tile: '#2f9e78', mark: 'P',
    ping: 'Marisol approved Reel 4', why: 'Know the moment a client approves something or asks for changes.' },
  admin: { label: 'Admin', title: 'Running the studio', sub: 'People, pay and payments', tile: '#d9773f', mark: 'A',
    ping: 'A new sample is waiting for a maker', why: 'Payments, samples, reviews and messages as they happen.' },
  setter: { label: 'Appointment setter', title: 'Appointment setting', sub: 'Texts and outreach', tile: '#3b82c4', mark: 'T',
    ping: 'A prospect just replied: “Yes, let’s talk”', why: 'Replies and bookings the moment they land.' },
};

const PROGRESS = [18, 48, 76, 100];
type Perm = 'granted' | 'denied' | 'prompt' | 'unsupported' | null;

/** Mounted by the Shell for the team, in both looks. Renders nothing once it has been seen on this device. */
export function FirstRun() {
  const { profile } = useAuth();
  const { midnight } = useLook();
  const gate = useShiftGateUp();
  const [done, setDone] = useState(() => !profile || profile.role === 'client' || seen(profile.id));
  // Comes in a moment after the app (or the gate) has settled, not in the same instant.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (done || gate) { setReady(false); return; }
    const t = window.setTimeout(() => setReady(true), 600);
    return () => window.clearTimeout(t);
  }, [done, gate]);
  // Up while it waits to come in, and while the phone look's onboarding shows (the classic card reports for itself).
  useReportFirstRun(!done && !!profile && profile.role !== 'client' && (gate || !ready || midnight));
  if (done || gate || !ready || !profile || profile.role === 'client') return null;
  // It just asked: the push reminder (src/app/PushReminder.tsx) gives it 12 hours before asking again.
  const finish = () => { markSeen(profile.id); snoozePushReminder(profile.id); setDone(true); };
  return midnight ? <Onboarding onDone={finish} /> : <PushCard onDone={finish} />;
}

/**
 * The classic look's first run: one glass card over the page, like the clock-in card, that asks for
 * notifications. When the browser has already answered yes, or can't show them, there's nothing to ask,
 * so it stays away (and the phone look's full onboarding is still there on this device).
 */
function PushCard({ onDone }: { onDone: () => void }) {
  const { profile, agent } = useAuth();
  const toast = useToast();
  const r = ROLE[profile!.role as Exclude<Role, 'client'>] ?? ROLE.production;
  const [perm, setPerm] = useState<Perm>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => { void pushPermission().then(setPerm).catch(() => setPerm('unsupported')); }, []);
  const show = perm === 'prompt' || perm === 'denied';
  useReportFirstRun(perm === null || show);
  useScrollLock(show);
  useEffect(() => {
    if (!show) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onDone(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [show, onDone]);
  if (!show) return null;

  const turnOn = async () => {
    setAsking(true);
    try {
      if (await turnOnPush()) toast({ title: 'Notifications on', body: 'You\u2019ll hear about new work even with NUUKE closed.', tone: 'success' });
    } catch (e) { toast({ title: 'Couldn\u2019t turn them on', body: (e as Error).message, tone: 'danger' }); }
    setAsking(false);
    onDone();
  };
  const name = firstName(profile?.full_name);
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-4">
      <motion.div className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-xl" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={onDone} />
      <motion.div role="dialog" aria-modal="true" aria-labelledby="first-run-title"
        initial={{ opacity: 0, y: 30, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        className="glass-strong relative w-full max-w-[440px] rounded-[34px] p-8 text-center">
        <div className="mx-auto w-fit"><Agent config={agent} size={120} mood="wave" /></div>
        <h2 id="first-run-title" className="mt-4 text-[26px] font-extrabold leading-tight">
          {perm === 'denied' ? 'Notifications are blocked' : `Turn on notifications${name ? `, ${name}` : ''}?`}
        </h2>
        <p className="text-2 mx-auto mt-1.5 max-w-[340px] text-[15px]">
          {perm === 'denied' ? 'This browser blocks them for NUUKE. Allow them in the site settings (the icon left of the address bar), then reload.' : r.why}
        </p>
        <div className="fill mt-5 flex items-center gap-3 rounded-[20px] px-3.5 py-3 text-left">
          {/* The mark follows the theme (dark on light glass), so its tile does too. */}
          <span className="fill-2 grid size-[38px] shrink-0 place-items-center rounded-[10px]"><Logo markOnly className="!size-6" /></span>
          <span className="min-w-0 flex-1">
            <span className="flex justify-between text-[13px] font-extrabold"><span>NUUKE</span><span className="text-3 font-semibold">now</span></span>
            <span className="text-2 block truncate text-[14px]">{r.ping}</span>
          </span>
        </div>
        {perm === 'denied' ? (
          <Button variant="primary" size="lg" block className="mt-6" onClick={onDone}>Got it</Button>
        ) : (
          <>
            <Button variant="primary" size="lg" block className="mt-6" icon={<Bell className="size-[18px]" />} loading={asking} onClick={() => void turnOn()}>
              Turn on notifications
            </Button>
            <button type="button" onClick={onDone} className="text-3 mt-4 text-[13px] font-semibold hover:text-[color:var(--text)]">Not now</button>
          </>
        )}
      </motion.div>
    </div>
  );
}

function Onboarding({ onDone }: { onDone: () => void }) {
  const { profile, agent } = useAuth();
  const navigate = useNavigate();
  const role = profile!.role as Exclude<Role, 'client'>;
  const r = ROLE[role] ?? ROLE.production;
  const [step, setStep] = useState(0);
  const [perm, setPerm] = useState<Perm>(null);
  const [asking, setAsking] = useState(false);
  const [built, setBuilt] = useState(0);
  useEffect(() => { void pushPermission().then(setPerm).catch(() => setPerm('unsupported')); }, []);

  const tabs = useMemo(() => tabsFor({
    role, salesLead: !!profile?.is_sales_lead, projectManager: !!profile?.is_project_manager, hasChats: role !== 'setter',
  }), [role, profile?.is_sales_lead, profile?.is_project_manager]);
  const extra = [profile?.is_sales_lead && 'Sales lead', profile?.is_project_manager && 'Project manager', profile?.is_technical_manager && 'Technical manager'].filter(Boolean).join(' · ');

  // The last step ticks itself off, then the way in appears.
  useEffect(() => {
    if (step !== 3) return;
    setBuilt(0);
    const ts = [450, 950, 1450, 1900].map((ms, i) => window.setTimeout(() => setBuilt(i + 1), ms));
    return () => ts.forEach(window.clearTimeout);
  }, [step]);

  const finish = (to?: string) => { onDone(); if (to) navigate(to); };
  const name = firstName(profile?.full_name);
  const bubbles = [
    `Hi${name ? ` ${name}` : ''}! I'm your guide. Three quick things.`,
    'I can tap you on the shoulder when something needs you.',
    'Last one. Put a face to your name.',
    built >= 4 ? 'All set. Let\u2019s go.' : 'Give me a second\u2026',
  ];
  const pushLine = perm === 'granted' ? 'Notifications are on' : 'Notifications off for now';
  const buildList = [`Setting up your ${tabs.length} tabs`, pushLine, 'Your agent is ready', `Opening ${tabs[0]?.label ?? 'your Today'}`];

  const turnOn = async () => {
    setAsking(true);
    try { const on = await turnOnPush(); setPerm(on ? 'granted' : await pushPermission().catch(() => 'denied' as const)); }
    catch { /* they can turn it on later from the bell */ }
    setAsking(false);
    setStep(2);
  };

  return (
    <Layer open label="Getting started" z={79} onClose={() => finish()}>
      <div className="mx-auto flex min-h-full max-w-[520px] flex-col px-5"
        style={{ paddingTop: 'max(28px, calc(env(safe-area-inset-top) + 12px))', paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}>
        <div className="flex items-center gap-3">
          {step > 0 ? <BackButton onClick={() => setStep((s) => Math.max(0, s - 1))} />
            : <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--fill)] opacity-40"><ChevronLeft className="size-5" strokeWidth={2.4} /></span>}
          <div role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={4} aria-valuenow={step + 1}
            className="h-2 flex-1 overflow-hidden rounded-full bg-[#1c1c21]">
            <motion.div className="h-full rounded-full bg-white" initial={false} animate={{ width: `${PROGRESS[step]}%` }}
              transition={{ type: 'spring', stiffness: 170, damping: 18 }} />
          </div>
        </div>

        <div className="mb-[22px] mt-[30px] flex items-end gap-3">
          <Guide />
          <p key={bubbles[step]} className="m-rise min-w-0 rounded-[20px_20px_20px_6px] bg-white px-4 py-3 text-[15px] font-semibold leading-[1.35] text-[#0b0b10]">{bubbles[step]}</p>
        </div>

        {step === 0 && (
          <Step title={<>You're set up as {r.label}</>} sub="Your admin chose this for you, with the pages that go with it.">
            <div className="m-rise flex min-h-[66px] items-center gap-3.5 rounded-[22px] bg-white px-4 py-3.5 text-[#0b0b10] shadow-[0_0_0_3px_#7c5cff]" style={{ animationDelay: '.06s' }}>
              <Tile color={r.tile}>{r.mark}</Tile>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-bold">{r.title}</span>
                <span className="block truncate text-[13px] text-[#6e6e76]">{extra || r.sub}</span>
              </span>
              <span className="m-pop grid size-[26px] shrink-0 place-items-center rounded-full bg-iris" style={{ animationDelay: '.3s' }}><Check /></span>
            </div>
            <p className="m-rise mb-2 mt-5 px-1 text-[13px] font-bold text-[#9a9aa3]" style={{ animationDelay: '.1s' }}>Your tabs</p>
            <div className="grid grid-cols-2 gap-2">
              {tabs.map((t, i) => (
                <div key={t.to} className="m-rise flex h-[58px] items-center gap-3 rounded-[20px] bg-[#121215] px-3.5" style={{ animationDelay: `${0.14 + i * 0.04}s` }}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-[#1c1c21] text-white [&_svg]:size-[18px]">{t.icon}</span>
                  <span className="truncate text-[15px] font-bold">{t.label}</span>
                </div>
              ))}
            </div>
            <p className="m-rise mt-4 px-1 text-[13px] leading-[1.45] text-[#6e6e76]" style={{ animationDelay: '.3s' }}>Something not right? Your admin can change your role.</p>
          </Step>
        )}

        {step === 1 && (
          <Step title="Turn on notifications" sub={r.why}>
            <div className="m-rise flex items-center gap-3 rounded-[20px] bg-[#121215] px-3.5 py-3" style={{ animationDelay: '.06s' }}>
              <span className="grid size-[38px] shrink-0 place-items-center rounded-[10px] border border-[#2c2c33] bg-black"><Logo markOnly className="!size-6" /></span>
              <span className="min-w-0 flex-1">
                <span className="flex justify-between text-[13px] font-extrabold"><span>NUUKE</span><span className="font-semibold text-[#6e6e76]">now</span></span>
                <span className="block truncate text-[14px] text-[#d4d4da]">{r.ping}</span>
              </span>
            </div>
            {perm && perm !== 'prompt' && (
              <div className={clsx('m-rise mt-3 flex items-center gap-3 rounded-[20px] px-4 py-3.5 text-[14px] font-semibold leading-snug',
                perm === 'granted' ? 'bg-[#0d2a20] text-[#5fe3b6]' : 'bg-[#1c1c21] text-[#c9c9d1]')} style={{ animationDelay: '.1s' }}>
                {perm === 'granted' ? <BellRing className="size-5 shrink-0" /> : <BellOff className="size-5 shrink-0" />}
                {perm === 'granted' ? 'Notifications are already on for this device.'
                  : perm === 'denied' ? 'Notifications are off for NUUKE. You can turn them on in your phone\u2019s Settings.'
                  : 'This browser can\u2019t show notifications. On iPhone, add NUUKE to your Home Screen or use the NUUKE app.'}
              </div>
            )}
          </Step>
        )}

        {step === 2 && (
          <Step title="Meet your agent" sub="It's you in NUUKE: in chats, on the leaderboard and up in the corner.">
            <div className="m-pop mx-auto mt-2 grid size-[184px] place-items-center rounded-full bg-[#121215] shadow-[0_0_60px_rgba(124,92,255,0.25)]" style={{ animationDelay: '.08s' }}>
              <Agent config={agent} size={150} mood="wave" />
            </div>
            <button type="button" onClick={() => finish('/me/agent')}
              className="m-press m-rise mx-auto mt-6 flex h-[50px] items-center rounded-full border-[1.5px] border-white/[0.22] px-6 text-[16px] font-semibold" style={{ animationDelay: '.16s' }}>
              Dress up my agent
            </button>
          </Step>
        )}

        {step === 3 && (
          <Step title="Building your Today">
            <div className="grid gap-2.5">
              {buildList.map((l, i) => {
                const ok = built > i, busy = built === i;
                return (
                  <div key={l} className={clsx('m-rise flex items-center gap-3.5 rounded-[20px] p-4 transition-colors duration-300', ok ? 'bg-white text-[#0b0b10]' : 'bg-[#121215] text-white')}
                    style={{ animationDelay: `${i * 0.04}s` }}>
                    <span className="grid size-7 shrink-0 place-items-center">
                      {ok ? <span className="m-pop grid size-7 place-items-center rounded-full bg-mint"><Check ink="#04140d" /></span>
                        : busy ? <span aria-hidden className="size-[22px] animate-spin rounded-full border-[3px] border-[#2a2a30] border-t-iris" />
                        : <span aria-hidden className="size-[22px] rounded-full border-2 border-dashed border-[#3a3a42]" />}
                    </span>
                    <span className="min-w-0 truncate text-[15px] font-bold">{l}</span>
                  </div>
                );
              })}
            </div>
          </Step>
        )}

        <div className="min-h-6 flex-1" />
        {step === 1 && perm === 'prompt' ? (
          <>
            <Pill onClick={() => void turnOn()} disabled={asking}>{asking ? 'Asking…' : 'Turn on notifications'}</Pill>
            <button type="button" onClick={() => setStep(2)} className="m-press mt-1 h-12 w-full rounded-full text-[15px] font-bold text-[#9a9aa3]">Not now</button>
          </>
        ) : step < 3 ? (
          <Pill onClick={() => setStep((s) => s + 1)}>Continue</Pill>
        ) : built >= 4 ? (
          // '/' lands on their own home page (the App's redirect knows who starts where).
          <Pill pop onClick={() => finish('/')}>Open {tabs[0]?.label ?? 'my Today'}</Pill>
        ) : (
          <Pill disabled>Continue</Pill>
        )}
      </div>
    </Layer>
  );
}

function Step({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h1 className="m-rise font-display text-[30px] font-extrabold leading-[1.05] tracking-[-0.03em]">{title}</h1>
      {sub && <p className="m-rise mt-1.5 text-[14px] leading-[1.45] text-[#9a9aa3]" style={{ animationDelay: '.03s' }}>{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** The white 58 px pill; grey until it can work. */
function Pill({ children, onClick, disabled, pop }: { children: ReactNode; onClick?: () => void; disabled?: boolean; pop?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={clsx('m-press h-[58px] w-full shrink-0 rounded-[29px] text-[17px] font-bold transition-colors duration-300', pop && 'm-pop',
        disabled ? 'bg-[#26262b] text-[#8a8a93]' : 'bg-white text-[#0b0b10]')}>
      {children}
    </button>
  );
}

function Tile({ color, children }: { color: string; children: ReactNode }) {
  return <span aria-hidden className="grid size-[38px] shrink-0 place-items-center rounded-[12px] font-display text-[15px] font-extrabold text-white" style={{ background: color }}>{children}</span>;
}

function Check({ ink = '#fff' }: { ink?: string }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

/** The one character in the language: the iris orb. It floats, blinks and talks in a bubble. */
function Guide() {
  const still = useReducedMotion();
  const eye = { animate: still ? undefined : { scaleY: [1, 1, 0.1, 1, 1] }, transition: { duration: 5, times: [0, 0.92, 0.95, 0.98, 1], repeat: Infinity } };
  return (
    <motion.div aria-hidden className="flex size-[58px] flex-none items-center justify-center gap-[9px] rounded-full bg-iris"
      style={{ boxShadow: '0 0 34px rgba(124,92,255,.65), inset -8px -10px 18px rgba(0,0,0,.25), inset 6px 6px 14px rgba(255,255,255,.35)' }}
      animate={still ? undefined : { y: [0, -6, 0] }} transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}>
      <motion.span className="h-[11px] w-[7px] rounded-[4px] bg-white" {...eye} />
      <motion.span className="h-[11px] w-[7px] rounded-[4px] bg-white" {...eye} />
    </motion.div>
  );
}

