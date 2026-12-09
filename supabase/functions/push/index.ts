// Sends one CRM notification to every device its person allowed notifications on (web push).
// Called by the database (public.notifications_push) with a shared secret; the signing keys are
// read from Supabase Vault through public.push_payload, so nothing secret lives in this code.
import webpush from 'npm:web-push@3.6.7';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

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

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  const secret = req.headers.get('x-push-secret') ?? '';
  let id = 0;
  try { id = Number((await req.json()).id); } catch { return new Response('bad body', { status: 400 }); }
  if (!secret || !id) return new Response('missing', { status: 400 });

  let p: {
    vapid_public: string; vapid_private: string; title: string; body: string; link: string; tag: string; urgent: boolean;
    subs: { id: number; endpoint: string; p256dh: string; auth: string }[];
  } | null;
  try { p = await rpc('push_payload', { p_notification: id, p_secret: secret }); }
  catch { return new Response('forbidden', { status: 403 }); }
  if (!p || !p.subs.length) return Response.json({ sent: 0 });

  webpush.setVapidDetails('mailto:noreply@nuuke.space', p.vapid_public, p.vapid_private);
  const payload = JSON.stringify({ title: p.title, body: p.body, link: p.link, tag: p.tag, urgent: p.urgent });
  const ok: number[] = []; const gone: number[] = [];
  await Promise.all(p.subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { TTL: 60 * 60 * 24, urgency: p!.urgent ? 'high' : 'normal' });
      ok.push(s.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.push(s.id); // the device unsubscribed or the browser was reset
    }
  }));
  try { await rpc('push_result', { p_secret: secret, p_ok: ok, p_gone: gone }); } catch { /* best effort */ }
  return Response.json({ sent: ok.length, removed: gone.length });
});
