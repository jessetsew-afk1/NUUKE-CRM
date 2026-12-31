// Texting through each rep's own Zoom Phone number. Needs three Edge Function secrets from a
// user-managed "General app" on marketplace.zoom.us: ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET and
// ZOOM_SECRET_TOKEN (Features > Access). This function's URL is the app's redirect URL and event URL.
//   POST { action: 'start' }                  signed-in rep -> { url } to Zoom's consent screen
//   GET  ?code&state                          Zoom's redirect back; saves the rep's sign-in and number
//   POST { action: 'send', kit_id, message }  signed-in rep -> texts that card from their own number
//   POST { action: 'disconnect' }             signed-in rep -> forgets their sign-in
//   POST with x-zm-signature                  Zoom -> a text came in
//   POST with x-campaign-secret               the database's timer -> sends the automatic texts that are due
import { signedMessage } from './signed.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const clean = (v?: string) => (v ?? '').trim().replace(/^['"]+|['"]+$/g, '').trim();
const CLIENT_ID = clean(Deno.env.get('ZOOM_CLIENT_ID'));
const CLIENT_SECRET = clean(Deno.env.get('ZOOM_CLIENT_SECRET'));
const SECRET_TOKEN = clean(Deno.env.get('ZOOM_SECRET_TOKEN'));
const SELF = `${URL_}/functions/v1/zoom-texts`;
const APP = 'https://nuuke.space';
const ORIGINS = [APP, 'https://www.nuuke.space', 'capacitor://localhost', 'http://localhost:5173'];
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
type Row = Record<string, unknown>;

async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
const one = async (path: string) => ((await rest(path)) as Row[])[0] as Row | undefined;
const rpc = (name: string, args: Row) => rest(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });

/** "+1 (260) 667-3672", "12606673672" or "2606673672" -> "+12606673672". */
const e164 = (v: unknown) => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length === 10 ? `+1${d}` : d.length > 10 ? `+${d}` : '';
};
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function hmac(text: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET_TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)));
}
const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

/** The signed-in person, if they're active staff who text. */
async function rep(req: Request) {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const r = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: KEY, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json() as { id?: string };
  if (!u.id) return null;
  const p = await one(`profiles?id=eq.${u.id}&select=id,role,is_active`);
  return p && p.is_active && ['sales', 'setter', 'admin'].includes(String(p.role)) ? String(p.id) : null;
}

const basic = () => `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`;
async function token(form: Record<string, string>) {
  const r = await fetch('https://zoom.us/oauth/token', {
    method: 'POST', headers: { Authorization: basic(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form),
  });
  const j = await r.json() as { access_token?: string; refresh_token?: string; expires_in?: number; reason?: string; error?: string };
  if (!r.ok || !j.access_token || !j.refresh_token) throw new Error(`Zoom said: ${j.reason ?? j.error ?? r.status}`);
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: new Date(Date.now() + (j.expires_in ?? 3600) * 1000).toISOString() };
}

/** A working key for this rep. Zoom swaps the refresh key each time, so the new one is saved at once. */
async function linkOf(profile: string) {
  const l = await one(`zoom_links?profile_id=eq.${profile}&select=*`);
  if (!l) throw new Error('Connect your Zoom first (Texts > Connect Zoom).');
  if (l.access_token && Date.parse(String(l.expires_at)) > Date.now() + 60_000) return l;
  try {
    const t = await token({ grant_type: 'refresh_token', refresh_token: String(l.refresh_token) });
    await rest(`zoom_links?profile_id=eq.${profile}`, { method: 'PATCH', body: JSON.stringify({ ...t, last_error: null }) });
    return { ...l, ...t } as Row;
  } catch (e) {
    // Someone else may have refreshed it a moment ago.
    const again = await one(`zoom_links?profile_id=eq.${profile}&select=*`);
    if (again && again.refresh_token !== l.refresh_token) return again;
    await rest(`zoom_links?profile_id=eq.${profile}`, { method: 'PATCH', body: JSON.stringify({ last_error: (e as Error).message.slice(0, 200) }) });
    throw new Error(`${(e as Error).message}. Connect your Zoom again.`);
  }
}

