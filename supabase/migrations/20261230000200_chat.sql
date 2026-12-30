-- =============================================================================
-- NUUKE CRM — Chats
--
-- Every project keeps its two chats (client and team, in project_messages). On top of that:
--   * replies, attachments (photos, videos, files, voice notes), @mentions, edits for 15 minutes,
--     delete for everyone for 48 hours (admins any time), and "Discuss in Team" quotes;
--   * reactions, up to 3 pinned messages per chat, read receipts ("Seen by", ticks);
--   * per-person chat settings: pinned chats, mute, all / mentions / nothing, archive, mark unread;
--   * direct messages between staff (never clients);
--   * a private "chat" bucket whose folders follow the same rules as the chats;
--   * alerts that respect mute and mentions-only, and that come one per chat per few minutes.
--
-- The rule that matters most is enforced here, not in the app: a client can read their own
-- project's client chat and nothing else. Team chats, DMs and their files never reach them.
-- Agency-wide channels (#announcements…) are not part of this version.
-- =============================================================================

/* --------------------------------------------------------------------------- who can read what */
-- The person asking: can they read this project's channel?
create or replace function public.chat_can_read(p_project bigint, p_channel text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(p_channel in ('client', 'team')
    and public.can_see_project(p_project)
    and (p_channel = 'client' or public.can_work_project(p_project)), false)
$$;

-- The same question about someone else (for alerts and mentions). Mirrors project_access().
create or replace function public.user_reads_channel(p_user uuid, p_project bigint, p_channel text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select p_channel in ('client', 'team')
       and (pr.role = 'admin'
            or (pr.is_project_manager and pr.role <> 'client')
            or exists (select 1 from public.project_members pm where pm.project_id = p_project and pm.profile_id = pr.id))
       and (p_channel = 'client' or pr.role <> 'client')
      from public.profiles pr
     where pr.id = p_user and pr.is_active), false)
$$;
revoke execute on function public.user_reads_channel(uuid, bigint, text) from public, anon, authenticated;

/* ----------------------------------------------------------------------- direct messages (staff) */
create table if not exists public.dm_threads (
  id               bigint generated always as identity primary key,
  pair_key         text unique,                       -- '<uuid>:<uuid>' (sorted) for a one-to-one chat; null for a group
  title            text check (title is null or length(title) <= 80),
  created_by       uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  last_message_at  timestamptz
);

create table if not exists public.dm_members (
  thread_id  bigint not null references public.dm_threads (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  added_at   timestamptz not null default now(),
  primary key (thread_id, user_id)
);
create index if not exists dm_members_user on public.dm_members (user_id);

-- In this DM, and still on the team? (A login turned into a client loses its DMs.)
create or replace function public.in_dm(p_thread bigint)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_staff() and exists (select 1 from public.dm_members where thread_id = p_thread and user_id = auth.uid())
$$;

create table if not exists public.dm_messages (
  id           bigint generated always as identity primary key,
  thread_id    bigint not null references public.dm_threads (id) on delete cascade,
  author_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body         text not null default '',
  reply_to     bigint references public.dm_messages (id) on delete set null,
  attachments  jsonb not null default '[]'::jsonb,
  mentions     uuid[] not null default '{}',
  nonce        uuid,
  edited_at    timestamptz,
  deleted_at   timestamptz,
  deleted_by   uuid references public.profiles (id) on delete set null,
  touched_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists dm_messages_thread on public.dm_messages (thread_id, id desc);
alter table public.dm_messages drop constraint if exists dm_messages_body_check;
alter table public.dm_messages add constraint dm_messages_body_check
  check (length(body) <= 100000 and (length(btrim(body)) > 0 or attachments <> '[]'::jsonb or deleted_at is not null));

/* ---------------------------------------------------- project messages: replies, files, edits */
alter table public.project_messages add column if not exists reply_to bigint references public.project_messages (id) on delete set null;
-- "Discuss in Team": a team message that quotes a client message. Nothing goes the other way.
alter table public.project_messages add column if not exists quote_of bigint references public.project_messages (id) on delete set null;
-- [{ path, name, size, mime, kind: image|video|file|voice, duration?, waveform?, width?, height? }]
alter table public.project_messages add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table public.project_messages add column if not exists mentions uuid[] not null default '{}';
alter table public.project_messages add column if not exists nonce uuid;            -- the sender's id for an optimistic copy
alter table public.project_messages add column if not exists edited_at timestamptz;
alter table public.project_messages add column if not exists deleted_at timestamptz; -- "This message was deleted"
alter table public.project_messages add column if not exists deleted_by uuid references public.profiles (id) on delete set null;
alter table public.project_messages add column if not exists touched_at timestamptz; -- bumped by reactions and pins, so live viewers refresh it

alter table public.project_messages drop constraint if exists project_messages_body_check;
alter table public.project_messages add constraint project_messages_body_check
  check (length(body) <= 100000 and (length(btrim(body)) > 0 or attachments <> '[]'::jsonb or deleted_at is not null));
create index if not exists project_messages_chat on public.project_messages (project_id, channel, id desc);

-- The client's own time zone, shown to staff in the chat header ("10:42 AM · client time").
alter table public.projects add column if not exists client_timezone text
  check (client_timezone is null or client_timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$');

-- Attachments must sit in the chat's own folder of the "chat" bucket: p/<project>/<channel>/… or dm/<thread>/…
create or replace function public.chat_attachments_ok(p_attachments jsonb, p_prefix text)
returns boolean
language plpgsql immutable set search_path = public
as $$
declare a jsonb;
begin
  if jsonb_typeof(p_attachments) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_attachments) > 10 or length(p_attachments::text) > 20000 then return false; end if;
  for a in select * from jsonb_array_elements(p_attachments) loop
    if jsonb_typeof(a) <> 'object' or jsonb_typeof(a->'path') <> 'string' then return false; end if;
    if left(a->>'path', length(p_prefix)) <> p_prefix or a->>'path' like '%..%' or a->>'path' !~ '^[A-Za-z0-9/_.() -]+$' then return false; end if;
    if coalesce(a->>'kind', '') not in ('image', 'video', 'file', 'voice') then return false; end if;
  end loop;
  return true;
end
$$;

-- What a message says in one line, for alerts and the chat list.
create or replace function public.chat_preview(p_body text, p_attachments jsonb)
returns text
language sql immutable set search_path = public
as $$
  select case
    when length(btrim(coalesce(p_body, ''))) > 0 then left(regexp_replace(btrim(p_body), '\s+', ' ', 'g'), 160)
    when coalesce(jsonb_array_length(p_attachments), 0) = 0 then 'Message'
    when p_attachments->0->>'kind' = 'voice' then '🎤 Voice message'
    when p_attachments->0->>'kind' = 'image' and jsonb_array_length(p_attachments) > 1 then '📷 ' || jsonb_array_length(p_attachments) || ' photos'
    when p_attachments->0->>'kind' = 'image' then '📷 Photo'
    when p_attachments->0->>'kind' = 'video' then '🎬 Video'
    else '📎 ' || coalesce(nullif(p_attachments->0->>'name', ''), 'File')
  end
$$;

-- Keep what people send honest: no back-dating, replies stay in their chat, mentions only of
-- people who can read it, and files only from the chat's own folder.
create or replace function public.project_messages_guard()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null then new.created_at := now(); end if;
  new.edited_at := null;
  new.deleted_at := null;
  new.deleted_by := null;
  new.touched_at := null;
  if new.reply_to is not null and not exists (
    select 1 from public.project_messages m where m.id = new.reply_to and m.project_id = new.project_id and m.channel = new.channel) then
    raise exception 'That message is not in this chat' using errcode = '22023';
  end if;
  if new.quote_of is not null and not (new.channel = 'team' and exists (
    select 1 from public.project_messages m where m.id = new.quote_of and m.project_id = new.project_id and m.channel = 'client')) then
    raise exception 'Only a client message can be discussed in the team chat' using errcode = '22023';
  end if;
  if not public.chat_attachments_ok(new.attachments, 'p/' || new.project_id || '/' || new.channel || '/') then
    raise exception 'Those files are not in this chat' using errcode = '22023';
  end if;
  new.mentions := coalesce(array(
    select distinct u from unnest(new.mentions) u
     where u <> new.author_id and public.user_reads_channel(u, new.project_id, new.channel) limit 50), '{}');
  return new;
end
$$;
drop trigger if exists project_messages_guard on public.project_messages;
create trigger project_messages_guard before insert on public.project_messages
  for each row execute function public.project_messages_guard();

create or replace function public.dm_messages_guard()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.created_at := now();
  new.edited_at := null;
  new.deleted_at := null;
  new.deleted_by := null;
  new.touched_at := null;
  if new.reply_to is not null and not exists (select 1 from public.dm_messages m where m.id = new.reply_to and m.thread_id = new.thread_id) then
    raise exception 'That message is not in this chat' using errcode = '22023';
  end if;
  if not public.chat_attachments_ok(new.attachments, 'dm/' || new.thread_id || '/') then
    raise exception 'Those files are not in this chat' using errcode = '22023';
  end if;
  new.mentions := coalesce(array(
    select distinct u from unnest(new.mentions) u
     where u <> new.author_id and exists (select 1 from public.dm_members d where d.thread_id = new.thread_id and d.user_id = u) limit 50), '{}');
  return new;
end
$$;
drop trigger if exists dm_messages_guard on public.dm_messages;
create trigger dm_messages_guard before insert on public.dm_messages
  for each row execute function public.dm_messages_guard();

/* ---------------------------------------------------------------------- reactions and pins */
-- One table for both kinds of chat: exactly one of the two message columns is set.
create table if not exists public.chat_reactions (
  id             bigint generated always as identity primary key,   -- a plain id, so live delete events reveal nothing
  message_id     bigint references public.project_messages (id) on delete cascade,
  dm_message_id  bigint references public.dm_messages (id) on delete cascade,
  user_id        uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  emoji          text not null check (length(emoji) between 1 and 16),
  created_at     timestamptz not null default now(),
  check (num_nonnulls(message_id, dm_message_id) = 1),
  constraint chat_reactions_one unique nulls not distinct (message_id, dm_message_id, user_id, emoji)
);
create index if not exists chat_reactions_dm on public.chat_reactions (dm_message_id) where dm_message_id is not null;

-- Up to 3 live pins per chat (24 hours, 7 days or 30 days). In project chats only staff pin.
create table if not exists public.chat_pins (
  id             bigint generated always as identity primary key,
  message_id     bigint references public.project_messages (id) on delete cascade,
  dm_message_id  bigint references public.dm_messages (id) on delete cascade,
  pinned_by      uuid default auth.uid() references public.profiles (id) on delete set null,
  pinned_at      timestamptz not null default now(),
  expires_at     timestamptz,
  check (num_nonnulls(message_id, dm_message_id) = 1),
  constraint chat_pins_one unique nulls not distinct (message_id, dm_message_id)
);
create index if not exists chat_pins_dm on public.chat_pins (dm_message_id) where dm_message_id is not null;

/* ------------------------------------------------------------- per-person state of each chat */
-- One row per person per chat (a project's client chat, its team chat, or a DM): how far they
-- have read and received, and their settings for it.
create table if not exists public.chat_state (
  user_id        uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  project_id     bigint references public.projects (id) on delete cascade,
  channel        text check (channel in ('client', 'team')),
  thread_id      bigint references public.dm_threads (id) on delete cascade,
  last_read_id   bigint not null default 0,
  last_read_at   timestamptz,
  delivered_id   bigint not null default 0,
  pinned_at      timestamptz,
  muted_until    timestamptz,                         -- 'infinity' = muted for good
  notify         text not null default 'all' check (notify in ('all', 'mentions', 'none')),
  archived_at    timestamptz,
  unread_mark    boolean not null default false,      -- "Mark as unread"
  check ((project_id is not null and channel is not null and thread_id is null)
      or (project_id is null and channel is null and thread_id is not null)),
  constraint chat_state_key unique nulls not distinct (user_id, project_id, channel, thread_id)
);
create index if not exists chat_state_project on public.chat_state (project_id, channel) where project_id is not null;
create index if not exists chat_state_thread on public.chat_state (thread_id) where thread_id is not null;

-- Bring over how far everyone had read before this version.
insert into public.chat_state (user_id, project_id, channel, last_read_id, last_read_at, delivered_id)
select r.profile_id, r.project_id, c.channel, coalesce(x.max_id, 0), x.seen, coalesce(x.max_id, 0)
  from public.project_reads r
 cross join (values ('client'), ('team')) c (channel)
 cross join lateral (
   select case c.channel when 'team' then r.team_seen_at else r.messages_seen_at end as seen,
          (select max(m.id) from public.project_messages m
            where m.project_id = r.project_id and m.channel = c.channel
              and m.created_at <= case c.channel when 'team' then r.team_seen_at else r.messages_seen_at end) as max_id
 ) x
 where public.user_reads_channel(r.profile_id, r.project_id, c.channel)
on conflict on constraint chat_state_key do nothing;

/* ------------------------------------------------------------------------------------ RLS */
alter table public.dm_threads     enable row level security;
alter table public.dm_members     enable row level security;
alter table public.dm_messages    enable row level security;
alter table public.chat_reactions enable row level security;
alter table public.chat_pins      enable row level security;
alter table public.chat_state     enable row level security;
revoke all on public.dm_threads, public.dm_members, public.dm_messages, public.chat_reactions, public.chat_pins, public.chat_state from anon;
revoke truncate, references, trigger on public.dm_threads, public.dm_members, public.dm_messages, public.chat_reactions, public.chat_pins, public.chat_state from authenticated;

-- DMs: members only, and only while they are staff. Threads and members are made by start_dm().
drop policy if exists dm_threads_read on public.dm_threads;
create policy dm_threads_read on public.dm_threads for select to authenticated using (public.in_dm(id));
drop policy if exists dm_members_read on public.dm_members;
create policy dm_members_read on public.dm_members for select to authenticated using (public.in_dm(thread_id));
drop policy if exists dm_messages_read on public.dm_messages;
create policy dm_messages_read on public.dm_messages for select to authenticated using (public.in_dm(thread_id));
drop policy if exists dm_messages_insert on public.dm_messages;
create policy dm_messages_insert on public.dm_messages for insert to authenticated
  with check (author_id = auth.uid() and public.in_dm(thread_id));

-- Reactions and pins: seen by whoever can read the message. Written only through the functions below.
drop policy if exists chat_reactions_read on public.chat_reactions;
create policy chat_reactions_read on public.chat_reactions for select to authenticated using (
  exists (select 1 from public.project_messages m where m.id = message_id and public.chat_can_read(m.project_id, m.channel))
  or exists (select 1 from public.dm_messages d where d.id = dm_message_id and public.in_dm(d.thread_id)));
drop policy if exists chat_pins_read on public.chat_pins;
create policy chat_pins_read on public.chat_pins for select to authenticated using (
  exists (select 1 from public.project_messages m where m.id = message_id and public.chat_can_read(m.project_id, m.channel))
  or exists (select 1 from public.dm_messages d where d.id = dm_message_id and public.in_dm(d.thread_id)));

-- Your own chat state only; it changes through the functions below.
drop policy if exists chat_state_own on public.chat_state;
create policy chat_state_own on public.chat_state for select to authenticated using (user_id = auth.uid());

-- project_messages keeps its read/insert policies (client chat for the project, team chat for the team).
-- There is still no update policy: edits, deletes, reactions and pins go through the functions below.
-- Removing a row outright stays with admins; everyone else deletes "for everyone" (a tombstone).
drop policy if exists project_messages_delete on public.project_messages;
create policy project_messages_delete on public.project_messages for delete to authenticated using (public.is_admin());

/* ------------------------------------------------------------------------------- functions */
-- Read up to a message (default: the newest). Also clears that chat's waiting alerts.
create or replace function public.chat_mark_read(p_kind text, p_id bigint, p_channel text default null, p_upto bigint default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_channel text;
  v_max bigint;
begin
  if v_me is null then return; end if;
  if p_kind = 'p' then
    foreach v_channel in array case when p_channel is null then array['client', 'team'] else array[p_channel] end loop
      continue when not public.chat_can_read(p_id, v_channel);
      select max(m.id) into v_max from public.project_messages m where m.project_id = p_id and m.channel = v_channel;
      if v_max is not null then v_max := least(coalesce(p_upto, v_max), v_max); end if;
      insert into public.chat_state (user_id, project_id, channel, last_read_id, last_read_at, delivered_id)
      values (v_me, p_id, v_channel, coalesce(v_max, 0), now(), coalesce(v_max, 0))
      on conflict on constraint chat_state_key do update
        set last_read_id = greatest(chat_state.last_read_id, excluded.last_read_id),
            delivered_id = greatest(chat_state.delivered_id, excluded.delivered_id),
            last_read_at = now(), unread_mark = false;
      -- The older unread counters (project cards, the classic menu) follow along.
      insert into public.project_reads (profile_id, project_id, messages_seen_at, team_seen_at)
      values (v_me, p_id, case when v_channel = 'team' then '-infinity'::timestamptz else now() end,
                          case when v_channel = 'team' then now() else '-infinity'::timestamptz end)
      on conflict (profile_id, project_id) do update
        set messages_seen_at = case when v_channel = 'team' then project_reads.messages_seen_at else now() end,
            team_seen_at = case when v_channel = 'team' then now() else project_reads.team_seen_at end;
      update public.notifications set read_at = now()
       where user_id = v_me and read_at is null and data->>'conv' = 'p:' || p_id || ':' || v_channel;
    end loop;
  elsif p_kind = 'dm' and public.in_dm(p_id) then
    select max(m.id) into v_max from public.dm_messages m where m.thread_id = p_id;
    if v_max is not null then v_max := least(coalesce(p_upto, v_max), v_max); end if;
    insert into public.chat_state (user_id, thread_id, last_read_id, last_read_at, delivered_id)
    values (v_me, p_id, coalesce(v_max, 0), now(), coalesce(v_max, 0))
    on conflict on constraint chat_state_key do update
      set last_read_id = greatest(chat_state.last_read_id, excluded.last_read_id),
          delivered_id = greatest(chat_state.delivered_id, excluded.delivered_id),
          last_read_at = now(), unread_mark = false;
    update public.notifications set read_at = now()
     where user_id = v_me and read_at is null and data->>'conv' = 'dm:' || p_id;
  end if;
end
$$;

-- The classic project page calls this; it now moves the same read markers.
create or replace function public.mark_project_read(p_project bigint, p_channel text default 'client')
returns void
language sql security definer set search_path = public
as $$ select public.chat_mark_read('p', p_project, coalesce(p_channel, 'client')) $$;
revoke execute on function public.mark_project_read(bigint, text) from public, anon;
grant execute on function public.mark_project_read(bigint, text) to authenticated;

-- Unread per project for the person asking (same shape as before; deleted messages no longer count).
create or replace function public.project_unread()
returns table (project_id bigint, unread bigint, last_at timestamptz, team_unread bigint)
language sql stable security definer set search_path = public
as $$
  select m.project_id,
         count(*) filter (where m.author_id <> auth.uid() and m.deleted_at is null and m.id > coalesce(s.last_read_id, 0)),
         max(m.created_at),
         count(*) filter (where m.channel = 'team' and m.author_id <> auth.uid() and m.deleted_at is null and m.id > coalesce(s.last_read_id, 0))
    from public.project_messages m
    left join public.chat_state s on s.user_id = auth.uid() and s.project_id = m.project_id and s.channel = m.channel
   where public.can_see_project(m.project_id) and (m.channel = 'client' or public.can_work_project(m.project_id))
   group by m.project_id
$$;
revoke execute on function public.project_unread() from public, anon;
grant execute on function public.project_unread() to authenticated;

-- Chat settings. p_patch keys: pinned (bool), muted_until (timestamptz text, 'infinity', or null to unmute),
-- notify ('all' | 'mentions' | 'none'), archived (bool), unread (bool).
-- A project with p_channel null means the whole row in the chat list: both of its chats.
create or replace function public.chat_set_state(p_kind text, p_id bigint, p_channel text, p_patch jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_channels text[];
  v_channel text;
  v_newest text;
begin
  if v_me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_patch ? 'notify' and p_patch->>'notify' not in ('all', 'mentions', 'none') then
    raise exception 'Choose all, mentions or nothing' using errcode = '22023';
  end if;
  if coalesce((p_patch->>'pinned')::boolean, false) and (
    select count(distinct coalesce('p' || s.project_id, 'dm' || s.thread_id)) from public.chat_state s
     where s.user_id = v_me and s.pinned_at is not null
       and not (p_kind = 'p' and s.project_id is not distinct from p_id) and not (p_kind = 'dm' and s.thread_id is not distinct from p_id)) >= 3 then
    raise exception 'You can pin up to 3 chats. Unpin one first.' using errcode = '22023';
  end if;

  if p_kind = 'p' then
    select array_agg(c) into v_channels from unnest(case when p_channel is null then array['client', 'team'] else array[p_channel] end) c
     where public.chat_can_read(p_id, c);
    if v_channels is null then raise exception 'Chat not found' using errcode = 'P0002'; end if;
    -- "Mark as unread" on a project row marks the chat with the newest message.
    select m.channel into v_newest from public.project_messages m
     where m.project_id = p_id and m.channel = any (v_channels) order by m.id desc limit 1;
    foreach v_channel in array v_channels loop
      insert into public.chat_state (user_id, project_id, channel) values (v_me, p_id, v_channel)
      on conflict on constraint chat_state_key do nothing;
      update public.chat_state s set
        pinned_at = case when p_patch ? 'pinned' then case when (p_patch->>'pinned')::boolean then coalesce(s.pinned_at, now()) end else s.pinned_at end,
        muted_until = case when p_patch ? 'muted_until' then (p_patch->>'muted_until')::timestamptz else s.muted_until end,
        notify = coalesce(p_patch->>'notify', s.notify),
        archived_at = case when p_patch ? 'archived' then case when (p_patch->>'archived')::boolean then coalesce(s.archived_at, now()) end else s.archived_at end,
        unread_mark = case when p_patch ? 'unread' then (p_patch->>'unread')::boolean and (p_channel is not null or v_channel = coalesce(v_newest, 'client')) else s.unread_mark end
       where s.user_id = v_me and s.project_id = p_id and s.channel = v_channel;
    end loop;
  elsif p_kind = 'dm' then
    if not public.in_dm(p_id) then raise exception 'Chat not found' using errcode = 'P0002'; end if;
    insert into public.chat_state (user_id, thread_id) values (v_me, p_id)
    on conflict on constraint chat_state_key do nothing;
    update public.chat_state s set
      pinned_at = case when p_patch ? 'pinned' then case when (p_patch->>'pinned')::boolean then coalesce(s.pinned_at, now()) end else s.pinned_at end,
      muted_until = case when p_patch ? 'muted_until' then (p_patch->>'muted_until')::timestamptz else s.muted_until end,
      notify = coalesce(p_patch->>'notify', s.notify),
      archived_at = case when p_patch ? 'archived' then case when (p_patch->>'archived')::boolean then coalesce(s.archived_at, now()) end else s.archived_at end,
      unread_mark = case when p_patch ? 'unread' then (p_patch->>'unread')::boolean else s.unread_mark end
     where s.user_id = v_me and s.thread_id = p_id;
  else
    raise exception 'Unknown chat' using errcode = '22023';
  end if;
end
$$;

-- Find a message the person asking can read. Returns its chat and author.
create or replace function public.chat_message(p_kind text, p_message bigint,
  out project_id bigint, out channel text, out thread_id bigint, out author_id uuid, out created_at timestamptz,
  out deleted_at timestamptz, out attachments jsonb)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
begin
  if p_kind = 'p' then
    select m.project_id, m.channel, null::bigint, m.author_id, m.created_at, m.deleted_at, m.attachments
      into project_id, channel, thread_id, author_id, created_at, deleted_at, attachments
      from public.project_messages m where m.id = p_message and public.chat_can_read(m.project_id, m.channel);
  elsif p_kind = 'dm' then
    select null::bigint, null::text, m.thread_id, m.author_id, m.created_at, m.deleted_at, m.attachments
      into project_id, channel, thread_id, author_id, created_at, deleted_at, attachments
      from public.dm_messages m where m.id = p_message and public.in_dm(m.thread_id);
  end if;
  if author_id is null then raise exception 'Message not found' using errcode = 'P0002'; end if;
end
$$;
revoke execute on function public.chat_message(text, bigint) from public, anon, authenticated;

-- Add or take back a reaction. Returns true when it was added.
create or replace function public.chat_react(p_kind text, p_message bigint, p_emoji text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  m record;
  v_emoji text := btrim(coalesce(p_emoji, ''));
begin
  if length(v_emoji) not between 1 and 16 or v_emoji ~ '[A-Za-z0-9<>&"]' then
    raise exception 'Pick an emoji' using errcode = '22023';
  end if;
  select * into m from public.chat_message(p_kind, p_message);
  if m.deleted_at is not null then raise exception 'This message was deleted' using errcode = '22023'; end if;
  delete from public.chat_reactions r
   where r.user_id = auth.uid() and r.emoji = v_emoji
     and (case when p_kind = 'p' then r.message_id = p_message else r.dm_message_id = p_message end);
  if found then
    perform public.chat_touch(p_kind, p_message);
    return false;
  end if;
  if (select count(*) from public.chat_reactions r where r.user_id = auth.uid()
        and (case when p_kind = 'p' then r.message_id = p_message else r.dm_message_id = p_message end)) >= 3 then
    raise exception 'Up to 3 reactions on one message' using errcode = '22023';
  end if;
  insert into public.chat_reactions (message_id, dm_message_id, user_id, emoji)
  values (case when p_kind = 'p' then p_message end, case when p_kind = 'dm' then p_message end, auth.uid(), v_emoji)
  on conflict on constraint chat_reactions_one do nothing;
  perform public.chat_touch(p_kind, p_message);
  return true;
end
$$;

-- Tell live viewers a message changed (its reactions or pins), without changing what it says.
create or replace function public.chat_touch(p_kind text, p_message bigint)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if p_kind = 'p' then update public.project_messages set touched_at = now() where id = p_message;
  else update public.dm_messages set touched_at = now() where id = p_message; end if;
end
$$;
revoke execute on function public.chat_touch(text, bigint) from public, anon, authenticated;

-- Pin (for 1, 7 or 30 days) or unpin. A fourth pin replaces the oldest.
create or replace function public.chat_pin(p_kind text, p_message bigint, p_on boolean, p_days int default 7)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  m record;
begin
  select * into m from public.chat_message(p_kind, p_message);
  if p_kind = 'p' and not public.can_work_project(m.project_id) then
    raise exception 'Only the team can pin messages here' using errcode = '42501';
  end if;
  if not coalesce(p_on, false) then
    delete from public.chat_pins where (p_kind = 'p' and message_id = p_message) or (p_kind = 'dm' and dm_message_id = p_message);
  else
    if m.deleted_at is not null then raise exception 'This message was deleted' using errcode = '22023'; end if;
    if p_days not in (1, 7, 30) then raise exception 'Pin for 24 hours, 7 days or 30 days' using errcode = '22023'; end if;
    -- Expired pins go, and the chat keeps at most 3 (the 2 newest others plus this one).
    with others as (
      select cp.id, cp.pinned_at, cp.expires_at from public.chat_pins cp
       where (p_kind = 'p' and cp.message_id <> p_message and exists (
                select 1 from public.project_messages pm where pm.id = cp.message_id and pm.project_id = m.project_id and pm.channel = m.channel))
          or (p_kind = 'dm' and cp.dm_message_id <> p_message and exists (
                select 1 from public.dm_messages dm where dm.id = cp.dm_message_id and dm.thread_id = m.thread_id))
    )
    delete from public.chat_pins
     where id in (select o.id from others o where o.expires_at <= now())
        or id in (select o.id from others o where o.expires_at is null or o.expires_at > now() order by o.pinned_at desc offset 2);
    insert into public.chat_pins (message_id, dm_message_id, pinned_by, pinned_at, expires_at)
    values (case when p_kind = 'p' then p_message end, case when p_kind = 'dm' then p_message end,
            auth.uid(), now(), now() + make_interval(days => p_days))
    on conflict on constraint chat_pins_one do update
      set pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at, expires_at = excluded.expires_at;
  end if;
  perform public.chat_touch(p_kind, p_message);
end
$$;

-- Edit your own message for 15 minutes.
create or replace function public.chat_edit(p_kind text, p_message bigint, p_body text, p_mentions uuid[] default '{}')
returns void
language plpgsql security definer set search_path = public
as $$
declare
  m record;
  v_body text := coalesce(p_body, '');
begin
  select * into m from public.chat_message(p_kind, p_message);
  if m.author_id <> auth.uid() then raise exception 'You can only edit your own messages' using errcode = '42501'; end if;
  if m.deleted_at is not null then raise exception 'This message was deleted' using errcode = '22023'; end if;
  if now() - m.created_at > interval '15 minutes' then raise exception 'Messages can be edited for 15 minutes' using errcode = '22023'; end if;
  if length(v_body) > 100000 then raise exception 'That message is too long' using errcode = '22023'; end if;
  if length(btrim(v_body)) = 0 and m.attachments = '[]'::jsonb then raise exception 'Write something' using errcode = '22023'; end if;
  if p_kind = 'p' then
    update public.project_messages set body = v_body, edited_at = now(),
      mentions = coalesce(array(select distinct u from unnest(p_mentions) u
                                  where u <> auth.uid() and public.user_reads_channel(u, m.project_id, m.channel) limit 50), '{}')
     where id = p_message;
  else
    update public.dm_messages set body = v_body, edited_at = now(),
      mentions = coalesce(array(select distinct u from unnest(p_mentions) u
                                  where u <> auth.uid() and exists (select 1 from public.dm_members d where d.thread_id = m.thread_id and d.user_id = u) limit 50), '{}')
     where id = p_message;
  end if;
end
$$;

-- Delete for everyone: the author for 48 hours, an admin any time. Leaves "This message was deleted".
-- Returns the files it had, so the app can remove them from storage.
create or replace function public.chat_delete(p_kind text, p_message bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  m record;
begin
  select * into m from public.chat_message(p_kind, p_message);
  if m.deleted_at is not null then return '[]'::jsonb; end if;
  if not (public.is_admin() or (m.author_id = auth.uid() and now() - m.created_at <= interval '48 hours')) then
    raise exception '%', case when m.author_id = auth.uid() then 'Messages can be deleted for everyone for 48 hours'
                              else 'You can only delete your own messages' end using errcode = '42501';
  end if;
  delete from public.chat_reactions where (p_kind = 'p' and message_id = p_message) or (p_kind = 'dm' and dm_message_id = p_message);
  delete from public.chat_pins where (p_kind = 'p' and message_id = p_message) or (p_kind = 'dm' and dm_message_id = p_message);
  if p_kind = 'p' then
    update public.project_messages set body = '', attachments = '[]'::jsonb, mentions = '{}', quote_of = null,
      deleted_at = now(), deleted_by = auth.uid() where id = p_message;
  else
    update public.dm_messages set body = '', attachments = '[]'::jsonb, mentions = '{}',
      deleted_at = now(), deleted_by = auth.uid() where id = p_message;
  end if;
  return m.attachments;
end
$$;

-- Open (or find) a DM with one or more teammates. Clients and setters can't be added.
create or replace function public.start_dm(p_users uuid[], p_title text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_users uuid[];
  v_key text;
  v_id bigint;
begin
  if not public.is_staff() then raise exception 'Direct messages are for the team' using errcode = '42501'; end if;
  select array_agg(distinct u order by u) into v_users
    from unnest(coalesce(p_users, '{}')) u
   where u <> v_me and exists (select 1 from public.profiles pr where pr.id = u and pr.is_active and pr.role in ('admin', 'sales', 'production'));
  if v_users is null then raise exception 'Pick someone from the team' using errcode = '22023'; end if;
  if cardinality(v_users) > 30 then raise exception 'Up to 30 people in a group' using errcode = '22023'; end if;
  if cardinality(v_users) = 1 then
    v_key := least(v_me::text, v_users[1]::text) || ':' || greatest(v_me::text, v_users[1]::text);
    select id into v_id from public.dm_threads where pair_key = v_key;
    if v_id is not null then return v_id; end if;
  end if;
  insert into public.dm_threads (pair_key, title, created_by)
  values (v_key, case when v_key is null then nullif(left(btrim(coalesce(p_title, '')), 80), '') end, v_me)
  on conflict (pair_key) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.dm_threads where pair_key = v_key;   -- the other person opened it at the same moment
    return v_id;
  end if;
  insert into public.dm_members (thread_id, user_id) select v_id, u from unnest(v_users || v_me) u
  on conflict do nothing;
  return v_id;
end
$$;

-- Everyone's read and received markers in a chat the person asking can read ("Seen by", ticks).
create or replace function public.chat_receipts(p_kind text, p_id bigint, p_channel text default 'client')
returns table (user_id uuid, read_id bigint, read_at timestamptz, delivered_id bigint)
language sql stable security definer set search_path = public
as $$
  select s.user_id, s.last_read_id, s.last_read_at, s.delivered_id
    from public.chat_state s
   where (p_kind = 'p' and s.project_id = p_id and s.channel = p_channel and public.chat_can_read(p_id, p_channel)
          and public.user_reads_channel(s.user_id, p_id, p_channel))
      or (p_kind = 'dm' and s.thread_id = p_id and public.in_dm(p_id)
          and exists (select 1 from public.dm_members d where d.thread_id = p_id and d.user_id = s.user_id))
$$;

-- The chat list: one row per chat the person can read (a project's client chat, its team chat, each DM),
-- with the newest message, unread and mention counts, their settings, and how far others have read.
-- Calling it also records that everything listed has reached this person's device (✓✓ delivered).
create or replace function public.chat_summary()
returns table (
  kind text, id bigint, channel text, title text, color text, client_name text, client_timezone text, members uuid[],
  last_id bigint, last_author uuid, last_preview text, last_at timestamptz, last_deleted boolean,
  unread int, mentions int, pinned_at timestamptz, muted_until timestamptz, notify text, archived_at timestamptz,
  unread_mark boolean, others_read_id bigint, others_delivered_id bigint)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then return; end if;

  insert into public.chat_state (user_id, project_id, channel, delivered_id)
  select v_me, p.id, c.channel, x.max_id
    from public.projects p
   cross join (values ('client'), ('team')) c (channel)
   cross join lateral (select max(m.id) max_id from public.project_messages m where m.project_id = p.id and m.channel = c.channel) x
   where x.max_id is not null and public.chat_can_read(p.id, c.channel)
  on conflict on constraint chat_state_key do update set delivered_id = excluded.delivered_id
   where chat_state.delivered_id < excluded.delivered_id;
  insert into public.chat_state (user_id, thread_id, delivered_id)
  select v_me, t.id, x.max_id from public.dm_threads t
    join public.dm_members dm on dm.thread_id = t.id and dm.user_id = v_me
   cross join lateral (select max(m.id) max_id from public.dm_messages m where m.thread_id = t.id) x
   where public.is_staff() and x.max_id is not null
  on conflict on constraint chat_state_key do update set delivered_id = excluded.delivered_id
   where chat_state.delivered_id < excluded.delivered_id;

  return query
  select 'p'::text, p.id, r.channel, p.name, p.color, p.client_name, p.client_timezone, null::uuid[],
         lm.id, lm.author_id, case when lm.id is not null and lm.deleted_at is null then public.chat_preview(lm.body, lm.attachments) end, lm.created_at, lm.deleted_at is not null,
         coalesce(u.unread, 0)::int, coalesce(u.mentions, 0)::int,
         s.pinned_at, s.muted_until, coalesce(s.notify, 'all'), s.archived_at, coalesce(s.unread_mark, false),
         o.read_id, o.delivered_id
    from public.projects p
   cross join lateral (select c.channel, p.id as project_id from (values ('client'), ('team')) c (channel)
                        where public.chat_can_read(p.id, c.channel)) r
    left join public.chat_state s on s.user_id = v_me and s.project_id = r.project_id and s.channel = r.channel
    left join lateral (select m.id, m.author_id, m.body, m.attachments, m.created_at, m.deleted_at from public.project_messages m
                        where m.project_id = r.project_id and m.channel = r.channel order by m.id desc limit 1) lm on true
    left join lateral (select count(*) filter (where m.author_id <> v_me) unread,
                              count(*) filter (where m.author_id <> v_me and v_me = any (m.mentions)) mentions
                         from public.project_messages m
                        where m.project_id = r.project_id and m.channel = r.channel and m.deleted_at is null
                          and m.id > coalesce(s.last_read_id, 0)) u on true
    left join lateral (select max(x.last_read_id) read_id, max(x.delivered_id) delivered_id from public.chat_state x
                        where x.project_id = r.project_id and x.channel = r.channel and x.user_id <> v_me) o on true
   where p.archived_at is null or lm.id is not null
  union all
  select 'dm'::text, t.id, null::text, t.title, null::text, null::text, null::text,
         (select array_agg(d.user_id order by d.added_at) from public.dm_members d where d.thread_id = t.id),
         lm.id, lm.author_id, case when lm.id is not null and lm.deleted_at is null then public.chat_preview(lm.body, lm.attachments) end, coalesce(lm.created_at, t.created_at), lm.deleted_at is not null,
         coalesce(u.unread, 0)::int, coalesce(u.mentions, 0)::int,
         s.pinned_at, s.muted_until, coalesce(s.notify, 'all'), s.archived_at, coalesce(s.unread_mark, false),
         o.read_id, o.delivered_id
    from public.dm_threads t
    join public.dm_members me on me.thread_id = t.id and me.user_id = v_me
    left join public.chat_state s on s.user_id = v_me and s.thread_id = t.id
    left join lateral (select m.id, m.author_id, m.body, m.attachments, m.created_at, m.deleted_at from public.dm_messages m
                        where m.thread_id = t.id order by m.id desc limit 1) lm on true
    left join lateral (select count(*) filter (where m.author_id <> v_me) unread,
                              count(*) filter (where m.author_id <> v_me and v_me = any (m.mentions)) mentions
                         from public.dm_messages m
                        where m.thread_id = t.id and m.deleted_at is null and m.id > coalesce(s.last_read_id, 0)) u on true
    left join lateral (select max(x.last_read_id) read_id, max(x.delivered_id) delivered_id from public.chat_state x
                        where x.thread_id = t.id and x.user_id <> v_me) o on true
   where public.is_staff();
end
$$;

revoke execute on function public.chat_mark_read(text, bigint, text, bigint) from public, anon;
revoke execute on function public.chat_set_state(text, bigint, text, jsonb) from public, anon;
revoke execute on function public.chat_react(text, bigint, text) from public, anon;
revoke execute on function public.chat_pin(text, bigint, boolean, int) from public, anon;
revoke execute on function public.chat_edit(text, bigint, text, uuid[]) from public, anon;
revoke execute on function public.chat_delete(text, bigint) from public, anon;
revoke execute on function public.start_dm(uuid[], text) from public, anon;
revoke execute on function public.chat_receipts(text, bigint, text) from public, anon;
revoke execute on function public.chat_summary() from public, anon;
grant execute on function public.chat_mark_read(text, bigint, text, bigint) to authenticated;
grant execute on function public.chat_set_state(text, bigint, text, jsonb) to authenticated;
grant execute on function public.chat_react(text, bigint, text) to authenticated;
grant execute on function public.chat_pin(text, bigint, boolean, int) to authenticated;
grant execute on function public.chat_edit(text, bigint, text, uuid[]) to authenticated;
grant execute on function public.chat_delete(text, bigint) to authenticated;
grant execute on function public.start_dm(uuid[], text) to authenticated;
grant execute on function public.chat_receipts(text, bigint, text) to authenticated;
grant execute on function public.chat_summary() to authenticated;
revoke execute on function public.chat_can_read(bigint, text) from public, anon;
revoke execute on function public.in_dm(bigint) from public, anon;
grant execute on function public.chat_can_read(bigint, text) to authenticated;
grant execute on function public.in_dm(bigint) to authenticated;
revoke execute on function public.chat_attachments_ok(jsonb, text) from public, anon, authenticated;
revoke execute on function public.chat_preview(text, jsonb) from public, anon, authenticated;

/* ------------------------------------------------------------------------------------ alerts */
-- One alert per chat per person while it waits: more messages within 3 minutes update it instead of
-- pushing again. Mentions always get their own alert (at most one per chat every 30 seconds).
create or replace function public.chat_notify(
  p_user uuid, p_conv text, p_kind text, p_title text, p_body text, p_link text, p_tone text, p_mention boolean
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
begin
  select n.id into v_id from public.notifications n
   where n.user_id = p_user and n.read_at is null and n.data->>'conv' = p_conv
     and (not p_mention or n.kind = 'chat_mention')
     and n.created_at > now() - case when p_mention then interval '30 seconds' else interval '3 minutes' end
   order by n.id desc limit 1;
  if v_id is not null then
    update public.notifications
       set title = p_title, body = p_body, data = data || jsonb_build_object('count', coalesce((data->>'count')::int, 1) + 1)
     where id = v_id;
  else
    perform public.notify(p_user, p_kind, p_title, p_body, p_link, p_tone, jsonb_build_object('conv', p_conv, 'count', 1));
  end if;
end
$$;
revoke execute on function public.chat_notify(uuid, text, text, text, text, text, text, boolean) from public, anon, authenticated;

-- A new project message. Who hears about it:
--   client chat: everyone on the project (both sides), plus every admin when the client wrote;
--   team chat:   the team on the project, never a client;
--   anyone else who can read the chat and was @mentioned or replied to.
-- Each person's setting decides: nothing; mentions & replies only (also while muted); or everything.
create or replace function public.on_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_author public.profiles;
  v_project text := coalesce(public.project_name(new.project_id), 'Project');
  v_first text;
  v_conv text := 'p:' || new.project_id || ':' || new.channel;
  -- The project's Messages tab: it opens the same thread in the new app and in the classic CRM.
  v_link text := '/projects/' || new.project_id || '/messages' || case when new.channel = 'team' then '?chat=team' else '' end;
  v_preview text := public.chat_preview(new.body, new.attachments);
  v_reply_author uuid := (select author_id from public.project_messages where id = new.reply_to);
  v_mention boolean;
  r record;
begin
  select * into v_author from public.profiles where id = new.author_id;
  v_first := split_part(coalesce(v_author.full_name, 'NUUKE'), ' ', 1);

  -- Sending a message means you have read the chat.
  insert into public.chat_state (user_id, project_id, channel, last_read_id, last_read_at, delivered_id)
  values (new.author_id, new.project_id, new.channel, new.id, now(), new.id)
  on conflict on constraint chat_state_key do update
    set last_read_id = greatest(chat_state.last_read_id, excluded.last_read_id),
        delivered_id = greatest(chat_state.delivered_id, excluded.delivered_id),
        last_read_at = now(), unread_mark = false;
  if new.channel = 'team' then
    insert into public.project_reads (profile_id, project_id, team_seen_at) values (new.author_id, new.project_id, new.created_at)
    on conflict (profile_id, project_id) do update set team_seen_at = excluded.team_seen_at;
  else
    insert into public.project_reads (profile_id, project_id, messages_seen_at) values (new.author_id, new.project_id, new.created_at)
    on conflict (profile_id, project_id) do update set messages_seen_at = excluded.messages_seen_at;
  end if;

  -- A new message brings an archived chat back, unless it is muted.
  update public.chat_state set archived_at = null
   where project_id = new.project_id and channel = new.channel and archived_at is not null
     and user_id <> new.author_id and (muted_until is null or muted_until <= now());

  for r in
    select pr.id, pr.role, coalesce(s.notify, 'all') as notify, s.muted_until
      from public.profiles pr
      left join public.chat_state s on s.user_id = pr.id and s.project_id = new.project_id and s.channel = new.channel
     where pr.is_active and pr.id <> new.author_id
       and (pr.id = any (new.mentions)
            or pr.id = v_reply_author
            or exists (select 1 from public.project_members pm where pm.project_id = new.project_id and pm.profile_id = pr.id)
            or (new.channel = 'client' and v_author.role = 'client' and pr.role = 'admin'))
       and public.user_reads_channel(pr.id, new.project_id, new.channel)
  loop
    v_mention := r.id = any (new.mentions) or r.id is not distinct from v_reply_author;
    continue when r.notify = 'none';
    continue when not v_mention and (r.notify = 'mentions' or coalesce(r.muted_until > now(), false));
    perform public.chat_notify(r.id, v_conv,
      case when v_mention then 'chat_mention' when new.channel = 'team' then 'team_chat'
           when v_author.role = 'client' then 'client_message' else 'team_message' end,
      case when r.role = 'client' then v_first || ' from NUUKE'
           when v_mention then v_first || ' mentioned you · ' || v_project || case when new.channel = 'team' then ' (team)' else '' end
           else v_project || case when new.channel = 'team' then ' · Team' else '' end end,
      case when r.role = 'client' then v_preview else v_first || ': ' || v_preview end,
      v_link,
      case when v_mention or (v_author.role = 'client' and r.role <> 'client') then 'warning' else 'info' end,
      v_mention);
  end loop;
  return new;
end
$$;
drop trigger if exists project_messages_notify on public.project_messages;
create trigger project_messages_notify after insert on public.project_messages
  for each row execute function public.on_message();

-- A new DM. One-to-one: the other person hears about every message (unless muted or off).
-- Group: like a project chat, with mentions and replies breaking through mute.
create or replace function public.on_dm_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_thread public.dm_threads;
  v_name text := coalesce((select full_name from public.profiles where id = new.author_id), 'Someone');
  v_conv text := 'dm:' || new.thread_id;
  v_link text := '/chats/dm/' || new.thread_id;
  v_preview text := public.chat_preview(new.body, new.attachments);
  v_reply_author uuid := (select author_id from public.dm_messages where id = new.reply_to);
  v_mention boolean;
  r record;
begin
  select * into v_thread from public.dm_threads where id = new.thread_id;
  update public.dm_threads set last_message_at = new.created_at where id = new.thread_id;

  insert into public.chat_state (user_id, thread_id, last_read_id, last_read_at, delivered_id)
  values (new.author_id, new.thread_id, new.id, now(), new.id)
  on conflict on constraint chat_state_key do update
    set last_read_id = greatest(chat_state.last_read_id, excluded.last_read_id),
        delivered_id = greatest(chat_state.delivered_id, excluded.delivered_id),
        last_read_at = now(), unread_mark = false;
  update public.chat_state set archived_at = null
   where thread_id = new.thread_id and archived_at is not null
     and user_id <> new.author_id and (muted_until is null or muted_until <= now());

  for r in
    select d.user_id, coalesce(s.notify, 'all') as notify, s.muted_until
      from public.dm_members d
      join public.profiles pr on pr.id = d.user_id and pr.is_active and pr.role in ('admin', 'sales', 'production')
      left join public.chat_state s on s.user_id = d.user_id and s.thread_id = new.thread_id
     where d.thread_id = new.thread_id and d.user_id <> new.author_id
  loop
    v_mention := v_thread.pair_key is null and (r.user_id = any (new.mentions) or r.user_id is not distinct from v_reply_author);
    continue when r.notify = 'none';
    continue when not v_mention and ((v_thread.pair_key is null and r.notify = 'mentions') or coalesce(r.muted_until > now(), false));
    perform public.chat_notify(r.user_id, v_conv, case when v_mention then 'chat_mention' else 'dm' end,
      case when v_thread.pair_key is not null then v_name
           when v_mention then split_part(v_name, ' ', 1) || ' mentioned you · ' || coalesce(v_thread.title, 'Group')
           else coalesce(v_thread.title, 'Group chat') end,
      case when v_thread.pair_key is not null then v_preview else split_part(v_name, ' ', 1) || ': ' || v_preview end,
      v_link, 'warning', v_mention);
  end loop;
  return new;
end
$$;
drop trigger if exists dm_messages_notify on public.dm_messages;
create trigger dm_messages_notify after insert on public.dm_messages
  for each row execute function public.on_dm_message();

/* ------------------------------------------------------------------------------- file storage */
-- A private bucket, 25 MB a file. Folders: p/<project>/<client|team>/… and dm/<thread>/…
-- Reading or uploading a file needs the same access as reading that chat.
insert into storage.buckets (id, name, public, file_size_limit)
values ('chat', 'chat', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create or replace function public.chat_object_ok(p_name text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare v text[] := string_to_array(coalesce(p_name, ''), '/');
begin
  if cardinality(v) < 4 or p_name like '%..%' then return false; end if;
  if v[1] = 'p' and v[2] ~ '^\d{1,18}$' and v[3] in ('client', 'team') and cardinality(v) >= 5 then
    return public.chat_can_read(v[2]::bigint, v[3]);
  end if;
  if v[1] = 'dm' and v[2] ~ '^\d{1,18}$' then
    return public.in_dm(v[2]::bigint);
  end if;
  return false;
end
$$;
revoke execute on function public.chat_object_ok(text) from public, anon;
grant execute on function public.chat_object_ok(text) to authenticated;

drop policy if exists chat_object_read on storage.objects;
drop policy if exists chat_object_upload on storage.objects;
drop policy if exists chat_object_delete on storage.objects;
create policy chat_object_read on storage.objects for select to authenticated
  using (bucket_id = 'chat' and public.chat_object_ok(name));
create policy chat_object_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and public.chat_object_ok(name));
create policy chat_object_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat' and public.chat_object_ok(name) and (owner_id = auth.uid()::text or public.is_admin()));

/* ---------------------------------------------------------------------------------- live */
-- New and changed messages arrive live (Realtime checks the same read policies per viewer).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.dm_messages;
    exception when duplicate_object then null;
    end;
  end if;
end
$$;

-- Typing and who's here go over private broadcast/presence topics, with the same rules:
--   chat:p:<project>:<client|team>   people who can read that chat
--   chat:dm:<thread>                 the DM's members
--   chat:online                      staff only (green dots)
create or replace function public.chat_topic_ok(p_topic text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare v text[] := string_to_array(coalesce(p_topic, ''), ':');
begin
  if v[1] is distinct from 'chat' then return false; end if;
  if v[2] = 'online' and cardinality(v) = 2 then return public.is_staff(); end if;
  if v[2] = 'p' and cardinality(v) = 4 and v[3] ~ '^\d{1,18}$' then return public.chat_can_read(v[3]::bigint, v[4]); end if;
  if v[2] = 'dm' and cardinality(v) = 3 and v[3] ~ '^\d{1,18}$' then return public.in_dm(v[3]::bigint); end if;
  return false;
end
$$;
revoke execute on function public.chat_topic_ok(text) from public, anon;
grant execute on function public.chat_topic_ok(text) to authenticated;

drop policy if exists chat_topics_receive on realtime.messages;
create policy chat_topics_receive on realtime.messages for select to authenticated
  using (extension in ('broadcast', 'presence') and public.chat_topic_ok((select realtime.topic())));
drop policy if exists chat_topics_send on realtime.messages;
create policy chat_topics_send on realtime.messages for insert to authenticated
  with check (extension in ('broadcast', 'presence') and public.chat_topic_ok((select realtime.topic())));
