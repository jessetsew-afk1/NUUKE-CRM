-- Google Calendar invites from jesse@nuuke.us. An admin connects the Workspace account once
-- ("Connect Google Calendar" on Outreach › Meetings); after that, giving a meeting to a closer
-- puts it on that calendar with a Google Meet link and invites the closer and the prospect.
-- The tokens live here, readable by the server only (the `google` edge function).
create table if not exists public.google_accounts (
  email         text primary key,
  refresh_token text not null,
  access_token  text,
  expires_at    timestamptz,
  connected_by  uuid references public.profiles (id) on delete set null,
  connected_at  timestamptz not null default now()
);
alter table public.google_accounts enable row level security;
revoke all on public.google_accounts from anon, authenticated;

create table if not exists public.google_oauth_states (
  state      text primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.google_oauth_states enable row level security;
revoke all on public.google_oauth_states from anon, authenticated;

alter table public.meetings
  add column if not exists google_event_id text,
  add column if not exists invite_sent_at  timestamptz,
  add column if not exists invite_error    text;

-- For the admins' screen: is Google connected, and as whom. No tokens leave the database.
create or replace function public.google_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.is_admin() then null else coalesce(
    (select jsonb_build_object('connected', true, 'email', email, 'connected_at', connected_at)
       from public.google_accounts order by connected_at desc limit 1),
    jsonb_build_object('connected', false)) end
$$;
revoke all on function public.google_status() from public, anon;
grant execute on function public.google_status() to authenticated;
