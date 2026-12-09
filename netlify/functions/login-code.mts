/**
 * "Email me a code" sign-in: someone types their email and gets a 6-digit code instead of
 * needing a password (made for clients in the iPhone app).
 *
 * The code comes from Supabase (auth.admin.generateLink, which sends nothing itself) and is
 * emailed from NUUKE's own address through Resend. The browser then signs in with
 * supabase.auth.verifyOtp. Only existing, active accounts get a code; the answer is the same
 * either way, so nobody can use this to find out who has an account.
 */
import { createClient } from '@supabase/supabase-js';
import { emailReady, sendEmail } from '../shared/payEmail.ts';

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const clean = (v?: string) => v?.trim().replace(/^['"]+|['"]+$/g, '').trim() || undefined;

function adminClient() {
  const url = clean(process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL)
    ?.replace(/\/+$/, '').replace(/\/(rest|auth)\/v1$/i, '').replace(/\/+$/, '');
  const key = clean(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set in Netlify');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function mail(code: string, name: string) {
  const first = esc(name.trim().split(/\s+/)[0] || 'there');
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"></head>
<body style="margin:0;background:#050506;font-family:Inter,'Helvetica Neue',Arial,sans-serif;color:#f5f5f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#050506;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px">
<tr><td style="padding:0 8px 22px"><img src="https://nuuke.space/brand/nuuke-white.png" alt="NUUKE" height="26" style="height:26px;width:auto;border:0"></td></tr>
<tr><td style="background:#121216;border:1px solid #26262c;border-radius:20px;padding:32px 28px">
<p style="margin:0 0 6px;font-size:16px">Hi ${first},</p>
<p style="margin:0 0 22px;font-size:15px;color:#9a9aa3">Here's your code to sign in to NUUKE:</p>
<div style="font-size:38px;font-weight:800;letter-spacing:.32em;text-align:center;padding:18px 0;background:#1b1b21;border-radius:14px">${code}</div>
<p style="margin:22px 0 0;font-size:13px;color:#9a9aa3">It works for one hour. If you didn't ask for it, you can ignore this email.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { from: 'NUUKE <login@nuuke.us>', subject: `${code} is your NUUKE sign-in code`, html, text: `Hi ${first},\n\nYour NUUKE sign-in code: ${code}\n\nIt works for one hour. If you didn't ask for it, ignore this email.` };
}

export default async (req: Request): Promise<Response> => {
  if (req.method === 'GET') return json(200, { ready: emailReady() });
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  if (!emailReady()) return json(503, { error: 'Email codes aren\'t set up yet. Sign in with your password.' });

  let email = '';
  try { email = String((await req.json()).email ?? '').trim().toLowerCase(); } catch { /* handled below */ }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json(400, { error: 'Enter a valid email.' });

  const db = adminClient();
  const sent = { ok: true }; // same answer whether or not the account exists

  // At most one code a minute and 6 an hour per email.
  const { data: recent } = await db.from('login_code_log').select('sent_at').eq('email', email)
    .gte('sent_at', new Date(Date.now() - 3600_000).toISOString()).order('sent_at', { ascending: false });
  if (recent && recent.length) {
    if (Date.now() - new Date(recent[0].sent_at).getTime() < 60_000) return json(429, { error: 'A code is on its way. Wait a minute before asking for another.' });
    if (recent.length >= 6) return json(429, { error: 'Too many codes asked for. Try again in an hour, or sign in with your password.' });
  }

  const { data: profile } = await db.from('profiles').select('full_name, is_active').ilike('email', email).maybeSingle();
  if (!profile?.is_active) return json(200, sent);

  const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email });
  const code = data?.properties?.email_otp;
  if (error || !code) return json(200, sent);

  await db.from('login_code_log').insert({ email });
  const r = await sendEmail('nuuke', email, mail(code, profile.full_name ?? ''));
  if (!r.sent) return json(502, { error: 'Couldn\'t send the email right now. Try again, or sign in with your password.' });
  return json(200, sent);
};
