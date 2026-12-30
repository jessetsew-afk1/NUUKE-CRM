// Google Calendar for meetings from outreach, sent from the connected Workspace account
// (jesse@nuuke.us). Needs two Edge Function secrets, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET,
// from a Google Cloud OAuth client whose redirect URI is this function's URL.
//   POST { action: 'start' }               admin → { url } to Google's consent screen
//   GET  ?code&state                       Google's redirect back; saves the account, returns to the app
//   POST { action: 'invite', meeting_id, closer_email? }  admin → puts the meeting on the calendar with a
//                                          Meet link and invites the closer (at closer_email when given,
//                                          else their profile email) and the prospect (Google emails them)
//   POST { action: 'disconnect' }          admin → forgets the account
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// Pasted secrets often carry a stray space, line break or quotes; Google rejects those as an unknown client.
const clean = (v?: string) => (v ?? '').trim().replace(/^['"]+|['"]+$/g, '').trim();
const CLIENT_ID = clean(Deno.env.get('GOOGLE_CLIENT_ID'));
const CLIENT_SECRET = clean(Deno.env.get('GOOGLE_CLIENT_SECRET'));
const SELF = `${URL_}/functions/v1/google`;
const APP = 'https://nuuke.space';
const DOMAIN = 'nuuke.us';
const ORIGINS = ['https://nuuke.space', 'https://www.nuuke.space', 'capacitor://localhost', 'http://localhost:5173'];
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

const cors = (req: Request) => {
  const o = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
};

async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
const one = async (path: string) => ((await rest(path)) as unknown[])[0] as Record<string, unknown> | undefined;

/** The signed-in person, if they're an active admin. */
async function admin(req: Request) {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const r = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: KEY, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json() as { id?: string };
  if (!u.id) return null;
  const p = await one(`profiles?id=eq.${u.id}&select=id,role,is_active`);
  return p && p.role === 'admin' && p.is_active ? String(p.id) : null;
}

async function accessToken() {
  const acct = await one('google_accounts?select=email,refresh_token,access_token,expires_at&order=connected_at.desc&limit=1');
  if (!acct) throw new Error('Google Calendar is not connected yet. Connect it on Outreach › Meetings.');
  if (acct.access_token && acct.expires_at && Date.parse(String(acct.expires_at)) > Date.now() + 60_000) return { token: String(acct.access_token), email: String(acct.email) };
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: String(acct.refresh_token), grant_type: 'refresh_token' }),
  });
  const j = await r.json() as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new Error(`Google said: ${j.error_description ?? j.error ?? r.status}. Connect Google Calendar again.`);
  await rest(`google_accounts?email=eq.${encodeURIComponent(String(acct.email))}`, {
    method: 'PATCH', body: JSON.stringify({ access_token: j.access_token, expires_at: new Date(Date.now() + (j.expires_in ?? 3600) * 1000).toISOString() }),
  });
  return { token: j.access_token, email: String(acct.email) };
}

const back = (q: string) => new Response(null, { status: 302, headers: { Location: `${APP}/samples/meetings?google=${q}` } });

