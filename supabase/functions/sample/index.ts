// The prospect's free-sample page (nuuke.space/s/<token>): no sign-in, the link is the key.
//   { token }                         → the card's sample with playable links (valid 6 hours); counts a view
//   { token, pick: { starts, tz, words } } → they picked a meeting time; admins are told
// Only approved files of that one card are ever returned. Runs with the service key so the
// clips bucket stays private.
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ORIGINS = ['https://nuuke.space', 'https://www.nuuke.space', 'capacitor://localhost', 'http://localhost:5173', 'http://127.0.0.1:5198'];
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

function cors(req: Request) {
  const o = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

async function rpc(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: 'POST', headers: H, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const kindOf = (name: string) =>
  /\.(mp4|mov|m4v|webm)$/i.test(name) ? 'video' : /\.(png|jpe?g|webp|gif|avif)$/i.test(name) ? 'image' : /\.pdf$/i.test(name) ? 'pdf' : 'file';

Deno.serve(async (req) => {
  const head = cors(req);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...head, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: head });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  let body: { token?: unknown; pick?: { starts?: unknown; tz?: unknown; words?: unknown } };
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const token = typeof body.token === 'string' && /^[a-f0-9]{10,32}$/.test(body.token) ? body.token : null;
  if (!token) return json({ error: 'Not found' }, 404);

  try {
    if (body.pick) {
      const starts = typeof body.pick.starts === 'string' ? new Date(body.pick.starts) : null;
      if (!starts || Number.isNaN(+starts) || +starts < Date.now() || +starts > Date.now() + 60 * 86400_000) return json({ error: 'Pick a time in the next few weeks' }, 400);
      const tz = typeof body.pick.tz === 'string' ? body.pick.tz.slice(0, 64) : '';
      const words = typeof body.pick.words === 'string' ? body.pick.words.slice(0, 400) : '';
      await rpc('sample_pick_time', { p_token: token, p_starts: starts.toISOString(), p_tz: tz, p_words: words });
      return json({ ok: true });
    }

    const page = await rpc('sample_page', { p_token: token });
    if (!page) return json({ error: 'Not found' }, 404);
    const files = (page.files ?? []) as { id: number; path: string; name: string }[];
    let urls: Record<string, string> = {};
    if (files.length) {
      const r = await fetch(`${URL_}/storage/v1/object/sign/clips`, {
        method: 'POST', headers: H, body: JSON.stringify({ expiresIn: 6 * 3600, paths: files.map((f) => f.path) }),
      });
      if (r.ok) {
        const signed = (await r.json()) as { path: string; signedURL: string | null }[];
        urls = Object.fromEntries(signed.filter((s) => s.signedURL).map((s) => [s.path, `${URL_}/storage/v1${s.signedURL}`]));
      }
    }
    return json({
      name: page.name, business: page.business, department: page.department, offer: page.offer,
      note: page.note, from: page.from, meeting_requested: page.meeting_requested,
      files: files.filter((f) => urls[f.path]).map((f) => ({ id: f.id, name: f.name, kind: kindOf(f.name), url: urls[f.path] })),
    });
  } catch (e) {
    console.error(e);
    return json({ error: 'Something went wrong. Try again in a minute.' }, 500);
  }
});
