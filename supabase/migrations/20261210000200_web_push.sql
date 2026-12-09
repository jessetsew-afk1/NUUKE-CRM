-- Push notifications to phones and computers, even with the CRM closed (web push).
-- Each device that allows notifications saves a subscription here. Every new notification is
-- handed to the "push" edge function, which sends it to that person's devices.
-- The signing keys live in Supabase Vault (vault secrets 'push_vapid_private', 'push_vapid_public',
-- 'push_hook_secret'), never in the repository.

create extension if not exists pg_net with schema extensions;

create table if not exists public.push_subscriptions (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  device      text not null default '',
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.push_subscriptions from anon;

-- Save (or move to this person) a device's subscription.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device text default '')
returns void
language sql security definer set search_path = public
as $$
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(coalesce(p_device, ''), 120))
  on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device
$$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- What the edge function needs to send: the keys, a notification, and its person's devices. Service role only.
create or replace function public.push_payload(p_notification bigint, p_secret text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret');
  n public.notifications;
begin
  if v_secret is null or p_secret is distinct from v_secret then raise exception 'no' using errcode = '42501'; end if;
  select * into n from public.notifications where id = p_notification;
  if n.id is null then return null; end if;
  return jsonb_build_object(
    'vapid_public', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_public'),
    'vapid_private', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_private'),
    'title', n.title, 'body', coalesce(n.body, ''), 'link', coalesce(n.link, '/'), 'tag', 'n' || n.id,
    'urgent', n.tone in ('danger', 'warning'),
    'subs', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                        from public.push_subscriptions s where s.user_id = n.user_id), '[]'::jsonb));
end
$$;
revoke all on function public.push_payload(bigint, text) from public, anon, authenticated;
grant execute on function public.push_payload(bigint, text) to service_role;

create or replace function public.push_result(p_secret text, p_ok bigint[], p_gone bigint[])
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_secret is distinct from (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret') then
    raise exception 'no' using errcode = '42501';
  end if;
  update public.push_subscriptions set last_ok_at = now() where id = any (coalesce(p_ok, '{}'));
  delete from public.push_subscriptions where id = any (coalesce(p_gone, '{}'));
end
$$;
revoke all on function public.push_result(text, bigint[], bigint[]) from public, anon, authenticated;
grant execute on function public.push_result(text, bigint[], bigint[]) to service_role;

-- Every new notification for someone with a device: hand it to the edge function (async, never blocks).
create or replace function public.notifications_push()
returns trigger
language plpgsql security definer set search_path = public, extensions
as $$
declare v_secret text;
begin
  if not exists (select 1 from public.push_subscriptions where user_id = new.user_id) then return new; end if;
  v_secret := (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret');
  if v_secret is null then return new; end if;
  perform net.http_post(
    url := 'https://wmhncjzxvomyqucoahhh.supabase.co/functions/v1/push',
    body := jsonb_build_object('id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 8000);
  return new;
exception when others then
  return new; -- a push problem must never stop the notification itself
end
$$;
drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert on public.notifications for each row execute function public.notifications_push();
