/**
 * Signing in, shared by both looks of the sign-in page: email and password, or an emailed
 * 6-digit code (the iPhone app starts on the code; "Use a password instead" is always there).
 */
import { useState } from 'react';
import { useAuth } from '@/app/auth';
import { isNativeApp } from '@/app/push';

/** 'password', or the emailed-code flow: ask for the email, then enter the 6-digit code. */
export type Mode = 'password' | 'code' | 'enter';

async function sendCode(email: string) {
  const res = await fetch('/.netlify/functions/login-code', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: email.trim() }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? 'Couldn\'t send a code right now. Try again.');
}

/** `on` lets the page react: the classic orb charges, shakes and warps; Midnight just fades. */
export function useSignInFlow(on: { fail?: () => void; charge?: (on: boolean) => void; beforeEnter?: () => Promise<void> } = {}) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Clients in the iPhone app sign in with an emailed code; the team keeps passwords (either works for anyone).
  const [mode, setMode] = useState<Mode>(() => (isNativeApp() ? 'code' : 'password'));
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => {
    setError((err as Error).message);
    on.fail?.();
  };

  const askForCode = async () => {
    setError(null);
    setBusy(true);
    try { await sendCode(email); setCode(''); setMode('enter'); }
    catch (err) { fail(err); }
    finally { setBusy(false); }
  };

  const submit = async (e?: React.FormEvent, typed = code) => {
    e?.preventDefault();
    if (mode === 'code') return askForCode();
    setError(null);
    setBusy(true);
    on.charge?.(true);
    try {
      await signIn(email, mode === 'enter' ? typed : password, { code: mode === 'enter', beforeEnter: on.beforeEnter });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
      on.charge?.(false);
    }
  };

  const switchTo = (m: Mode) => { setError(null); setMode(m); };
  return { email, setEmail, password, setPassword, mode, switchTo, code, setCode, busy, error, askForCode, submit };
}
