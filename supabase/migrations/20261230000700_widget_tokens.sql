-- The iPhone widgets read their numbers with a token of their own, not the app's sign-in: the
-- app's refresh token rotates, and a widget refreshing it would sign the person out of the app.
-- A widget token can only read my_widget() for its person. The app makes one at sign-in
-- (issue_widget_token) and they are deleted at sign-out (revoke_widget_tokens).
create table if not exists public.widget_tokens (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.widget_tokens enable row level security;
revoke all on public.widget_tokens from anon, authenticated;

create or replace function public.issue_widget_token() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into public.widget_tokens (user_id, token_hash) values (auth.uid(), encode(extensions.digest(v, 'sha256'), 'hex'));
  -- A phone or two per person: keep the newest five.
  delete from public.widget_tokens where user_id = auth.uid()
     and id not in (select id from public.widget_tokens where user_id = auth.uid() order by id desc limit 5);
  return v;
end $$;
revoke all on function public.issue_widget_token() from public, anon;
grant execute on function public.issue_widget_token() to authenticated;

create or replace function public.revoke_widget_tokens() returns void
language sql security definer set search_path = public as $$
  delete from public.widget_tokens where user_id = auth.uid()
$$;
revoke all on function public.revoke_widget_tokens() from public, anon;
grant execute on function public.revoke_widget_tokens() to authenticated;

-- The widget's numbers for one person.
create or replace function public.widget_numbers(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p public.profiles;
  v_works boolean;
  v_next public.email_leads;
  v_meet public.email_leads;
  v_open int := 0;
  v_mine int := 0;
  v_late int := 0;
  v_yes int := 0;
  v_book int := 0;
begin
  select * into p from public.profiles where id = p_user and is_active;
  if p.id is null then return null; end if;
  v_works := p.role in ('admin', 'production') or p.is_sales_lead or p.is_project_manager;
  if v_works then
    select count(*), count(*) filter (where taken_by = p_user), count(*) filter (where due_at < now())
      into v_open, v_mine, v_late
      from public.email_leads
     where stage in ('yes_1', 'ready_to_build', 'building') and send_after is null
       and coalesce(yes_at, stage_at) > now() - interval '48 hours';
    select * into v_next from public.email_leads
     where stage in ('yes_1', 'ready_to_build', 'building') and send_after is null
       and coalesce(yes_at, stage_at) > now() - interval '48 hours' and (taken_by is null or taken_by = p_user)
     order by (taken_by = p_user) desc nulls last, due_at limit 1;
    select count(*) into v_yes from public.email_leads
     where (yes_at at time zone 'Asia/Karachi')::date = (now() at time zone 'Asia/Karachi')::date;
    select count(*) into v_book from public.email_leads where stage = 'meeting_requested';
  end if;
  select * into v_meet from public.email_leads
   where closer_id = p_user and stage = 'booked' and meeting_time > now() - interval '30 minutes'
   order by meeting_time limit 1;
  return jsonb_build_object(
    'name', split_part(p.full_name, ' ', 1), 'role', p.role, 'works_samples', v_works,
    'open', v_open, 'mine', v_mine, 'late', v_late, 'yes_today', v_yes, 'to_book', v_book,
    'next', case when v_next.id is null then null else jsonb_build_object(
      'id', v_next.id, 'who', public.lead_label(v_next), 'what', public.sample_what(v_next), 'due_at', v_next.due_at,
      'yes_at', coalesce(v_next.yes_at, v_next.stage_at), 'mine', coalesce(v_next.taken_by = p_user, false),
      'priority', case when v_next.stage = 'ready_to_build' or btrim(v_next.answers) <> '' then 1 else 2 end) end,
    'meeting', case when v_meet.id is null then null else jsonb_build_object(
      'id', v_meet.id, 'who', public.lead_label(v_meet), 'starts_at', v_meet.meeting_time, 'tz', v_meet.meeting_tz) end);
end $$;
revoke all on function public.widget_numbers(uuid) from public, anon, authenticated;

create or replace function public.my_widget() returns jsonb
language sql stable security definer set search_path = public as $$ select public.widget_numbers(auth.uid()) $$;
revoke all on function public.my_widget() from public, anon;
grant execute on function public.my_widget() to authenticated;

-- What the widget calls: its token is the key, and it only ever gets these numbers.
create or replace function public.widget_by_token(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_user uuid;
begin
  if p_token is null or length(p_token) <> 48 then return null; end if;
  update public.widget_tokens set last_used_at = now()
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  returning user_id into v_user;
  if v_user is null then return null; end if;
  return public.widget_numbers(v_user);
end $$;
revoke all on function public.widget_by_token(text) from public;
grant execute on function public.widget_by_token(text) to anon, authenticated;
