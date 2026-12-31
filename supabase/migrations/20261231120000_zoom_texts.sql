-- Texts through Zoom: each rep connects their own Zoom Phone once. What people text back lands on
-- their card by itself, a reply goes out from the CRM, and a STOP on one number counts on all of them.
--
-- Two rules are enforced here, in the database, not on the screen:
--   * nobody who said stop is ever texted again, from any number;
--   * a text goes out only as an answer to someone who wrote to us, or with a saved consent record.

-- ---------------------------------------------------------------- each rep's Zoom sign-in (server only)
create table public.zoom_links (
  profile_id     uuid primary key references public.profiles (id) on delete cascade,
  zoom_user_id   text not null unique,
  phone_number   text not null unique check (phone_number ~ '^\+[1-9]\d{7,14}$'),
  refresh_token  text not null,
  access_token   text,
  expires_at     timestamptz,
  last_error     text,
  connected_at   timestamptz not null default now()
);
create table public.zoom_oauth_states (
  state text primary key, profile_id uuid not null references public.profiles (id) on delete cascade, created_at timestamptz not null default now()
);
alter table public.zoom_links enable row level security;
alter table public.zoom_oauth_states enable row level security;
revoke all on public.zoom_links, public.zoom_oauth_states from anon, authenticated;

/** Who is connected, without the keys. A rep sees their own; an admin sees everyone's. */
create or replace function public.zoom_link_status()
returns table (profile_id uuid, phone_number text, connected_at timestamptz, last_error text)
language sql stable security definer set search_path = public
as $$ select z.profile_id, z.phone_number, z.connected_at, z.last_error from public.zoom_links z
       where z.profile_id = auth.uid() or public.is_admin() $$;
revoke all on function public.zoom_link_status() from public, anon;
grant execute on function public.zoom_link_status() to authenticated;

-- ---------------------------------------------------------------- never text again, on any number
create table public.text_stops (
  phone text primary key, source text not null default 'reply', said text, created_at timestamptz not null default now()
);
alter table public.text_stops enable row level security;
create policy text_stops_read on public.text_stops for select to authenticated using (true);
revoke all on public.text_stops from anon;
revoke insert, update, delete on public.text_stops from authenticated;
insert into public.text_stops (phone, source, created_at)
select distinct on (phone) phone, 'opted out before', coalesce(opted_out_at, now()) from public.text_kit where status = 'opted_out' order by phone, opted_out_at
on conflict do nothing;

/** Any opt-out, however it is recorded, blocks that number on every rep's list. */
create or replace function public.text_stop_everywhere() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'opted_out' and (tg_op = 'INSERT' or old.status is distinct from 'opted_out') then
    insert into public.text_stops (phone, source) values (new.phone, 'opted out') on conflict do nothing;
  elsif tg_op = 'UPDATE' and old.status = 'opted_out' and new.status <> 'opted_out' then
    -- Undoing a wrong tick. Someone who wrote STOP themselves stays stopped.
    delete from public.text_stops where phone = new.phone and source = 'opted out';
  end if;
  return new;
end $$;
create trigger text_kit_stop_everywhere after insert or update of status on public.text_kit
  for each row execute function public.text_stop_everywhere();

-- ---------------------------------------------------------------- proof of consent
create table public.text_consents (
  id bigint generated always as identity primary key,
  phone        text not null check (phone ~ '^\+[1-9]\d{7,14}$'),
  brand        text not null check (brand in ('nuuke', 'story_house')),
  given_at     timestamptz not null,
  how          text not null check (length(btrim(how)) >= 3),       -- the form, page or message where they agreed
  wording      text not null check (length(btrim(wording)) >= 10),  -- what they agreed to, word for word
  proof        text,                                                 -- link to the record
  added_by     uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (phone, brand)
);
alter table public.text_consents enable row level security;
create policy text_consents_admin on public.text_consents for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.text_consents from anon;

-- ---------------------------------------------------------------- every text, once
create table public.zoom_texts (
  message_id  text primary key,
  session_id  text,
  direction   text not null check (direction in ('in', 'out')),
  profile_id  uuid references public.profiles (id) on delete set null,
  kit_id      bigint references public.text_kit (id) on delete set null,
  phone       text not null,          -- the other person
  body        text not null default '',
  at          timestamptz not null default now()
);
create index zoom_texts_phone on public.zoom_texts (phone, at desc);
alter table public.zoom_texts enable row level security;
create policy zoom_texts_read on public.zoom_texts for select to authenticated using (profile_id = (select auth.uid()) or (select public.is_admin()));
revoke all on public.zoom_texts from anon;
revoke insert, update, delete on public.zoom_texts from authenticated;

/** Does this mean "stop texting me"? Whole-message keywords, or a plain request. */
create or replace function public.text_is_stop(p text) returns boolean
language sql immutable
as $$ select btrim(lower(regexp_replace(coalesce(p, ''), '[^a-zA-Z ]', '', 'g'))) in
         ('stop', 'stopall', 'stop all', 'unsubscribe', 'cancel', 'end', 'quit', 'revoke', 'opt out', 'optout', 'remove', 'remove me', 'stop please', 'please stop')
       or coalesce(p, '') ~* '\m(stop|quit) (texting|messaging|contacting|sending)\M|\m(do not|don.?t) (text|contact|message) me\M|\m(remove|take) me (off|from)\M|\munsubscribe\M|\mlose my number\M' $$;

