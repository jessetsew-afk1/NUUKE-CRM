/**
 * Push notifications: the phone or computer shows CRM alerts even when the CRM is closed.
 * One tap on "Turn on notifications" asks the browser, saves the device, and that's it.
 * On an iPhone this works once NUUKE is added to the Home Screen (iOS 16.4 or newer),
 * or in the NUUKE iPhone app, where it uses Apple's own push (APNs) instead of web push.
 */
import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { call } from '@/lib/supabase';
import { Button, Panel } from '@/ui/kit';
import { useToast } from '@/ui/toast';

/** Public half of the signing key (the private half is in Supabase Vault). */
const VAPID_PUBLIC = 'BGJeNeHZ8-X_jesxvis3qx3Faf-xm0Dyk6aC0n6OargeHzsgpL1xYBWCpMc0Dqol0QdBIzKCI3tMrVUnwrdvuKU';
const ON_KEY = 'nuuke.push';

/** Running inside the NUUKE iPhone app (the native shell around nuuke.space), not a browser. */
export const isNativeApp = () =>
  typeof window !== 'undefined' && !!(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** True once this device sends alerts through push (then the in-page desktop alert stays quiet). */
export const pushOn = () => {
  try { return localStorage.getItem(ON_KEY) === '1' && (isNativeApp() || Notification.permission === 'granted'); } catch { return false; }
};

export function registerServiceWorker() {
  if (!pushSupported() || import.meta.env.DEV) return;
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

/* ------------------------------------------------------------------ a tapped push */
/** Fired when a tapped push marked its notification read, so the bell and list catch up. */
export const NOTIFICATIONS_CHANGED = 'nuuke:notifications-changed';
/** The address parameter public/sw.js adds when a tap has to load the page: ?nid=<notification id>. */
export const PUSH_PARAM = 'nid';

/** The notification id a push carries (`nid`, a string; older pushes have none). */
export function pushId(nid: unknown): number | null {
  const t = typeof nid === 'number' ? String(nid) : typeof nid === 'string' ? nid.trim() : '';
  if (!/^\d{1,15}$/.test(t)) return null;
  const id = Number(t);
  return id > 0 ? id : null;
}

/** Tapping a push read it: marks that notification read. Quietly does nothing without an id or a session. */
export async function markPushRead(nid: unknown): Promise<boolean> {
  const id = pushId(nid);
  if (id == null) return false;
  try { await call('mark_notifications_read', { p_ids: [id] }); } catch { return false; }
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  return true;
}

let tapped: string | null = null;
/**
 * Before the app starts: a tap that had to load the page arrives as ?nid=<id>. Keep the id for after sign-in and
 * take it off the address, so the link reads as it was sent.
 */
export function takeTappedPush() {
  try {
    const url = new URL(window.location.href);
    const nid = url.searchParams.get(PUSH_PARAM);
    if (nid == null) return;
    tapped = nid;
    url.searchParams.delete(PUSH_PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  } catch { /* an odd address: leave it */ }
}
/** The id from takeTappedPush, once (NotificationsProvider marks it read when someone is signed in). */
export function consumeTappedPush() {
  const v = tapped;
  tapped = null;
  return v;
}

const keyBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const deviceName = () => {
  const ua = navigator.userAgent;
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /mac/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : 'Computer';
  const br = /edg\//i.test(ua) ? 'Edge' : /chrome/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : /firefox/i.test(ua) ? 'Firefox' : '';
  return [os, br].filter(Boolean).join(' · ');
};

/** Subscribes this device and saves it for the signed-in person. */
export async function enablePush() {
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) }));
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await call('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_device: deviceName() });
  try { localStorage.setItem(ON_KEY, '1'); } catch { /* private mode */ }
}

type Perm = 'granted' | 'denied' | 'prompt';
// The plugin is a Proxy that answers every property, `then` included. If a promise resolved to it, the promise would
// call "PushNotifications.then()", which iOS doesn't have, and wait forever. So it's handed over inside an object.
const nativePush = () => import('@capacitor/push-notifications').then((m) => ({ P: m.PushNotifications }));
let nativeWired = false;

