/**
 * The push reminder: until notifications really are on for this device, NUUKE keeps asking, without getting in
 * the way. Three places, for every signed-in role (clients too), in both looks:
 * - a small card at the top of each home screen, whenever they're off (PushReminderCard)
 * - the same row at the top of the notifications page or panel, and an "off" mark on the bell (PushBell)
 * - a sheet that pops up when the app opens, at most every 12 hours after "Not now" (PushReminderHost)
 * The sheet never comes up over the shift gate, the first run or the client's welcome, and it waits for those.
 * When it's blocked, the iPhone app opens NUUKE's notification settings; a browser gets the steps for itself.
 * Coming back with them allowed saves this device straight away and says "Notifications are on".
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { Bell, BellOff, BellRing, Settings, Share, Smartphone } from 'lucide-react';
import { useAuth } from '@/app/auth';
import {
  canAddToHomeScreen, checkPushAgain, isNativeApp, onPushTurnedOn, openNotificationSettings, pushReminderDue, refreshPush,
  snoozePushReminder, turnOnPush, usePushState, type PushState,
} from '@/app/push';
import type { Role } from '@/lib/types';
import { useLook } from '@/m/look';
import { useFirstRunUp, useShiftGateUp } from '@/m/Onboarding';
import { PaperSheet, useScrollLock } from '@/m/sheet';
import { Logo } from '@/shell/Logo';
import { Button, Floating, Panel } from '@/ui/kit';
import { useToast } from '@/ui/toast';

const HOURS_12 = 12 * 3600_000;
const WEEK = 7 * 86400_000;
const homeKey = (uid: string) => `nuuke-push-home:${uid}`;
/** The client's welcome (src/m/client/Welcome.tsx, its key) has been seen here; if storage can't say, it won't show. */
const welcomeSeen = () => { try { return localStorage.getItem('nuuke-client-welcome') === '1'; } catch { return true; } };

/** Why it matters, per role: the sheet's sentence, the card's short line, and a sample alert. */
const WHY: Record<Role, { why: string; short: string; ping: string }> = {
  production: {
    why: 'Turn on notifications so you hear about new samples, late work and client messages the moment they happen.',
    short: 'Hear about new samples, late work and client messages.', ping: 'Marisol asked for changes on Reel 4',
  },
  sales: {
    why: 'Turn on notifications so you hear about new leads, meetings and client messages the moment they happen.',
    short: 'Hear about new leads, meetings and messages.', ping: 'Meeting with Dana in 15 minutes',
  },
  admin: {
    why: 'Turn on notifications so you hear about new yeses, late samples and payments the moment they happen.',
    short: 'Hear about new yeses, late samples and payments.', ping: 'A new sample is waiting for a maker',
  },
  setter: {
    why: 'Turn on notifications so you hear about replies and booked calls the moment they happen.',
    short: 'Hear about replies and booked calls right away.', ping: 'A prospect just replied: \u201cYes, let\u2019s talk\u201d',
  },
  client: {
    why: 'Turn on notifications so you know the moment new clips are ready to review, and when an invoice comes in.',
    short: 'Know the moment new clips are ready to review.', ping: '3 new clips are ready for you',
  },
};
const whyFor = (role: Role | undefined) => WHY[role ?? 'production'] ?? WHY.production;

/** This state is something to act on here (not on, and not a browser that can never get them). */
const actionable = (s: PushState | null): s is Exclude<PushState, 'on'> =>
  !!s && s !== 'on' && (s !== 'unsupported' || canAddToHomeScreen());

/** The state when there's something to do about it, else null. */
export function usePushNeedsYou() {
  const s = usePushState();
  return actionable(s) ? s : null;
}