const zoom = async (key: string, path: string, init: RequestInit = {}) => {
  const r = await fetch(`https://api.zoom.us/v2${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } });
  return { status: r.status, wait: r.headers.get('retry-after'), body: await r.json().catch(() => ({})) as Row };
};

const back = (q: string) => new Response(null, { status: 302, headers: { Location: `${APP}/sales/texts?zoom=${q}` } });

/** Zoom's own calls: the address check, then texts coming in. */
async function fromZoom(req: Request, raw: string) {
  const stamp = req.headers.get('x-zm-request-timestamp') ?? '';
  const good = SECRET_TOKEN && same(req.headers.get('x-zm-signature') ?? '', `v0=${await hmac(`v0:${stamp}:${raw}`)}`);
  if (!good || Math.abs(Date.now() / 1000 - Number(stamp)) > 300) return new Response('bad signature', { status: 401 });
  const e = JSON.parse(raw) as { event?: string; payload?: { plainToken?: string; object?: Row } };
  if (e.event === 'endpoint.url_validation') {
    const plainToken = String(e.payload?.plainToken ?? '');
    return Response.json({ plainToken, encryptedToken: await hmac(plainToken) });
  }
  if (e.event === 'phone.sms_received') {
    const o = e.payload?.object ?? {};
    const from = e164((o.sender as Row | undefined)?.phone_number);
    const id = String(o.message_id ?? '');
    if (from && id) for (const m of (o.to_members as Row[] | undefined) ?? []) {
      const to = e164(m.phone_number);
      if (to) await rpc('zoom_text_in', { p_message_id: id, p_session: String(o.session_id ?? ''), p_from: from, p_to: to, p_body: String(o.message ?? ''), p_at: o.date_time ?? null });
    }
  }
  return new Response('ok');
}

/** One claimed text per rep. Anything we can't be sure about counts as sent, so nobody gets it twice. */
async function campaign(secret: string) {
  const due = await rpc('text_campaign_claim', { p_secret: secret }) as { send_id: number; profile_id: string; sender: string; phone: string; message: string }[] | null;
  if (!due) return new Response('no', { status: 401 });
  await Promise.all(due.map(async (d) => {
    const done = (p_state: string, more: Row = {}) => rpc('text_campaign_done', { p_send: d.send_id, p_state, ...more });
    const body = signedMessage(d.message, d.sender);
    let link: Row;
    try { link = await linkOf(d.profile_id); }
    catch (e) { return done('off', { p_error: (e as Error).message }); }
    let r: Awaited<ReturnType<typeof zoom>>;
    try {
      r = await zoom(String(link.access_token), '/phone/sms/messages', {
        method: 'POST', body: JSON.stringify({ message: body, sender: { user_id: link.zoom_user_id, phone_number: link.phone_number }, to_members: [{ phone_number: d.phone }] }),
      });
    } catch (e) { return done('unsure', { p_error: (e as Error).message }); }
    if (r.status === 201) return done('sent', { p_message_id: r.body.message_id ?? null, p_session: r.body.session_id ?? null, p_body: body });
    const said = String(r.body.message ?? r.status);
    const wait = Date.parse(r.wait ?? '');
    if (r.status === 429) return done('later', { p_error: said, p_wait: Number.isFinite(wait) ? new Date(wait).toISOString() : null });
    if (r.status === 401) return done('off', { p_error: `Zoom said: ${said}` });
    if (r.status >= 500) return done('unsure', { p_error: said });
    return done('failed', { p_error: `Zoom said: ${said}` });
  }));
  return Response.json({ handled: due.length });
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const head = {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
  const json = (b: unknown, status = 200) => Response.json(b, { status, headers: head });
  if (req.method === 'OPTIONS') return new Response(null, { headers: head });

  if (req.method === 'GET') {
    const u = new URL(req.url), code = u.searchParams.get('code'), state = u.searchParams.get('state') ?? '';
    if (!code || !/^[a-f0-9]{32}$/.test(state)) return back('cancelled');
    try {
      const st = await one(`zoom_oauth_states?state=eq.${state}&select=profile_id,created_at`);
      await rest(`zoom_oauth_states?state=eq.${state}`, { method: 'DELETE' });
      if (!st || Date.now() - Date.parse(String(st.created_at)) > 15 * 60_000) return back('expired');
      const t = await token({ grant_type: 'authorization_code', code, redirect_uri: SELF });
      const me = await zoom(t.access_token, '/phone/users/me');
      const number = ((me.body.phone_numbers as Row[] | undefined) ?? []).map((n) => e164(n.number)).find(Boolean);
      if (me.status !== 200 || !me.body.id) { console.error('phone/users/me', me.status, me.body); return back('failed'); }
      if (!number) return back('no_number');
      await rest('zoom_links?on_conflict=profile_id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ profile_id: st.profile_id, zoom_user_id: me.body.id, phone_number: number, ...t, last_error: null, connected_at: new Date().toISOString() }),
      });
      return back('connected');
    } catch (e) { console.error(e); return back(/zoom_links: 409/.test((e as Error).message) ? 'taken' : 'failed'); }
  }
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const raw = await req.text();
  if (req.headers.has('x-zm-signature')) {
    try { return await fromZoom(req, raw); } catch (e) { console.error(e); return new Response('try again', { status: 500 }); }
  }
  const timer = req.headers.get('x-campaign-secret');
  if (timer) {
    try { return await campaign(timer); } catch (e) { console.error(e); return new Response('failed', { status: 500 }); }
  }
  const me = await rep(req);
  if (!me) return json({ error: 'Sign in first' }, 401);
  let body: { action?: string; kit_id?: unknown; message?: unknown };
  try { body = JSON.parse(raw); } catch { return json({ error: 'Bad request' }, 400); }
  try {
    if (body.action === 'start') {
      if (!CLIENT_ID || !CLIENT_SECRET || !SECRET_TOKEN) return json({ error: 'Zoom is not set up yet: add ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET and ZOOM_SECRET_TOKEN to the Supabase Edge Function secrets.' }, 400);
      const state = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
      await rest('zoom_oauth_states', { method: 'POST', body: JSON.stringify({ state, profile_id: me }) });
      return json({ url: `https://zoom.us/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, redirect_uri: SELF, state })}` });
    }
    if (body.action === 'disconnect') { await rest(`zoom_links?profile_id=eq.${me}`, { method: 'DELETE' }); return json({ ok: true }); }
    if (body.action === 'send') {
      const kit = Number(body.kit_id), message = String(body.message ?? '').replace(/\r/g, '').trim();
      if (!Number.isInteger(kit) || kit <= 0) return json({ error: 'Which card?' }, 400);
      if (!message || message.length > 1000) return json({ error: message ? 'Keep it under 1,000 characters.' : 'The text is empty.' }, 400);
      const why = await rpc('zoom_text_block', { p_profile: me, p_kit: kit }) as string | null;
      if (why) return json({ error: why }, 409);
      const [card, link] = await Promise.all([one(`text_kit?id=eq.${kit}&select=phone`), linkOf(me)]);
      const r = await zoom(String(link.access_token), '/phone/sms/messages', {
        method: 'POST', body: JSON.stringify({ message, sender: { user_id: link.zoom_user_id, phone_number: link.phone_number }, to_members: [{ phone_number: card!.phone }] }),
      });
      if (r.status !== 201 || !r.body.message_id) {
        const say = r.status === 429 ? `Zoom's limit is reached. Try again ${r.wait ? `after ${r.wait}` : 'later'}.` : `Zoom didn't send it: ${String(r.body.message ?? r.status)}`;
        await rest(`zoom_links?profile_id=eq.${me}`, { method: 'PATCH', body: JSON.stringify({ last_error: say.slice(0, 200) }) });
        return json({ error: say }, 502);
      }
      if (link.last_error) await rest(`zoom_links?profile_id=eq.${me}`, { method: 'PATCH', body: JSON.stringify({ last_error: null }) }).catch(() => null);
      // It has left: never report a failure from here on, or someone would send it twice.
      try { await rpc('zoom_text_out', { p_message_id: r.body.message_id, p_session: String(r.body.session_id ?? ''), p_profile: me, p_kit: kit, p_body: message }); }
      catch (e) { console.error('sent but not saved', e); return json({ ok: true, saved: false }); }
      return json({ ok: true, saved: true });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) { console.error(e); return json({ error: (e as Error).message }, 500); }
});
