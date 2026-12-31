/**
 * Midnight's way in (the "Main" board): a full-bleed welcome with the aurora glow, then the
 * same sign-in as the classic page on a white sheet over it. "I'm new at NUUKE" explains that
 * the team makes every account (there is no sign-up) and how to reach them.
 *
 * In the iPhone app, once Face ID is set up, the welcome asks for Face ID by itself and signs
 * straight in; the password is always there under it.
 */
import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import clsx from 'clsx';
import { Eye, EyeOff, Mail, ScanFace } from 'lucide-react';
import { mayAutoSignIn, useFaceId } from '@/app/faceId';
import { RESET_MAIL, useSignInFlow } from '@/app/signIn';
import { Logo } from '@/shell/Logo';
import { PaperSheet } from './sheet';

const TEAM_EMAIL = 'jesse@nuuke.us';
const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export function MidnightLogin() {
  const [sheet, setSheet] = useState<null | 'signin' | 'new'>(null);
  const [leaving, setLeaving] = useState(false);
  const [shakes, setShakes] = useState(0);
  // "Use Face ID next time?", asked on the sheet once the password has worked.
  const [ask, setAsk] = useState<null | { label: string; answer: (yes: boolean) => void }>(null);
  const faceId = useFaceId();
  const flow = useSignInFlow({
    // The sheet comes back (if it had sunk) so the reason is on screen.
    fail: () => { setLeaving(false); setSheet('signin'); setShakes((n) => n + 1); navigator.vibrate?.([12, 40, 12]); },
    // Accepted: the sheet sinks and the welcome fades before the app takes over.
    beforeEnter: async () => { setSheet(null); setLeaving(true); await new Promise((r) => window.setTimeout(r, 420)); },
    askFaceId: (label) => new Promise<boolean>((resolve) => {
      setSheet('signin');
      setAsk({ label, answer: (yes) => { setAsk(null); resolve(yes); } });
    }),
  });

  // Opening the app signed out with Face ID set up: ask for it straight away (not after signing out here).
  const tried = useRef(false);
  const faceIdSignIn = useRef(flow.faceIdSignIn);
  faceIdSignIn.current = flow.faceIdSignIn;
  useEffect(() => {
    if (!faceId.on || tried.current || !mayAutoSignIn()) return;
    const t = window.setTimeout(() => { tried.current = true; void faceIdSignIn.current(); }, 450);
    return () => window.clearTimeout(t);
  }, [faceId.on]);

  return (
    <motion.main
      className="relative z-10 flex min-h-dvh flex-col overflow-x-clip bg-black px-6 text-white"
      style={{ paddingTop: 'calc(env(safe-area-inset-top) + 28px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}
      animate={{ opacity: leaving ? 0 : 1, scale: leaving ? 1.03 : 1 }}
      transition={{ duration: 0.45, ease: [0.32, 0.72, 0, 1] }}
    >
      <Glow />
      <div className="relative mx-auto flex w-full max-w-[480px] flex-1 flex-col">
        <Logo className="m-rise !h-[25px] self-start" />
        <div className="min-h-10 flex-1" />
        <h1 className="m-rise relative font-display text-[clamp(40px,12.9vw,54px)] font-black leading-[0.98] tracking-[-0.045em]" style={{ animationDelay: '.08s' }}>
          Where the whole studio <span className="text-[#9a9aa3]">gets things done.</span>
        </h1>
        <p className="m-rise relative mb-8 mt-4 text-[16px] leading-[1.45] text-[#9a9aa3]" style={{ animationDelay: '.16s' }}>
          Calls, projects, clients and pay, in one calm place.
        </p>
        {faceId.on ? <>
          <button type="button" onClick={() => void flow.faceIdSignIn()} disabled={flow.busy}
            className="m-press m-rise flex h-[58px] w-full shrink-0 items-center justify-center gap-2.5 rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]" style={{ animationDelay: '.22s' }}>
            {flow.busy ? <span aria-hidden className="size-[18px] animate-spin rounded-full border-[2.5px] border-black/15 border-t-[#0b0b10]" /> : <ScanFace className="size-5" strokeWidth={2.2} />}
            {flow.busy ? 'Signing in…' : `Sign in with ${faceId.label}`}
          </button>
          <button type="button" onClick={() => setSheet('signin')}
            className="m-press m-rise mt-3 h-[58px] w-full shrink-0 rounded-[29px] border-[1.5px] border-white/[0.22] text-[17px] font-semibold text-white" style={{ animationDelay: '.28s' }}>
            Use my password
          </button>
        </> : <>
          <button type="button" onClick={() => setSheet('signin')}
            className="m-press m-rise h-[58px] w-full shrink-0 rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]" style={{ animationDelay: '.22s' }}>
            Sign in
          </button>
          <button type="button" onClick={() => setSheet('new')}
            className="m-press m-rise mt-3 h-[58px] w-full shrink-0 rounded-[29px] border-[1.5px] border-white/[0.22] text-[17px] font-semibold text-white" style={{ animationDelay: '.28s' }}>
            I'm new at NUUKE
          </button>
        </>}
        {flow.error && !sheet && (
          <p role="alert" className="m-shake mt-3 rounded-[18px] bg-[#3a1514] px-4 py-3 text-center text-[14px] font-semibold leading-snug text-[#ffb4ab]">{flow.error}</p>
        )}
        <p className="m-rise mt-[18px] text-center text-[12px] text-[#8a8a93]" style={{ animationDelay: '.32s' }}>
          By continuing you agree to our <a href="/privacy.html" target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-white">privacy policy</a>
          {' and '}<a href="/terms.html" target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-white">terms</a>.
        </p>
      </div>

      <PaperSheet open={sheet === 'signin'} onClose={() => { ask?.answer(false); setSheet(null); }} label={ask ? ask.label : 'Sign in'}
        footer={ask ? <>
          <button type="button" onClick={() => ask.answer(true)}
            className="m-press flex h-[58px] w-full items-center justify-center gap-2.5 rounded-[29px] bg-[#0b0b10] text-[17px] font-bold text-white">
            <ScanFace className="size-5" strokeWidth={2.2} />Use {ask.label}
          </button>
          <button type="button" onClick={() => ask.answer(false)} className="m-press mt-1 h-12 w-full rounded-full text-[15px] font-bold text-[#6e6e76]">
            Not now
          </button>
        </> : <SignInButton flow={flow} />}>
        {ask ? <FaceIdOffer label={ask.label} /> : <SignInForm flow={flow} shakes={shakes} />}
      </PaperSheet>

      <PaperSheet open={sheet === 'new'} onClose={() => setSheet(null)} label="New at NUUKE"
        footer={<>
          <a href={`mailto:${TEAM_EMAIL}?subject=${encodeURIComponent('Please set me up on NUUKE')}`}
            className="m-press flex h-[58px] w-full items-center justify-center rounded-[29px] bg-[#0b0b10] text-[17px] font-bold text-white">
            Email the NUUKE team
          </a>
          <button type="button" onClick={() => setSheet('signin')} className="m-press mt-1 h-12 w-full rounded-full text-[15px] font-bold text-[#6e6e76]">
            I have an account · Sign in
          </button>
        </>}>
        <div className="pb-2 pt-1">
          <h2 className="m-word font-display text-[30px] font-extrabold leading-[1.05] tracking-[-0.03em]">New at NUUKE?</h2>
          <p className="m-word mt-2 text-[15px] leading-[1.5] text-[#6e6e76]" style={{ animationDelay: '.04s' }}>
            Accounts are made by the NUUKE team, with the right access for your job, so there's nothing to sign up for.
            Joining the team, or a client waiting on your invite? Get in touch and we'll set you up.
          </p>
          <a href={`mailto:${TEAM_EMAIL}`} className="m-press m-word mt-5 flex items-center gap-3 rounded-[22px] bg-[#f2f2f5] px-4 py-3.5" style={{ animationDelay: '.08s' }}>
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-[#0b0b10] shadow-[0_1px_3px_rgba(0,0,0,0.08)]"><Mail className="size-[18px]" strokeWidth={2.2} /></span>
            <span className="min-w-0">
              <span className="block text-[12px] font-semibold text-[#6e6e76]">The NUUKE team</span>
              <span className="block truncate text-[16px] font-bold">{TEAM_EMAIL}</span>
            </span>
          </a>
          <p className="m-word mt-4 text-[13px] leading-[1.45] text-[#6e6e76]" style={{ animationDelay: '.12s' }}>
            Once you're set up you'll get an email. Come back here and tap Sign in.
          </p>
        </div>
      </PaperSheet>
    </motion.main>
  );
}

type Flow = ReturnType<typeof useSignInFlow>;
const FORM_ID = 'm-signin';

const canSubmit = (f: Flow) => looksLikeEmail(f.email) && f.password.length > 0;

/** The sheet's main action, pinned under the form (it submits it from outside). Grey until it can work. */
function SignInButton({ flow }: { flow: Flow }) {
  const ready = canSubmit(flow);
  return (
    <button type="submit" form={FORM_ID} disabled={!ready || flow.busy}
      className={clsx('m-press flex h-[58px] w-full items-center justify-center gap-2.5 rounded-[29px] text-[17px] font-bold transition-colors duration-300',
        ready || flow.busy ? 'bg-[#0b0b10] text-white' : 'bg-[#e7e7ec] text-[#8a8a93]')}>
      {flow.busy && <span aria-hidden className="size-[18px] animate-spin rounded-full border-[2.5px] border-white/30 border-t-white" />}
      {flow.busy ? 'Signing in…' : 'Sign in'}
    </button>
  );
}

function SignInForm({ flow, shakes }: { flow: Flow; shakes: number }) {
  const { email, setEmail, password, setPassword, error, submit } = flow;
  const [show, setShow] = useState(false);
  return (
    <form id={FORM_ID} onSubmit={submit} className="pb-1 pt-1" noValidate>
      <h2 className="font-display text-[30px] font-extrabold leading-[1.05] tracking-[-0.03em]">Sign in</h2>
      <p className="mt-1.5 text-[15px] leading-[1.45] text-[#6e6e76]">Use the email and password your admin gave you.</p>

      <div className="mt-5 grid gap-2.5">
        <PaperField label="Email" valid={looksLikeEmail(email)} type="email" autoComplete="username" inputMode="email" autoCapitalize="none" autoCorrect="off"
          spellCheck={false} enterKeyHint="next" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@nuuke.us" />
        <PaperField label="Password" valid={password.length > 0} type={show ? 'text' : 'password'} autoComplete="current-password" enterKeyHint="go" required
          value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••"
          trailing={
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
              className="m-press -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-[#6e6e76]">
              {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
            </button>
          } />
      </div>

      {error && (
        <p key={shakes} role="alert" className="m-shake mt-3 rounded-[18px] bg-[#ffe5e3] px-4 py-3 text-[14px] font-semibold leading-snug text-[#b3261e]">{error}</p>
      )}

      <div className="mt-2 flex justify-center text-[14px] font-bold text-[#6e6e76]">
        <LinkButton onClick={() => { window.location.href = RESET_MAIL; }}>Forgot your password?</LinkButton>
      </div>
    </form>
  );
}

/** "Use Face ID next time?", once the password has worked. */
function FaceIdOffer({ label }: { label: string }) {
  return (
    <div className="pb-2 pt-1">
      <span className="m-word grid size-14 place-items-center rounded-[20px] bg-[#f2f2f5] text-[#0b0b10]"><ScanFace className="size-7" strokeWidth={2} /></span>
      <h2 className="m-word mt-4 font-display text-[30px] font-extrabold leading-[1.05] tracking-[-0.03em]" style={{ animationDelay: '.04s' }}>
        Sign in with {label} next time?
      </h2>
      <p className="m-word mt-2 text-[15px] leading-[1.5] text-[#6e6e76]" style={{ animationDelay: '.08s' }}>
        Your password stays on this iPhone, locked behind {label}, so opening NUUKE signs you straight in.
        You can turn it off any time from your menu.
      </p>
    </div>
  );
}

function LinkButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button type="button" disabled={disabled} onClick={onClick} className="m-press h-11 rounded-full px-3 hover:text-[#0b0b10] disabled:opacity-50">{children}</button>;
}

/** The designs' text field: label inside, an iris ring once what's in it can work. 16 px+ so iOS doesn't zoom. */
function PaperField({ label, valid, trailing, className, ...input }:
  InputHTMLAttributes<HTMLInputElement> & { label: string; valid?: boolean; trailing?: ReactNode }) {
  const [focus, setFocus] = useState(false);
  return (
    <label className={clsx('flex items-center gap-2 rounded-[22px] bg-[#f2f2f5] px-[18px] py-2.5 transition-shadow duration-200',
      valid ? 'shadow-[0_0_0_3px_#7c5cff]' : focus ? 'shadow-[0_0_0_3px_#d9d4ff]' : '', className)}>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-semibold text-[#6e6e76]">{label}</span>
        <input {...input} onFocus={(e) => { setFocus(true); input.onFocus?.(e); }} onBlur={(e) => { setFocus(false); input.onBlur?.(e); }}
          className="block h-7 w-full min-w-0 border-0 bg-transparent p-0 text-[18px] font-semibold text-[#0b0b10] outline-none placeholder:text-[#b4b4bc]" />
      </span>
      {trailing}
    </label>
  );
}

/** The welcome's aurora: three soft orbs that drift and breathe (still for anyone who asks for less motion). */
function Glow() {
  const still = useReducedMotion();
  const orbs = [
    { l: 30, t: 10, s: 190, c: '#7c5cff', b: 48, o: 0.7, d: 6 },
    { l: 140, t: 90, s: 150, c: '#34d3a0', b: 52, o: 0.45, d: 6.8 },
    { l: 60, t: 150, s: 130, c: '#ff9a6b', b: 50, o: 0.4, d: 7.4 },
  ];
  // Fade the glow in after first paint so the blur never flashes in hard.
  const [on, setOn] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setOn(true), 30); return () => window.clearTimeout(t); }, []);
  return (
    <div aria-hidden className="pointer-events-none absolute left-1/2 top-[30%] size-[320px] -translate-x-1/2 transition-opacity duration-1000" style={{ opacity: on ? 1 : 0 }}>
      {orbs.map((o, i) => (
        <motion.div key={i} className="absolute rounded-full"
          style={{ left: o.l, top: o.t, width: o.s, height: o.s, background: o.c, filter: `blur(${o.b}px)`, opacity: o.o }}
          animate={still ? undefined : { x: [0, 8, 0], y: [0, -10, 0], scale: [1, 1.08, 1] }}
          transition={{ duration: o.d, repeat: Infinity, ease: 'easeInOut', delay: i * 0.7 }} />
      ))}
    </div>
  );
}