/** On an iPhone (the app, or NUUKE from the Home Screen), iOS Settings is where notifications are allowed. */
const onIPhone = () => isNativeApp() || /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Where to allow them again, for the browser in use. Short and in the browser's own words. */
function blockedSteps(): string[] {
  const ua = navigator.userAgent;
  const site = window.location.host || 'nuuke.space';
  if (onIPhone()) return ['Open the Settings app.', 'Tap Notifications, then NUUKE.', 'Turn on Allow Notifications.'];
  if (/Edg\//.test(ua)) return ['Click the lock at the left of the address bar.', 'Next to Notifications, choose Allow.', 'Reload the page.'];
  if (/Firefox\//.test(ua)) return ['Click the crossed-out bell at the left of the address bar.', 'Next to Send Notifications, click \u00d7 to clear Blocked.', 'Reload the page, then turn notifications on.'];
  if (/Android/.test(ua) && /Chrome\//.test(ua)) return ['Tap the icon at the left of the address bar.', 'Tap Permissions, then Notifications.', 'Choose Allow, then reload the page.'];
  if (/Chrome\//.test(ua)) return ['Click the icon at the left of the address bar.', 'Turn on Notifications.', 'Reload the page.'];
  if (/Safari\//.test(ua) && /Macintosh/.test(ua)) return ['In the menu bar, choose Safari \u2192 Settings, then Websites.', 'Click Notifications on the left.', `Next to ${site}, choose Allow.`];
  return [`Open this browser\u2019s settings for ${site}.`, 'Allow notifications.', 'Reload the page.'];
}

/** What the card and the panel row say for a state, and what their button does. */
function rowCopy(s: Exclude<PushState, 'on'>, role: Role | undefined) {
  const r = whyFor(role);
  if (s === 'blocked' && isNativeApp()) return { title: 'Notifications are off', sub: 'Tap Notifications, then Allow Notifications.', action: 'Open Settings' as const };
  if (s === 'blocked') return { title: 'Notifications are blocked', sub: onIPhone() ? 'Allow them for NUUKE in your iPhone\u2019s Settings.' : 'Allow them for NUUKE in this browser\u2019s settings.', action: 'Show me' as const };
  if (s === 'unsupported') return { title: 'Get notifications on this iPhone', sub: 'Add NUUKE to your Home Screen.', action: 'How' as const };
  return { title: 'Notifications are off', sub: r.short, action: 'Turn on' as const };
}

/* ------------------------------------------------------------ the buttons' work */
function useTurnOn() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { return await turnOnPush({ announce: true }); }
    catch (e) { toast({ title: 'Couldn\u2019t turn them on', body: (e as Error).message, tone: 'danger' }); return false; }
    finally { setBusy(false); }
  };
  return { busy, run };
}

// The sheet lives in the shell (PushReminderHost); a card's "Show me" opens it.
const openers = new Set<() => void>();
const openSheet = () => openers.forEach((f) => f());

/* ------------------------------------------------------------------ the home card */
/**
 * The home screen's reminder: one small row while notifications are off on this device, gone once they're on.
 * `panel`: the same row at the top of the notifications page (Midnight) or panel (classic).
 */
export function PushReminderCard({ className, panel }: { className?: string; panel?: boolean }) {
  const { profile } = useAuth();
  const { midnight } = useLook();
  const state = usePushNeedsYou();
  const turnOn = useTurnOn();
  if (!state || !profile) return null;
  const c = rowCopy(state, profile.role);
  const act = () => {
    if (c.action === 'Turn on') void turnOn.run();
    else if (c.action === 'Open Settings') openNotificationSettings();
    else openSheet();
  };
  const blocked = state === 'blocked';
  const icon = state === 'unsupported' ? <Smartphone className="size-5" /> : blocked ? <BellOff className="size-5" /> : <Bell className="size-5" />;
  const label = c.action === 'Turn on' ? 'Turn on notifications' : c.action === 'How' ? 'How to add NUUKE to your Home Screen' : c.action === 'Show me' ? 'Show me how to allow notifications' : c.action;

  if (midnight) {
    return (
      <div role="region" aria-label="Notifications" className={clsx('m-rise flex items-center gap-2.5 rounded-[22px] py-3 pl-3 pr-3', panel ? 'bg-[#121215]' : 'glass', className)}>
        <span className={clsx('grid size-9 shrink-0 place-items-center rounded-full [&_svg]:size-[18px]', blocked ? 'bg-[#2a1f08] text-[#ffc46b]' : 'bg-iris/20 text-[#b8a6ff]')}>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-extrabold leading-tight">{c.title}</span>
          <span className="text-2 mt-0.5 block text-[13px] leading-snug">{c.sub}</span>
        </span>
        <button type="button" onClick={act} disabled={turnOn.busy} aria-label={label}
          className="m-press flex h-9 shrink-0 items-center rounded-full bg-white px-3.5 text-[13px] font-extrabold text-[#0b0b10] disabled:opacity-60">
          {turnOn.busy ? 'Asking\u2026' : c.action}
        </button>
      </div>
    );
  }
  const body = (
    <>
      <span className={clsx('grid size-10 shrink-0 place-items-center rounded-2xl', blocked ? 'bg-warn/15 text-warn' : 'bg-iris/15 text-iris')}>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-extrabold leading-tight">{c.title}</div>
        <div className="text-3 mt-0.5 text-[12.5px] leading-snug">{c.sub}</div>
      </div>
      <Button variant={c.action === 'Turn on' ? 'iris' : 'glass'} size="sm" loading={turnOn.busy} aria-label={label} onClick={act}
        icon={c.action === 'Open Settings' ? <Settings className="size-3.5" /> : undefined}>{c.action}</Button>
    </>
  );
  if (panel) return <div role="region" aria-label="Notifications" className={clsx('flex items-center gap-3 rounded-[18px] bg-[var(--fill)] px-3 py-3', className)}>{body}</div>;
  return <Panel role="region" aria-label="Notifications" className={clsx('flex items-center gap-3 !p-4', className)}>{body}</Panel>;
}

/* ------------------------------------------------------------------- the bell */
/** The bell icon for the top bars: crossed out, with a small amber dot, while notifications are off here. */
export function PushBell({ className = 'size-[19px]', strokeWidth }: { className?: string; strokeWidth?: number }) {
  const off = usePushNeedsYou();
  if (!off) return <Bell className={className} strokeWidth={strokeWidth} />;
  return (
    <span className="relative grid place-items-center">
      <BellOff className={className} strokeWidth={strokeWidth} />
      <span aria-hidden className="absolute -bottom-[3px] -right-[3px] size-[9px] rounded-full bg-[#ff9f0a] ring-2 ring-[var(--canvas)]" />
    </span>
  );
}
/** The bell's label, so a screen reader hears that notifications are off too. */
export function usePushBellLabel(base: string) {
  return usePushNeedsYou() ? `${base} (notifications are off on this device)` : base;
}

/* ----------------------------------------------------------- the pop-up, in the shell */
/**
 * Mounted once in the shell, for every role. Pops the reminder up when the app opens (or comes back to the
 * front) and it's due; says "Notifications are on" when they come on through the reminder or Settings.
 */
export function PushReminderHost() {
  const { profile } = useAuth();
  const { midnight } = useLook();
  const state = usePushState();
  const gate = useShiftGateUp();
  const firstRun = useFirstRunUp();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // Each time the app opens or comes back to the front, once its state has been checked again.
  const [opening, setOpening] = useState(0);
  const handled = useRef(0);
  const uid = profile?.id;

  useEffect(() => {
    let live = true;
    void refreshPush().finally(() => { if (live) setOpening((n) => n + 1); });
    const back = () => { if (document.visibilityState === 'visible') void refreshPush(true).finally(() => { if (live) setOpening((n) => n + 1); }); };
    document.addEventListener('visibilitychange', back);
    return () => { live = false; document.removeEventListener('visibilitychange', back); };
  }, []);

  useEffect(() => onPushTurnedOn(() => {
    setOpen(false);
    toast({ title: 'Notifications are on', body: 'NUUKE will let you know the moment something needs you.', tone: 'success' });
  }), [toast]);

  useEffect(() => {
    const f = () => setOpen(true);
    openers.add(f);
    return () => { openers.delete(f); };
  }, []);

  // Is it due? Only at an opening, and only once the shift gate, the first run and the client's welcome are done.
  useEffect(() => {
    if (!uid || !opening || handled.current === opening || gate || firstRun || state === null) return;
    const t = window.setTimeout(() => {
      handled.current = opening;
      if (!actionable(state)) return;
      if (midnight && profile?.role === 'client' && !welcomeSeen()) return; // the welcome asks first
      const due = state === 'unsupported' ? pushReminderDue(uid, WEEK, homeKey(uid)) : pushReminderDue(uid, HOURS_12);
      if (due) setOpen(true);
    }, 1200);
    return () => window.clearTimeout(t);
  }, [uid, opening, gate, firstRun, state, midnight, profile?.role]);

  // Turned on (or can't be any more): nothing left to remind.
  useEffect(() => { if (open && !actionable(state)) setOpen(false); }, [open, state]);
  // Never over the gate or the first run (a sheet opened from a card closes if one of those comes up).
  const show = open && !gate && !firstRun && actionable(state) && !!uid;

  const later = () => {
    if (uid) snoozePushReminder(uid, state === 'unsupported' ? homeKey(uid) : undefined);
    setOpen(false);
  };
  if (!profile) return null;
  return <ReminderSheet open={show} state={actionable(state) ? state : 'ask'} role={profile.role} midnight={midnight} onLater={later} />;
}

/* ------------------------------------------------------------------ the sheet */
function ReminderSheet({ open, state, role, midnight, onLater }:
  { open: boolean; state: Exclude<PushState, 'on'>; role: Role; midnight: boolean; onLater: () => void }) {
  const toast = useToast();
  const turnOn = useTurnOn();
  const [checking, setChecking] = useState(false);
  const r = whyFor(role);
  const native = isNativeApp();

  const primary = async () => {
    if (state === 'ask' || state === 'off') {
      // Yes: the sheet closes as they come on. No (or the prompt was dismissed): it waits until next time.
      if (!(await turnOn.run())) onLater();
    } else if (state === 'blocked' && native) {
      onLater();
      openNotificationSettings();
    } else if (state === 'blocked') {
      setChecking(true);
      const s = await checkPushAgain().catch(() => state);
      setChecking(false);
      if (s === 'blocked') toast({ title: 'Still blocked', body: 'Follow the steps above, then check again.', tone: 'warning' });
    } else {
      onLater();
    }
  };

  const title = state === 'unsupported' ? 'Add NUUKE to your Home Screen' : state === 'blocked' && !native ? 'Notifications are blocked' : 'Notifications are off';
  const body = state === 'unsupported' ? 'On an iPhone, notifications come through NUUKE on your Home Screen. It takes a few seconds.' : r.why;
  const steps = state === 'unsupported'
    ? [<>Tap <Share className="mx-0.5 inline size-4 -translate-y-0.5" aria-label="Share" /> Share at the bottom of Safari.</>, 'Tap Add to Home Screen, then Add.', 'Open NUUKE from your Home Screen and turn on notifications.']
    : state === 'blocked' && !native ? blockedSteps() : null;
  const action = state === 'unsupported' ? 'Got it' : state === 'blocked' ? (native ? 'Open Settings' : 'Check again') : 'Turn on notifications';
  const busy = turnOn.busy || checking;
  const note = state === 'blocked' && native ? 'Tap Notifications, then Allow Notifications.' : null;

  if (midnight) {
    return (
      <PaperSheet open={open} onClose={onLater} label={title} z={86}>
        <div className="pb-1 pt-1">
          <span className={clsx('grid size-12 place-items-center rounded-full', state === 'blocked' ? 'bg-[#fff1dc] text-[#a65a00]' : 'bg-[#efeaff] text-[#4b2fd6]')}>
            {state === 'unsupported' ? <Smartphone className="size-6" /> : state === 'blocked' ? <BellOff className="size-6" /> : <BellRing className="size-6" />}
          </span>
          <h2 className="m-display mt-3.5 text-[28px] leading-[1.08] tracking-[-0.035em]">{title}</h2>
          <p className="mt-2 text-[15px] leading-snug text-[#6e6e76]">{body}</p>
          {steps ? <Steps steps={steps} paper /> : <Preview ping={r.ping} paper />}
          <div className="mt-5 grid gap-2">
            <button type="button" onClick={() => void primary()} disabled={busy}
              className="m-press flex h-14 w-full items-center justify-center gap-2 rounded-[28px] bg-[#0b0b10] text-[16px] font-bold text-white outline-none focus-visible:ring-[3px] focus-visible:ring-iris focus-visible:ring-offset-2 disabled:opacity-60">
              {state === 'blocked' && native && <Settings className="size-[18px]" />}
              {state !== 'blocked' && state !== 'unsupported' && <Bell className="size-[18px]" />}
              {turnOn.busy ? 'Asking\u2026' : checking ? 'Checking\u2026' : action}
            </button>
            {note && <p className="px-2 pb-1 text-center text-[13px] font-semibold text-[#6e6e76]">{note}</p>}
            {state !== 'unsupported' && (
              <button type="button" onClick={onLater}
                className="m-press h-14 w-full rounded-[28px] bg-[#f2f2f5] text-[16px] font-bold text-[#0b0b10] outline-none focus-visible:ring-[3px] focus-visible:ring-iris">
                Not now
              </button>
            )}
          </div>
        </div>
      </PaperSheet>
    );
  }
  return (
    <ClassicCard open={open} onClose={onLater} label={title}>
      <span className={clsx('mx-auto grid size-16 place-items-center rounded-[22px]', state === 'blocked' ? 'bg-warn/15 text-warn' : 'bg-iris/15 text-iris')}>
        {state === 'unsupported' ? <Smartphone className="size-8" /> : state === 'blocked' ? <BellOff className="size-8" /> : <BellRing className="size-8" />}
      </span>
      <h2 id="push-reminder-title" className="mt-4 text-[24px] font-extrabold leading-tight">{title}</h2>
      <p className="text-2 mx-auto mt-1.5 max-w-[360px] text-[15px]">{body}</p>
      {steps ? <Steps steps={steps} /> : <Preview ping={r.ping} />}
      <Button variant="primary" size="lg" block className="mt-6" loading={busy} onClick={() => void primary()}
        icon={state === 'blocked' && native ? <Settings className="size-[18px]" /> : state === 'ask' || state === 'off' ? <Bell className="size-[18px]" /> : undefined}>
        {action}
      </Button>
      {note && <p className="text-3 mt-2.5 text-[13px] font-semibold">{note}</p>}
      {state !== 'unsupported' && (
        <button type="button" onClick={onLater} className="text-3 mt-4 text-[13px] font-semibold hover:text-[color:var(--text)]">Not now</button>
      )}
    </ClassicCard>
  );
}

/** A sample of what they'd get: a NUUKE alert as the phone or computer shows it. */
function Preview({ ping, paper }: { ping: string; paper?: boolean }) {
  return (
    <div aria-hidden className={clsx('mt-4 flex items-center gap-3 rounded-[20px] px-3.5 py-3 text-left', paper ? 'bg-[#f2f2f5]' : 'fill')}>
      <span className={clsx('grid size-[38px] shrink-0 place-items-center rounded-[10px]', paper ? 'bg-[#0b0b10]' : 'fill-2')}><Logo markOnly className="!size-6" /></span>
      <span className="min-w-0 flex-1">
        <span className="flex justify-between text-[13px] font-extrabold"><span>NUUKE</span><span className={clsx('font-semibold', paper ? 'text-[#9a9aa3]' : 'text-3')}>now</span></span>
        <span className={clsx('block truncate text-[14px]', paper ? 'text-[#45454d]' : 'text-2')}>{ping}</span>
      </span>
    </div>
  );
}

function Steps({ steps, paper }: { steps: ReactNode[]; paper?: boolean }) {
  return (
    <ol className={clsx('mt-4 grid gap-2 rounded-[20px] p-3.5 text-left', paper ? 'bg-[#f2f2f5]' : 'fill')}>
      {steps.map((s, i) => (
        <li key={i} className="flex items-start gap-3 text-[14px] font-semibold leading-snug">
          <span className={clsx('grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-extrabold', paper ? 'bg-[#0b0b10] text-white' : 'bg-[var(--btn)] text-[color:var(--btn-text)]')}>{i + 1}</span>
          <span className="pt-0.5">{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** The classic look's card over the page, like the first run's and the clock-in's. */
function ClassicCard({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  useScrollLock(open);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open]);
  return (
    <Floating>
      <AnimatePresence>
        {open && (
          // Above the notifications panel (z-80), whose row can open it; below confirm dialogs (z-95).
          <div className="fixed inset-0 z-[88] grid place-items-center p-4">
            <motion.div className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-xl" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
            <motion.div role="dialog" aria-modal="true" aria-label={label}
              initial={{ opacity: 0, y: 30, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 260, damping: 26 }}
              className="glass-strong relative max-h-[calc(100dvh-32px)] w-full max-w-[440px] overflow-y-auto rounded-[34px] p-8 text-center">
              {children}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </Floating>
  );
}
