-- Push notifications in the NUUKE iPhone app (Apple Push Notification service).
-- An iPhone app's device token is saved in push_subscriptions with endpoint 'apns:<token>', so one
-- table, one trigger and one edge function cover both web push and the app.
-- The APNs signing key lives in Supabase Vault ('apns_key' = the .p8 file, 'apns_key_id', 'apns_team_id'),
-- never in the repository.

create or replace function public.save_apns_token(p_token text, p_device text default '')
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = '42501'; end if;
  if p_token !~ '^[0-9a-fA-F]{32,200}$' then raise exception 'bad token' using errcode = '22023'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (auth.uid(), 'apns:' || lower(p_token), '', '', left(coalesce(p_device, ''), 120))
  on conflict (endpoint) do update set user_id = auth.uid(), device = excluded.device;
end
$$;
revoke all on function public.save_apns_token(text, text) from public, anon;
grant execute on function public.save_apns_token(text, text) to authenticated;

-- Same as before, plus the APNs key (only when the person has an iPhone app token).
create or replace function public.push_payload(p_notification bigint, p_secret text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret');
  n public.notifications;
  v_apns boolean;
begin
  if v_secret is null or p_secret is distinct from v_secret then raise exception 'no' using errcode = '42501'; end if;
  select * into n from public.notifications where id = p_notification;
  if n.id is null then return null; end if;
  v_apns := exists (select 1 from public.push_subscriptions where user_id = n.user_id and endpoint like 'apns:%');
  return jsonb_build_object(
    'vapid_public', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_public'),
    'vapid_private', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_private'),
    'apns_key', case when v_apns then (select decrypted_secret from vault.decrypted_secrets where name = 'apns_key') end,
    'apns_key_id', case when v_apns then (select decrypted_secret from vault.decrypted_secrets where name = 'apns_key_id') end,
    'apns_team_id', case when v_apns then (select decrypted_secret from vault.decrypted_secrets where name = 'apns_team_id') end,
    'title', n.title, 'body', coalesce(n.body, ''), 'link', coalesce(n.link, '/'), 'tag', 'n' || n.id,
    'urgent', n.tone in ('danger', 'warning'),
    'unread', (select count(*) from public.notifications x where x.user_id = n.user_id and x.read_at is null),
    'subs', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                        from public.push_subscriptions s where s.user_id = n.user_id), '[]'::jsonb));
end
$$;
revoke all on function public.push_payload(bigint, text) from public, anon, authenticated;
grant execute on function public.push_payload(bigint, text) to service_role;
