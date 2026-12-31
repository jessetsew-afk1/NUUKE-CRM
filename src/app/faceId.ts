/**
 * Face ID (or Touch ID) sign-in in the NUUKE iPhone app.
 *
 * After someone signs in with their password, the app offers to remember it. It is kept in the
 * iPhone's Keychain behind Face ID (this device only, never synced, never sent anywhere), and
 * the next time the sign-in screen opens Face ID signs them straight back in. A password the
 * admin has changed simply stops working: the saved one is forgotten and they sign in once
 * with the new one.
 *
 * It needs the native NativeBiometric plugin in the app. Builds without it, and every browser,
 * just never show any of this.
 */
import { useCallback, useEffect, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '@/app/push';

const SERVER = 'nuuke.space';
/** Whose sign-in is saved on this phone (an email, lower case). Not secret: the password is in the Keychain. */
const ON_KEY = 'nuuke-faceid';
/** Emails that said "Not now", so the offer doesn't come back at every sign-in. */
const NO_KEY = 'nuuke-faceid-no';
const BIOMETRY_ANY = 2;

type Biometry = { isAvailable: boolean; biometryType: number };
interface NativeBiometric {
  isAvailable(o?: { useFallback: boolean }): Promise<Biometry>;
  setCredentials(o: { username: string; password: string; server: string; accessControl?: number }): Promise<void>;
  getSecureCredentials(o: { server: string; reason?: string }): Promise<{ username: string; password: string }>;
  deleteCredentials(o: { server: string }): Promise<void>;
}
const plugin = registerPlugin<NativeBiometric>('NativeBiometric');

const hasPlugin = () =>
  isNativeApp() && !!(window as { Capacitor?: { isPluginAvailable?: (n: string) => boolean } }).Capacitor?.isPluginAvailable?.('NativeBiometric');

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ }
};
const norm = (email: string) => email.trim().toLowerCase();
const declined = (email: string) => (read(NO_KEY) ?? '').split(',').includes(norm(email));

export type FaceId = { available: boolean; label: 'Face ID' | 'Touch ID'; savedFor: string | null };
let cached: Promise<FaceId> | null = null;
const listeners = new Set<() => void>();
const changed = () => { cached = null; listeners.forEach((f) => f()); };

/** Whether this phone can use Face ID here, what it's called, and whose sign-in is saved. */
export function faceIdState(): Promise<FaceId> {
  cached ??= (async (): Promise<FaceId> => {
    const off: FaceId = { available: false, label: 'Face ID', savedFor: null };
    if (!hasPlugin()) return off;
    try {
      const b = await plugin.isAvailable({ useFallback: false });
      // 1 is Touch ID, 2 is Face ID. Anything else (a passcode alone) is not offered.
      if (!b.isAvailable || (b.biometryType !== 1 && b.biometryType !== 2)) return off;
      return { available: true, label: b.biometryType === 1 ? 'Touch ID' : 'Face ID', savedFor: read(ON_KEY) };
    } catch {
      return off;
    }
  })();
  return cached;
}

export function useFaceId() {
  const [state, setState] = useState<FaceId>({ available: false, label: 'Face ID', savedFor: null });
  useEffect(() => {
    let live = true;
    const load = () => { void faceIdState().then((s) => { if (live) setState(s); }); };
    load();
    listeners.add(load);
    return () => { live = false; listeners.delete(load); };
  }, []);
  const turnOff = useCallback(() => forgetFaceId(), []);
  return { ...state, on: state.available && !!state.savedFor, turnOff };
}

/** Saves this sign-in behind Face ID. */
export async function rememberWithFaceId(email: string, password: string) {
  await plugin.setCredentials({ username: email.trim(), password, server: SERVER, accessControl: BIOMETRY_ANY });
  write(ON_KEY, norm(email));
  write(NO_KEY, (read(NO_KEY) ?? '').split(',').filter((e) => e && e !== norm(email)).join(',') || null);
  changed();
}

/** "Not now": don't offer it to this person again on this phone (they can still turn it on from the menu). */
export function declineFaceId(email: string) {
  const list = new Set((read(NO_KEY) ?? '').split(',').filter(Boolean));
  list.add(norm(email));
  write(NO_KEY, [...list].join(','));
}

export async function forgetFaceId() {
  try { await plugin.deleteCredentials({ server: SERVER }); } catch { /* nothing saved */ }
  write(ON_KEY, null);
  changed();
}

/**
 * Right after a password sign-in: what to do about Face ID.
 * 'offer' asks them; 'update' quietly keeps the saved password current (an admin reset it);
 * 'none' leaves it alone.
 */
export async function afterPasswordSignIn(email: string, password: string): Promise<'offer' | 'none'> {
  const s = await faceIdState();
  if (!s.available) return 'none';
  if (s.savedFor === norm(email)) {
    await rememberWithFaceId(email, password).catch(() => {});
    return 'none';
  }
  return declined(email) ? 'none' : 'offer';
}

/** Face ID, then the saved email and password. Null when they cancel or nothing is saved. */
export async function faceIdCredentials(reason = 'Sign in to NUUKE'): Promise<{ email: string; password: string } | null> {
  if (!(await faceIdState()).available || !read(ON_KEY)) return null;
  try {
    const c = await plugin.getSecureCredentials({ server: SERVER, reason });
    return c.username && c.password ? { email: c.username, password: c.password } : null;
  } catch {
    return null;
  }
}

/** Set on sign-out so the sign-in screen doesn't pop Face ID straight back up. Resets when the app reopens. */
let signedOutHere = false;
export const markSignedOut = () => { signedOutHere = true; };
export const mayAutoSignIn = () => !signedOutHere;
