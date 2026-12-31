-- Automatic texts: the same lists, words, order and hours the reps already use by hand, sent from
-- each rep's own Zoom number. Every minute the database picks at most one text per rep whose
-- campaign is on; the zoom-texts function sends it and reports back.
--   * A text is claimed before it leaves, so the same one can never go out twice.
--   * Only people with a saved consent record, never anyone who said stop, only 9am to 8pm their time.
--   * Three refusals from Zoom in a row switch that rep's campaign off and tell the admins.

create index if not exists text_kit_phone on public.text_kit (phone);

create table public.text_campaigns (
  profile_id   uuid primary key references public.profiles (id) on delete cascade,
  is_on        boolean not null default false,
  per_day      int not null default 50 check (per_day between 1 and 250),
  wait_until   timestamptz,          -- Zoom asked us to slow down
  problem      text,                 -- why it switched itself off
  changed_by   uuid references public.profiles (id) on delete set null,
  changed_at   timestamptz not null default now()
);
create table public.text_sends (
  id          bigint generated always as identity primary key,
  kit_id      bigint not null references public.text_kit (id) on delete cascade,
  touch       int not null check (touch between 1 and 3),
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  phone       text not null,
  state       text not null default 'sending' check (state in ('sending', 'sent', 'unsure', 'failed')),
  error       text,
  at          timestamptz not null default now(),
  unique (kit_id, touch)
);
create index text_sends_profile on public.text_sends (profile_id, at desc);
create index text_sends_phone on public.text_sends (phone, at desc);
alter table public.text_campaigns enable row level security;
alter table public.text_sends enable row level security;
revoke all on public.text_campaigns, public.text_sends from anon, authenticated;

/** Everyone on one rep's list whose next text is due, leaving out anyone who must not get it. Server only. */
create or replace function public.text_campaign_due(p_profile uuid)
returns table (kit_id bigint, touch int, phone text, message text, has_consent boolean, is_open boolean, sort1 timestamptz, sort2 int)
language sql stable security definer set search_path = public
as $$
  with c as (
    select k.*,
      case when k.status = 'to_text' then 1
           when k.touch2_at is null then case when k.followup_2 is not null and k.texted_at <= now() - interval '3 days' then 2 end
           when k.touch3_at is null then case when k.followup_3 is not null and k.touch2_at <= now() - interval '3 days' then 3 end end as t
    from public.text_kit k
    where k.owner_id = p_profile and (k.status = 'to_text' or (k.status = 'texted' and k.texted_at is not null))
  )
  select c.id, c.t, c.phone, case c.t when 1 then c.message when 2 then c.followup_2 else c.followup_3 end,
    exists (select 1 from public.text_consents x where x.phone = c.phone and x.brand = case when c.kit = 'Publishing' then 'story_house' else 'nuuke' end),
    extract(hour from now() at time zone c.time_zone) >= 9 and extract(hour from now() at time zone c.time_zone) < 20,
    coalesce(c.touch2_at, c.texted_at), c.position
  from c
  where c.t is not null
    and not exists (select 1 from public.text_stops s where s.phone = c.phone)
    and not exists (select 1 from public.text_sends s where s.kit_id = c.id and s.touch = c.t)
    -- The rest of the CRM already says no: do not call, said no on a call, wrong or dead number, or already a client or booked.
    and not exists (select 1 from public.leads l where l.phone_key = right(c.phone, 10)
      and l.status::text in ('do_not_call', 'not_interested', 'wrong_person', 'invalid_number', 'meeting_booked', 'won'))
    -- The same person on someone else's list: not while they're talking to us, and not within 3 days.
    and not exists (select 1 from public.text_kit o where o.phone = c.phone and o.id <> c.id
      and (o.status in ('replied', 'interested', 'meeting_booked', 'opted_out', 'blocked')
           or greatest(o.texted_at, o.touch2_at, o.touch3_at) > now() - interval '3 days'))
    and not exists (select 1 from public.text_sends s where s.phone = c.phone and s.kit_id <> c.id and s.state <> 'failed' and s.at > now() - interval '3 days')
$$;

/** Write on the card that a text went out, just as a rep's tick would. */
create or replace function public.text_campaign_tick_card(p_kit bigint, p_touch int)
returns void
language sql security definer set search_path = public
as $$
  update public.text_kit set
    status    = case when status = 'to_text' then 'texted' else status end,
    texted_at = case when p_touch = 1 then coalesce(texted_at, now()) else texted_at end,
    touch2_at = case when p_touch = 2 then coalesce(touch2_at, now()) else touch2_at end,
    touch3_at = case when p_touch = 3 then coalesce(touch3_at, now()) else touch3_at end
  where id = p_kit
$$;

