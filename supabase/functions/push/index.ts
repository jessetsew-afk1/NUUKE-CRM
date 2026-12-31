// Sends one CRM notification to every device its person allowed notifications on:
// browsers and home-screen apps through web push, and the NUUKE iPhone app through Apple (APNs).
// Called by the database (public.notifications_push) with a shared secret; all keys are read from
// Supabase Vault through public.push_payload, so nothing secret lives in this code.
import webpush from 'npm:web-push@3.6.7';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const APP_ID = 'space.nuuke.app';

async function rpc(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${name}: ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Apple's provider token: a JWT signed with the .p8 key (ES256). Valid for up to an hour. */
async function signApnsJwt(p8: string, keyId: string, teamId: string) {
  const der = Uint8Array.from(atob(p8.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const unsigned = `${enc({ alg: 'ES256', kid: keyId })}.${enc({ iss: teamId, iat: Math.floor(Date.now() / 1000) })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(new Uint8Array(sig))}`;
}

// Apple refuses a provider token that is replaced more often than every 20 minutes
// (429 TooManyProviderTokenUpdates), so one token is kept for 40 minutes and shared by every push
// this instance sends, including the ones running at the same moment.
const TOKEN_MS = 40 * 60 * 1000;
type Token = { key: string; at: number; jwt: Promise<string>; value?: string };
let token: Token | null = null;

/** The current token, or a new one when it is old, or when `stale` (the one Apple just turned down) is still current. */
function apnsToken(p8: string, keyId: string, teamId: string, stale?: string): Promise<string> {
  const key = `${teamId}.${keyId}`;
  const t = token;
  if (t && t.key === key && Date.now() - t.at < TOKEN_MS && (stale === undefined || t.value !== stale)) return t.jwt;
  const next: Token = { key, at: Date.now(), jwt: signApnsJwt(p8, keyId, teamId) };
  next.jwt.then((v) => { next.value = v; }, () => { if (token === next) token = null; });
  token = next;
  return next.jwt;
}

type Apns = { p8: string; keyId: string; teamId: string };
type Sent = 'ok' | 'gone' | 'fail';

/**
 * 'ok', 'gone' (Apple says the token is dead: it is removed) or 'fail' (kept, and tried with the next push).
 * TestFlight/App Store builds use production; Xcode builds use sandbox, so a token production doesn't know
 * is tried there before it counts as dead. Busy or throttled answers and network errors are retried
 * a few times; an expired provider token is replaced once.
 */
async function sendApns(device: string, creds: Apns, body: string, collapse: string | null): Promise<Sent> {
  let jwt = await apnsToken(creds.p8, creds.keyId, creds.teamId);
  let renewed = false;
  let unknown = 0;
  for (const host of ['api.push.apple.com', 'api.sandbox.push.apple.com']) {
    let next = false;
    for (let attempt = 0; attempt < 3 && !next; attempt++) {
      if (attempt > 0) await sleep(400 * 2 ** (attempt - 1));
      const headers: Record<string, string> = {
        authorization: `bearer ${jwt}`, 'apns-topic': APP_ID, 'apns-push-type': 'alert',
        // Every push here shows a banner. Priority 5 lets iOS hold it back to save power, so chat could arrive minutes late.
        'apns-priority': '10', 'content-type': 'application/json',
      };
      if (collapse) headers['apns-collapse-id'] = collapse;
      let r: Response;
      try {
        r = await fetch(`https://${host}/3/device/${device}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) });
      } catch {
        continue; // network trouble: try again
      }
      if (r.ok) return 'ok';
      const reason = ((await r.json().catch(() => ({}))) as { reason?: string }).reason ?? '';
      if (r.status === 410 || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic') return 'gone';
      if (reason === 'BadDeviceToken') { unknown++; next = true; continue; } // maybe a sandbox (Xcode) token: try the other host
      if ((reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken') && !renewed) {
        renewed = true;
        jwt = await apnsToken(creds.p8, creds.keyId, creds.teamId, jwt);
        attempt--; // a fresh token is a new try, not a retry
        continue;
      }
      if (r.status === 429 || r.status >= 500) continue; // throttled or Apple busy: wait and try again
      console.warn(`apns ${r.status} ${reason}`);
      return 'fail'; // the push itself was refused: the device is fine
    }
    if (!next) return 'fail'; // this host knows the device but didn't take the push in time
  }
  return unknown === 2 ? 'gone' : 'fail';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const secret = req.headers.get('x-push-secret') ?? '';
  let id = 0;
  try { id = Number((await req.json()).id); } catch { return new Response('bad body', { status: 400 }); }
  if (!secret || !id) return new Response('missing', { status: 400 });

  let p: {
    vapid_public: string; vapid_private: string; title: string; body: string; link: string; tag: string;
    tone: string | null; urgent: boolean; thread: string | null; collapse: string | null;
    apns_key: string | null; apns_key_id: string | null; apns_team_id: string | null; unread: number;
    subs: { id: number; endpoint: string; p256dh: string; auth: string }[];
  } | null;
  try { p = await rpc('push_payload', { p_notification: id, p_secret: secret }); }
  catch { return new Response('forbidden', { status: 403 }); }
  if (!p || !p.subs.length) return Response.json({ sent: 0 });

  // The app marks this notification read when its push is tapped.
  const nid = String(id);
  const ok: number[] = []; const gone: number[] = [];
  const web = p.subs.filter((s) => !s.endpoint.startsWith('apns:'));
  const apps = p.subs.filter((s) => s.endpoint.startsWith('apns:'));

  if (web.length) {
    webpush.setVapidDetails('mailto:noreply@nuuke.space', p.vapid_public, p.vapid_private);
    // public/sw.js keeps a banner on screen until it's dismissed, and alerts again, when `urgent` is set:
    // that is for red (danger) alone. How fast it must arrive is the push's own urgency below.
    const payload = JSON.stringify({
      title: p.title, body: p.body, link: p.link, nid, tag: p.tag, tone: p.tone, urgent: p.tone === 'danger',
    });
    await Promise.all(web.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
          { TTL: 60 * 60 * 24, urgency: p!.urgent ? 'high' : 'normal' });
        ok.push(s.id);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.id); // the device unsubscribed or the browser was reset
      }
    }));
  }

  if (apps.length && p.apns_key && p.apns_key_id && p.apns_team_id) {
    const creds = { p8: p.apns_key, keyId: p.apns_key_id, teamId: p.apns_team_id };
    const body = JSON.stringify({
      aps: {
        alert: { title: p.title, body: p.body }, sound: 'default', badge: p.unread,
        // One Lock Screen group per chat, card or project.
        'thread-id': p.thread || p.tag,
      },
      link: p.link,
      nid,
    });
    await Promise.all(apps.map(async (s) => {
      const r = await sendApns(s.endpoint.slice(5), creds, body, p!.collapse).catch(() => 'fail' as const);
      if (r === 'ok') ok.push(s.id); else if (r === 'gone') gone.push(s.id);
    }));
  }

  try { await rpc('push_result', { p_secret: secret, p_ok: ok, p_gone: gone }); } catch { /* best effort */ }
  return Response.json({ sent: ok.length, removed: gone.length });
});
