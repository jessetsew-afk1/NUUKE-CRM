/**
 * Signing in, shared by both looks of the sign-in page: the email and password the admin gave,
 * or, in the iPhone app once it's set up, Face ID (which signs in with the same saved password).
 */
import { useCallback, useState } from 'react';
import { useAuth } from '@/app/auth';
import { afterPasswordSignIn, declineFaceId, faceIdCredentials, faceIdState, forgetFaceId, rememberWithFaceId } from '@/app/faceId';

/** Where people go when they've forgotten their password: the admin resets it. */
export const RESET_MAIL = `mailto:jesse@nuuke.us?subject=${encodeURIComponent('Please reset my NUUKE password')}`;

type Hooks = {
  fail?: () => void;
  charge?: (on: boolean) => void;
  beforeEnter?: () => Promise<void>;
  /** Asked once the password is accepted, before the app opens: "Use Face ID next time?" Resolve true for yes. */
  askFaceId?: (label: string) => Promise<boolean>;
};

/** `on` lets the page react: the classic orb charges, shakes and warps; Midnight just fades. */
export function useSignInFlow(on: Hooks = {}) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => {
    setError((err as Error).message);
    on.fail?.();
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setBusy(true);
    on.charge?.(true);
    const typed = { email: email.trim(), password };
    try {
      await signIn(typed.email, typed.password, {
        beforeEnter: async () => {
          // The password worked: offer Face ID (iPhone app only), or keep a saved one current.
          if (on.askFaceId && (await afterPasswordSignIn(typed.email, typed.password)) === 'offer') {
            const { label } = await faceIdState();
            if (await on.askFaceId(label)) await rememberWithFaceId(typed.email, typed.password).catch(() => {});
            else declineFaceId(typed.email);
          }
          await on.beforeEnter?.();
        },
      });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
      on.charge?.(false);
    }
  };

  /** Face ID, then straight in. Quiet when they cancel. */
  const faceIdSignIn = useCallback(async () => {
    const saved = await faceIdCredentials();
    if (!saved) return false;
    setError(null);
    setEmail(saved.email);
    setBusy(true);
    on.charge?.(true);
    try {
      await signIn(saved.email, saved.password, { beforeEnter: on.beforeEnter });
      return true;
    } catch (err) {
      if ((err as { wrongPassword?: boolean }).wrongPassword) {
        // The admin changed the password since it was saved.
        await forgetFaceId();
        fail(new Error('Your password has changed. Sign in with the new one and you can turn Face ID back on.'));
      } else {
        fail(err);
      }
      return false;
    } finally {
      setBusy(false);
      on.charge?.(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn]);

  return { email, setEmail, password, setPassword, busy, error, submit, faceIdSignIn };
}
