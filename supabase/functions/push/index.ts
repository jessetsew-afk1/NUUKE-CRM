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

/** Apple's provider token: a JWT signed with the .p8 key (ES256). Valid for up to an hour. */
async function apnsJwt(p8: string, keyId: string, teamId: string) {
  const der = Uint8Array.from(atob(p8.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const unsigned = `${enc({ alg: 'ES256', kid: keyId })}.${enc({ iss: teamId, iat: Math.floor(Date.now() / 1000) })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(new Uint8Array(sig))}`;
}

/** 'ok', 'gone' (token no longer valid) or 'fail'. TestFlight/App Store builds use production; Xcode builds use sandbox. */
async function sendApns(token: string, jwt: string, body: string, urgent: boolean): Promise<'ok' | 'gone' | 'fail'> {
  for (const host of ['api.push.apple.com', 'api.sandbox.push.apple.com']) {
    const r = await fetch(`https://${host}/3/device/${token}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${jwt}`, 'apns-topic': APP_ID, 'apns-push-type': 'alert',
        'apns-priority': urgent ? '10' : '5', 'content-type': 'application/json',
      },
      body,
    });
    if (r.ok) return 'ok';
    const reason = ((await r.json().catch(() => ({}))) as { reason?: string }).reason ?? '';
    if (reason === 'BadDeviceToken') continue; // maybe a sandbox (Xcode) token: try the other host
    if (r.status === 410 || reason === 'Unregistered') return 'gone';
    return 'fail';
  }
  return 'gone';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const secret = req.headers.get('x-push-secret') ?? '';
  let id = 0;
  try { id = Number((await req.json()).id); } catch { return new Response('bad body', { status: 400 }); }
  if (!secret || !id) return new Response('missing', { status: 400 });

  let p: {
    vapid_public: string; vapid_private: string; title: string; body: string; link: string; tag: string; urgent: boolean;
    apns_key: string | null; apns_key_id: string | null; apns_team_id: string | null; unread: number;
    subs: { id: number; endpoint: string; p256dh: string; auth: string }[];
  } | null;
  try { p = await rpc('push_payload', { p_notification: id, p_secret: secret }); }
  catch { return new Response('forbidden', { status: 403 }); }
  if (!p || !p.subs.length) return Response.json({ sent: 0 });

  const ok: number[] = []; const gone: number[] = [];
  const web = p.subs.filter((s) => !s.endpoint.startsWith('apns:'));
  const apps = p.subs.filter((s) => s.endpoint.startsWith('apns:'));

  if (web.length) {
    webpush.setVapidDetails('mailto:noreply@nuuke.space', p.vapid_public, p.vapid_private);
    const payload = JSON.stringify({ title: p.title, body: p.body, link: p.link, tag: p.tag, urgent: p.urgent });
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
    const jwt = await apnsJwt(p.apns_key, p.apns_key_id, p.apns_team_id);
    const body = JSON.stringify({
      aps: { alert: { title: p.title, body: p.body }, sound: 'default', 'thread-id': p.tag },
      link: p.link,
    });
    await Promise.all(apps.map(async (s) => {
      const r = await sendApns(s.endpoint.slice(5), jwt, body, p!.urgent).catch(() => 'fail' as const);
      if (r === 'ok') ok.push(s.id); else if (r === 'gone') gone.push(s.id);
    }));
  }

  try { await rpc('push_result', { p_secret: secret, p_ok: ok, p_gone: gone }); } catch { /* best effort */ }
  return Response.json({ sent: ok.length, removed: gone.length });
});
