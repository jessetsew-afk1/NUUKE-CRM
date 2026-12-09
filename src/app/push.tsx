/**
 * Push notifications: the phone or computer shows CRM alerts even when the CRM is closed.
 * One tap on "Turn on notifications" asks the browser, saves the device, and that's it.
 * On an iPhone this works once NUUKE is added to the Home Screen (iOS 16.4 or newer).
 */
import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { call } from '@/lib/supabase';
import { Button, Panel } from '@/ui/kit';
import { useToast } from '@/ui/toast';

/** Public half of the signing key (the private half is in Supabase Vault). */
const VAPID_PUBLIC = 'BGJeNeHZ8-X_jesxvis3qx3Faf-xm0Dyk6aC0n6OargeHzsgpL1xYBWCpMc0Dqol0QdBIzKCI3tMrVUnwrdvuKU';
const ON_KEY = 'nuuke.push';

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** True once this device sends alerts through push (then the in-page desktop alert stays quiet). */
export const pushOn = () => { try { return localStorage.getItem(ON_KEY) === '1' && Notification.permission === 'granted'; } catch { return false; } };

export function registerServiceWorker() {
  if (!pushSupported() || import.meta.env.DEV) return;
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}); });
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

/** Already allowed on this device (e.g. after signing in again): quietly make sure it's saved. */
export function useKeepPushSaved(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn || !pushSupported() || Notification.permission !== 'granted') return;
    void enablePush().catch(() => {});
  }, [signedIn]);
}

/** "Turn on notifications": a small button for headers, or a card for home screens. */
export function PushToggle({ variant = 'button' }: { variant?: 'button' | 'card' }) {
  const toast = useToast();
  const supported = pushSupported();
  const [perm, setPerm] = useState<NotificationPermission>(supported ? Notification.permission : 'denied');
  const [busy, setBusy] = useState(false);
  if (!supported) return null;
  if (perm === 'granted') return variant === 'button' ? <span className="text-3 hidden items-center gap-1 text-[12px] font-semibold sm:inline-flex"><BellRing className="size-3.5 text-ok" />Notifications on</span> : null;
  if (perm === 'denied') {
    return variant === 'button'
      ? <span className="text-3 hidden items-center gap-1 text-[12px] sm:inline-flex" title="Allow notifications for this site in your browser settings"><BellOff className="size-3.5" />Notifications blocked</span>
      : <Panel className="!p-4 text-[13.5px]"><b>Notifications are blocked.</b> <span className="text-2">Turn them on for NUUKE in your phone or browser settings to hear when clips are ready.</span></Panel>;
  }
  const turnOn = async () => {
    setBusy(true);
    try {
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p === 'granted') { await enablePush(); toast({ title: 'Notifications on', body: 'You\'ll hear about new work even with NUUKE closed.', tone: 'success' }); }
    } catch (e) { toast({ title: 'Couldn\'t turn them on', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };
  if (variant === 'card') {
    return (
      <Panel className="flex items-center gap-3 !p-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-iris/15 text-iris"><Bell className="size-5" /></span>
        <div className="min-w-0 flex-1"><div className="text-[15px] font-extrabold">Get notified</div><div className="text-3 text-[12.5px]">Know the moment new clips are ready.</div></div>
        <Button variant="iris" size="sm" loading={busy} onClick={turnOn}>Turn on</Button>
      </Panel>
    );
  }
  return <Button size="sm" variant="glass" loading={busy} icon={<Bell className="size-3.5" />} onClick={turnOn}>Turn on notifications</Button>;
}