Deno.serve(async (req) => {
  const head = cors(req);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...head, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: head });

  // Google sends the admin back here after they agree.
  if (req.method === 'GET') {
    const u = new URL(req.url);
    const code = u.searchParams.get('code');
    const state = u.searchParams.get('state') ?? '';
    if (!code || !/^[a-f0-9]{32}$/.test(state)) return back('cancelled');
    try {
      const st = await one(`google_oauth_states?state=eq.${state}&select=user_id,created_at`);
      await rest(`google_oauth_states?state=eq.${state}`, { method: 'DELETE' });
      if (!st || Date.now() - Date.parse(String(st.created_at)) > 15 * 60_000) return back('expired');
      const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: SELF, grant_type: 'authorization_code' }),
      });
      const t = await r.json() as { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string };
      if (!r.ok || !t.refresh_token || !t.id_token) return back('failed');
      const claims = JSON.parse(atob(t.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { email?: string; email_verified?: boolean };
      const email = (claims.email ?? '').toLowerCase();
      if (!claims.email_verified || !email.endsWith(`@${DOMAIN}`)) return back('wrong_account');
      await rest('google_accounts?on_conflict=email', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ email, refresh_token: t.refresh_token, access_token: t.access_token, connected_by: st.user_id,
          expires_at: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(), connected_at: new Date().toISOString() }),
      });
      return back('connected');
    } catch (e) {
      console.error(e);
      return back('failed');
    }
  }

  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const me = await admin(req);
  if (!me) return json({ error: 'Only admins can do this' }, 403);
  let body: { action?: string; meeting_id?: unknown; closer_email?: unknown };
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }

  try {
    if (body.action === 'start') {
      if (!CLIENT_ID || !CLIENT_SECRET) return json({ error: 'Google is not set up yet: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the Supabase Edge Function secrets.' }, 400);
      if (!CLIENT_ID.endsWith('.apps.googleusercontent.com')) return json({ error: 'GOOGLE_CLIENT_ID is not a Google client ID: it should end in .apps.googleusercontent.com. Check that the ID and the secret are not swapped.' }, 400);
      if (CLIENT_SECRET.endsWith('.apps.googleusercontent.com')) return json({ error: 'GOOGLE_CLIENT_SECRET holds the client ID. Put the client secret there instead.' }, 400);
      const state = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      await rest('google_oauth_states', { method: 'POST', body: JSON.stringify({ state, user_id: me }) });
      const q = new URLSearchParams({
        client_id: CLIENT_ID, redirect_uri: SELF, response_type: 'code', access_type: 'offline', prompt: 'consent', state,
        scope: 'openid email https://www.googleapis.com/auth/calendar.events', login_hint: `jesse@${DOMAIN}`, hd: DOMAIN,
      });
      return json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}` });
    }

    if (body.action === 'disconnect') {
      await rest('google_accounts?email=neq.__none__', { method: 'DELETE' });
      return json({ ok: true });
    }

    if (body.action === 'invite') {
      const id = Number(body.meeting_id);
      if (!Number.isInteger(id)) return json({ error: 'Which meeting?' }, 400);
      const m = await one(`meetings?id=eq.${id}&select=id,owner_id,starts_at,duration_minutes,timezone,email_lead_id,google_event_id,location`);
      if (!m) return json({ error: 'Meeting not found' }, 404);
      if (m.google_event_id) return json({ ok: true, meet: m.location, already: true });
      const l = m.email_lead_id ? await one(`email_leads?id=eq.${m.email_lead_id}&select=email,name,business,department,share_token`) : undefined;
      if (!l) return json({ error: 'This meeting has no prospect from outreach' }, 400);
      const closer = await one(`profiles?id=eq.${m.owner_id}&select=email,full_name`);
      const chosen = String(body.closer_email ?? '').trim().toLowerCase();
      if (chosen && (chosen.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(chosen))) return json({ error: 'That email address does not look right' }, 400);
      const closerEmail = chosen || String(closer?.email ?? '').toLowerCase();
      const { token, email: organizer } = await accessToken();
      const tz = String(m.timezone || 'America/New_York');
      const start = new Date(String(m.starts_at));
      const end = new Date(+start + Number(m.duration_minutes || 30) * 60_000);
      const brand = l.department === 'books' ? 'Story & House' : l.department === 'marketing' ? 'NUUKE Marketing' : 'NUUKE';
      const first = String(closer?.full_name ?? '').split(' ')[0] || 'our team';
      const who = String(l.business || l.name || l.email);
      const attendees = [{ email: String(l.email), displayName: String(l.name || '') || undefined }];
      if (closerEmail && closerEmail !== organizer && closerEmail !== String(l.email).toLowerCase()) attendees.push({ email: closerEmail, displayName: String(closer?.full_name || '') || undefined });
      const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: `${who} × ${brand}`,
          description: `A ${Number(m.duration_minutes || 30)}-minute call with ${first} from ${brand}.` + (l.share_token ? `\n\nYour free sample: ${APP}/s/${l.share_token}` : ''),
          start: { dateTime: start.toISOString(), timeZone: tz },
          end: { dateTime: end.toISOString(), timeZone: tz },
          attendees,
          conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } },
          reminders: { useDefault: true },
        }),
      });
      const ev = await r.json() as { id?: string; hangoutLink?: string; htmlLink?: string; error?: { message?: string } };
      if (!r.ok || !ev.id) {
        const msg = `Google said: ${ev.error?.message ?? r.status}`;
        await rest(`meetings?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ invite_error: msg.slice(0, 300) }) });
        return json({ error: msg }, 502);
      }
      await rest(`meetings?id=eq.${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ google_event_id: ev.id, location: ev.hangoutLink ?? ev.htmlLink ?? m.location, invite_sent_at: new Date().toISOString(), invite_error: null }),
      });
      return json({ ok: true, meet: ev.hangoutLink ?? null, from: organizer, closer_email: closerEmail || null });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