/** iPhone app: asks iOS (only when `ask`), registers with Apple, saves this phone's token. Taps open the alert's page and mark it read. */
async function enableNativePush(ask: boolean): Promise<Perm> {
  const { P } = await nativePush();
  let perm = (await P.checkPermissions()).receive;
  if (perm !== 'granted' && perm !== 'denied' && ask) perm = (await P.requestPermissions()).receive;
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'prompt';
  if (!nativeWired) {
    nativeWired = true;
    await P.addListener('registration', ({ value }) => {
      void call('save_apns_token', { p_token: value, p_device: `${deviceName()} app` })
        .then(() => { try { localStorage.setItem(ON_KEY, '1'); } catch { /* private mode */ } })
        .catch(() => {});
    });
    await P.addListener('pushNotificationActionPerformed', ({ notification }) => {
      const data = notification.data as { link?: unknown; nid?: unknown } | undefined;
      // The push names its notification (nid): tapping it reads it. Older pushes have no nid.
      void markPushRead(data?.nid);
      const link = data?.link;
      if (typeof link === 'string' && link.startsWith('/')) {
        window.history.pushState({}, '', link);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    });
  }
  await P.register();
  return 'granted';
}

/** Already allowed on this device (e.g. after signing in again): quietly make sure it's saved. */
export function useKeepPushSaved(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    if (isNativeApp()) { void enableNativePush(false).catch(() => {}); return; }
    if (!pushSupported() || Notification.permission !== 'granted') return;
    void enablePush().catch(() => {});
  }, [signedIn]);
}

/** Whether this device could be asked for notifications right now ('prompt'), or already answered. */
export async function pushPermission(): Promise<Perm | 'unsupported'> {
  if (isNativeApp()) {
    const { receive } = await (await nativePush()).P.checkPermissions();
    return receive === 'granted' || receive === 'denied' ? receive : 'prompt';
  }
  if (!pushSupported()) return 'unsupported';
  return Notification.permission === 'default' ? 'prompt' : Notification.permission;
}

/** Asks for notifications (iPhone app or browser) and saves this device. True when they're on. */
export async function turnOnPush(): Promise<boolean> {
  if (isNativeApp()) return (await enableNativePush(true)) === 'granted';
  if (!pushSupported()) return false;
  const p = await Notification.requestPermission();
  if (p === 'granted') await enablePush();
  return p === 'granted';
}

/** "Turn on notifications": a small button for headers, or a card for home screens. */
export function PushToggle({ variant = 'button' }: { variant?: 'button' | 'card' }) {
  return isNativeApp() ? <NativeToggle variant={variant} /> : pushSupported() ? <WebToggle variant={variant} /> : null;
}

function WebToggle({ variant }: { variant: 'button' | 'card' }) {
  const [perm, setPerm] = useState<Perm>(Notification.permission === 'default' ? 'prompt' : Notification.permission);
  return <ToggleView variant={variant} perm={perm} turnOn={async () => {
    const p = await Notification.requestPermission();
    setPerm(p === 'default' ? 'prompt' : p);
    if (p === 'granted') await enablePush();
    return p === 'granted';
  }} />;
}

function NativeToggle({ variant }: { variant: 'button' | 'card' }) {
  const [perm, setPerm] = useState<Perm | null>(null);
  useEffect(() => {
    let live = true;
    void nativePush().then(({ P }) => P.checkPermissions())
      .then(({ receive }) => { if (live) setPerm(receive === 'granted' || receive === 'denied' ? receive : 'prompt'); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  if (!perm) return null;
  return <ToggleView variant={variant} perm={perm} turnOn={async () => {
    const p = await enableNativePush(true);
    setPerm(p);
    return p === 'granted';
  }} />;
}

function ToggleView({ variant, perm, turnOn }: { variant: 'button' | 'card'; perm: Perm; turnOn: () => Promise<boolean> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (perm === 'granted') return variant === 'button' ? <span className="text-3 hidden items-center gap-1 text-[12px] font-semibold sm:inline-flex"><BellRing className="size-3.5 text-ok" />Notifications on</span> : null;
  if (perm === 'denied') {
    return variant === 'button'
      ? <span className="text-3 hidden items-center gap-1 text-[12px] sm:inline-flex" title="Allow notifications for NUUKE in your settings"><BellOff className="size-3.5" />Notifications blocked</span>
      : <Panel className="!p-4 text-[13.5px]"><b>Notifications are blocked.</b> <span className="text-2">Turn them on for NUUKE in your phone or browser settings to hear when something needs you.</span></Panel>;
  }
  const onClick = async () => {
    setBusy(true);
    try {
      if (await turnOn()) toast({ title: 'Notifications on', body: 'You\'ll hear about new work even with NUUKE closed.', tone: 'success' });
    } catch (e) { toast({ title: 'Couldn\'t turn them on', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };
  if (variant === 'card') {
    return (
      <Panel className="flex items-center gap-3 !p-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-iris/15 text-iris"><Bell className="size-5" /></span>
        <div className="min-w-0 flex-1"><div className="text-[15px] font-extrabold">Get notified</div><div className="text-3 text-[12.5px]">Know the moment something needs you.</div></div>
        <Button variant="iris" size="sm" loading={busy} onClick={onClick}>Turn on</Button>
      </Panel>
    );
  }
  return <Button size="sm" variant="glass" loading={busy} icon={<Bell className="size-3.5" />} onClick={onClick}>Turn on notifications</Button>;
}