/** The next text for each rep whose turn it is, claimed. Null when the caller isn't our own timer. */
create or replace function public.text_campaign_claim(p_secret text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  c record;
  d record;
  s record;
  v_today int;
  v_id bigint;
  v_out jsonb := '[]'::jsonb;
begin
  if p_secret is null or p_secret is distinct from (select decrypted_secret from vault.decrypted_secrets where name = 'text_campaign_secret') then return null; end if;
  if not pg_try_advisory_xact_lock(hashtext('text_campaign_claim')) then return v_out; end if;

  -- Sent, but we never heard back: count it as sent, so nobody gets it twice.
  for s in update public.text_sends set state = 'unsure', error = 'No answer from Zoom' where state = 'sending' and at < now() - interval '5 minutes' returning kit_id, touch loop
    perform public.text_campaign_tick_card(s.kit_id, s.touch);
  end loop;

  for c in
    select t.*, p.full_name from public.text_campaigns t
      join public.zoom_links z on z.profile_id = t.profile_id
      join public.profiles p on p.id = t.profile_id and p.is_active
     where t.is_on and (t.wait_until is null or t.wait_until <= now())
  loop
    select count(*) into v_today from public.text_sends where profile_id = c.profile_id and state <> 'failed' and at > now() - interval '24 hours';
    continue when v_today >= c.per_day;
    -- Spread the day's texts over ten hours instead of sending them in a burst.
    continue when exists (select 1 from public.text_sends where profile_id = c.profile_id and at > now() - make_interval(secs => 36000.0 / c.per_day));
    -- Same turns as Up next: 5 follow-ups, then 5 new texts. When one runs out, the other carries on.
    select * into d from public.text_campaign_due(c.profile_id) x where x.has_consent and x.is_open
     order by ((x.touch > 1) = (v_today % 10 < 5)) desc, case when x.touch > 1 then x.sort1 end nulls last, x.sort2, x.kit_id limit 1;
    continue when not found;
    insert into public.text_sends (kit_id, touch, profile_id, phone) values (d.kit_id, d.touch, c.profile_id, d.phone)
      on conflict do nothing returning id into v_id;
    continue when v_id is null;
    v_out := v_out || jsonb_build_object('send_id', v_id, 'profile_id', c.profile_id, 'sender', c.full_name, 'phone', d.phone, 'message', d.message);
  end loop;
  return v_out;
end $$;

/**
 * What happened to a claimed text. sent / unsure: ticked on the card. failed: Zoom refused this one.
 * later: nothing left our side; try again after p_wait. off: this rep's Zoom sign-in no longer works.
 */
create or replace function public.text_campaign_done(p_send bigint, p_state text, p_message_id text default null, p_session text default null, p_body text default null, p_error text default null, p_wait timestamptz default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  s public.text_sends;
  v_name text;
begin
  select * into s from public.text_sends where id = p_send for update;
  if not found or s.state not in ('sending', 'unsure') then return; end if;
  if p_state in ('later', 'off') then
    delete from public.text_sends where id = s.id;
    update public.text_campaigns set wait_until = coalesce(p_wait, now() + interval '1 hour') where profile_id = s.profile_id;
  else
    update public.text_sends set state = p_state, error = left(p_error, 300) where id = s.id;
  end if;
  if p_state in ('sent', 'unsure') then
    perform public.text_campaign_tick_card(s.kit_id, s.touch);
    if p_message_id is not null then
      insert into public.zoom_texts (message_id, session_id, direction, profile_id, kit_id, phone, body)
      values (p_message_id, p_session, 'out', s.profile_id, s.kit_id, s.phone, coalesce(p_body, '')) on conflict do nothing;
    end if;
  end if;
  if p_state = 'off' or (p_state = 'failed' and
     (select count(*) = 3 and bool_and(state = 'failed') from (select state from public.text_sends where profile_id = s.profile_id order by id desc limit 3) l)) then
    update public.text_campaigns set is_on = false, problem = left(coalesce(p_error, 'Zoom refused 3 texts in a row'), 300) where profile_id = s.profile_id;
    select full_name into v_name from public.profiles where id = s.profile_id;
    perform public.notify_admins('texts.campaign', 'Automatic texts stopped for ' || coalesce(v_name, 'someone'), left(coalesce(p_error, ''), 160), '/sales/texts', 'warning', '{}'::jsonb);
  end if;
end $$;

/** Admin: how each connected or listed rep's campaign is doing. */
create or replace function public.text_campaign_status()
returns table (profile_id uuid, full_name text, phone_number text, is_on boolean, per_day int, problem text, sent_24h int, ready int, no_consent int)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name, z.phone_number, coalesce(c.is_on, false), coalesce(c.per_day, 50), coalesce(c.problem, z.last_error),
    (select count(*)::int from public.text_sends s where s.profile_id = p.id and s.state <> 'failed' and s.at > now() - interval '24 hours'),
    d.ready, d.missing
  from public.profiles p
  left join public.zoom_links z on z.profile_id = p.id
  left join public.text_campaigns c on c.profile_id = p.id
  cross join lateral (select count(*) filter (where x.has_consent)::int as ready, count(*) filter (where not x.has_consent)::int as missing from public.text_campaign_due(p.id) x) d
  where p.is_active and exists (select 1 from public.text_kit k where k.owner_id = p.id)
  order by p.full_name;
end $$;

/** Admin: switch one rep's campaign on or off, and how many texts a day. */
create or replace function public.text_campaign_set(p_profile uuid, p_on boolean, p_per_day int)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_on and not exists (select 1 from public.zoom_links where profile_id = p_profile) then
    raise exception 'They need to connect their Zoom first' using errcode = '22023';
  end if;
  insert into public.text_campaigns (profile_id, is_on, per_day, changed_by) values (p_profile, p_on, p_per_day, auth.uid())
  on conflict (profile_id) do update set is_on = p_on, per_day = p_per_day, changed_by = auth.uid(), changed_at = now(),
    problem = case when p_on then null else text_campaigns.problem end, wait_until = case when p_on then null else text_campaigns.wait_until end;
  -- Give refused texts another go after someone has looked at the problem.
  if p_on then delete from public.text_sends where profile_id = p_profile and state = 'failed'; end if;
end $$;

/**
 * Admin: load who agreed to texts. Only phone and date per person; the form's name and its exact
 * words are given once for the whole list. Keeps only people who are on a texting list for that brand.
 */
create or replace function public.text_consents_load(p_brand text, p_how text, p_wording text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_rows int; v_saved int; v_bad int; v_unknown int;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_array_length(p_rows) > 1000 then raise exception 'Too many rows at once' using errcode = '22023'; end if;
  create temp table if not exists _consent (phone text, given date) on commit drop;
  truncate _consent;
  insert into _consent
    select case when length(d) = 10 then '+1' || d when length(d) between 11 and 15 then '+' || d end,
           case when r ->> 'date' ~ '^\d{4}-\d\d-\d\d$' then (r ->> 'date')::date end
    from (select e as r, regexp_replace(coalesce(e ->> 'phone', ''), '\D', '', 'g') as d from jsonb_array_elements(p_rows) e) q;
  select count(*), count(*) filter (where phone is null or given is null or given > current_date + 1) into v_rows, v_bad from _consent;
  delete from _consent where phone is null or given is null or given > current_date + 1;
  select count(*) into v_unknown from _consent c
   where not exists (select 1 from public.text_kit k where k.phone = c.phone and (k.kit = 'Publishing') = (p_brand = 'story_house'));
  insert into public.text_consents (phone, brand, given_at, how, wording)
    select c.phone, p_brand, min(c.given), p_how, p_wording from _consent c
     where exists (select 1 from public.text_kit k where k.phone = c.phone and (k.kit = 'Publishing') = (p_brand = 'story_house'))
     group by c.phone
  on conflict (phone, brand) do update set given_at = excluded.given_at, how = excluded.how, wording = excluded.wording, added_by = auth.uid(), created_at = now();
  get diagnostics v_saved = row_count;
  return jsonb_build_object('rows', v_rows, 'saved', v_saved, 'no_date_or_phone', v_bad, 'not_on_a_list', v_unknown);
end $$;

revoke all on function public.text_campaign_due(uuid), public.text_campaign_tick_card(bigint, int), public.text_campaign_claim(text),
  public.text_campaign_done(bigint, text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.text_campaign_claim(text), public.text_campaign_done(bigint, text, text, text, text, text, timestamptz) to service_role;
revoke all on function public.text_campaign_status(), public.text_campaign_set(uuid, boolean, int), public.text_consents_load(text, text, text, jsonb) from public, anon;
grant execute on function public.text_campaign_status(), public.text_campaign_set(uuid, boolean, int), public.text_consents_load(text, text, text, jsonb) to authenticated;

-- The timer. Its key is made here and never leaves the database and the function's memory.
create or replace function public.text_campaign_run() returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.text_campaigns where is_on) then return; end if;
  perform net.http_post(url := 'https://wmhncjzxvomyqucoahhh.supabase.co/functions/v1/zoom-texts', body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-campaign-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'text_campaign_secret')),
    timeout_milliseconds := 30000);
end $$;
revoke all on function public.text_campaign_run() from public, anon, authenticated;
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'text_campaign_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'text_campaign_secret');
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'nuuke-text-campaign';
  perform cron.schedule('nuuke-text-campaign', '* * * * *', 'select public.text_campaign_run()');
exception when others then raise notice 'No timer here: %', sqlerrm; -- no vault or pg_cron locally
end $$;
