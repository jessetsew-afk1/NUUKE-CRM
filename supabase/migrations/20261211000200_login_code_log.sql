-- "Email me a code" sign-in: when codes were sent, so one email can't be flooded. Netlify (secret key) only.
create table if not exists public.login_code_log (
  id bigint generated always as identity primary key,
  email text not null,
  sent_at timestamptz not null default now()
);
create index if not exists login_code_log_email on public.login_code_log (email, sent_at desc);
alter table public.login_code_log enable row level security;
revoke all on public.login_code_log from anon, authenticated;