/** A text that came in on a rep's Zoom number. Server only. Returns what happened. */
create or replace function public.zoom_text_in(p_message_id text, p_session text, p_from text, p_to text, p_body text, p_at timestamptz)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  z public.zoom_links;
  k public.text_kit;
  v_body text := left(btrim(replace(coalesce(p_body, ''), E'\r', '')), 4000);
  v_stop boolean := public.text_is_stop(p_body);
begin
  select * into z from public.zoom_links where phone_number = p_to;
  if not found then return 'not one of our numbers'; end if;
  -- The rep's own card first; then whoever texted this person last.
  select * into k from public.text_kit where phone = p_from
   order by (owner_id = z.profile_id) desc, texted_at desc nulls last, id desc limit 1 for update;
  insert into public.zoom_texts (message_id, session_id, direction, profile_id, kit_id, phone, body, at)
  values (p_message_id, p_session, 'in', z.profile_id, k.id, p_from, v_body, coalesce(p_at, now())) on conflict do nothing;
  if not found then return 'already saved'; end if;

  if v_stop then
    insert into public.text_stops (phone, source, said) values (p_from, 'reply', left(v_body, 300)) on conflict do nothing;
    update public.text_kit set status = 'opted_out', opted_out_at = now() where phone = p_from and status <> 'opted_out';
  end if;
  if k.id is not null then
    insert into public.text_thread (kit_id, kind, body, intent, created_at)
    values (k.id, 'them', coalesce(nullif(v_body, ''), '(a picture or file: open it in Zoom)'), case when v_stop then 'stop' end, coalesce(p_at, now()));
    if not v_stop and k.status in ('to_text', 'texted') then
      update public.text_kit set status = 'replied', replied_at = now(), texted_at = coalesce(texted_at, now()) where id = k.id;
    end if;
  end if;
  if not v_stop then
    perform public.notify(z.profile_id, 'texts.reply', coalesce(k.name, p_from) || ' texted back', left(v_body, 160),
      case when k.owner_id = z.profile_id then '/sales/texts?card=' || k.id end, 'success', jsonb_build_object('kit_id', k.id));
  end if;
  return case when v_stop then 'stopped' when k.id is null then 'saved, no card' else 'on the card' end;
end $$;

/** May this rep text this card now? Null when yes, else the reason, in words for people. Server only. */
create or replace function public.zoom_text_block(p_profile uuid, p_kit bigint)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  k public.text_kit;
  v_hour int;
begin
  select * into k from public.text_kit where id = p_kit;
  if not found then return 'That card is gone.'; end if;
  if k.owner_id <> p_profile and not exists (select 1 from public.profiles where id = p_profile and role = 'admin' and is_active) then return 'Not your card.'; end if;
  if exists (select 1 from public.text_stops where phone = k.phone) or k.status = 'opted_out' then return 'They asked us to stop. Nobody can text them.'; end if;
  if not exists (select 1 from public.text_thread where kit_id = k.id and kind = 'them' and created_at > now() - interval '30 days')
     and not exists (select 1 from public.text_consents c where c.phone = k.phone and c.brand = case when k.kit = 'Publishing' then 'story_house' else 'nuuke' end) then
    return 'They have not written to us in 30 days and there is no consent record for this number.';
  end if;
  v_hour := extract(hour from now() at time zone k.time_zone);
  if (v_hour < 8 or v_hour >= 21) and not exists (select 1 from public.text_thread where kit_id = k.id and kind = 'them' and created_at > now() - interval '30 minutes') then
    return 'It is ' || to_char(now() at time zone k.time_zone, 'FMHH12:MI AM') || ' for them. Send between 8 am and 9 pm their time.';
  end if;
  return null;
end $$;

/** A text we sent through Zoom. Server only. */
create or replace function public.zoom_text_out(p_message_id text, p_session text, p_profile uuid, p_kit bigint, p_body text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.zoom_texts (message_id, session_id, direction, profile_id, kit_id, phone, body)
  select p_message_id, p_session, 'out', p_profile, k.id, k.phone, p_body from public.text_kit k where k.id = p_kit on conflict do nothing;
  if found then insert into public.text_thread (kit_id, author_id, kind, body) values (p_kit, p_profile, 'us', p_body); end if;
end $$;

revoke all on function public.zoom_text_in(text, text, text, text, text, timestamptz), public.zoom_text_block(uuid, bigint), public.zoom_text_out(text, text, uuid, bigint, text),
  public.text_stop_everywhere() from public, anon, authenticated;
grant execute on function public.zoom_text_in(text, text, text, text, text, timestamptz), public.zoom_text_block(uuid, bigint), public.zoom_text_out(text, text, uuid, bigint, text) to service_role;
