-- Clip studio: the free clips for prospects who said yes to the cold email, from the yes to the call.
-- One card per prospect (public.email_leads): Ashar builds and uploads the clips, Isaiah reviews them
-- with a swipe, sends them himself, and both see every step in the card's chat. Nothing is emailed
-- automatically: the CRM tells Ashar and Isaiah what is theirs, in the app and on the desktop.
-- Who can see it: public.sees_team() (admins and sales leads).

/* ----------------------------------------------------------------------------- who is who */
-- Ashar makes the clips (all production goes to him); Isaiah reviews and sends them.
create or replace function public.clip_maker() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.profiles where is_active and full_name ilike 'ashar%' order by created_at limit 1
$$;
create or replace function public.clip_reviewer() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.profiles where is_active and full_name = 'Isaiah Remi' order by created_at limit 1
$$;
revoke all on function public.clip_maker(), public.clip_reviewer() from public, anon;
grant execute on function public.clip_maker(), public.clip_reviewer() to authenticated;

/* ---------------------------------------------------------------------------- the videos */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clips', 'clips', false, 52428800, array['video/*', 'image/*'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists clips_team_read on storage.objects;
create policy clips_team_read on storage.objects for select to authenticated
  using (bucket_id = 'clips' and (select public.sees_team()));
drop policy if exists clips_team_write on storage.objects;
create policy clips_team_write on storage.objects for insert to authenticated
  with check (bucket_id = 'clips' and (select public.sees_team()));
drop policy if exists clips_team_delete on storage.objects;
create policy clips_team_delete on storage.objects for delete to authenticated
  using (bucket_id = 'clips' and (select public.sees_team()));

create table if not exists public.clips (
  id            bigint generated always as identity primary key,
  email_lead_id bigint not null references public.email_leads(id) on delete cascade,
  storage_path  text not null unique,
  file_name     text not null default '',
  size_bytes    bigint,
  -- review: waiting for Isaiah · approved: send it · rejected: not usable · changes: back to Ashar
  status        text not null default 'review' check (status in ('review', 'approved', 'rejected', 'changes')),
  note          text not null default '',
  replaces      bigint references public.clips(id) on delete set null,
  uploaded_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  reviewed_by   uuid references public.profiles(id) on delete set null,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists clips_lead on public.clips (email_lead_id, created_at);
create index if not exists clips_status on public.clips (status) where status in ('review', 'changes');

/* ------------------------------------------------------- the card's chat (never the client's) */
create table if not exists public.lead_chat (
  id            bigint generated always as identity primary key,
  email_lead_id bigint not null references public.email_leads(id) on delete cascade,
  author_id     uuid references public.profiles(id) on delete set null default auth.uid(),
  -- message: someone typed it · ask: Ashar needs something from the prospect · event: the CRM logged it · nudge: Isaiah chased them
  kind          text not null default 'message' check (kind in ('message', 'ask', 'event', 'nudge')),
  body          text not null check (length(btrim(body)) > 0),
  resolved_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists lead_chat_lead on public.lead_chat (email_lead_id, created_at);
create index if not exists lead_chat_open_asks on public.lead_chat (email_lead_id) where kind = 'ask' and resolved_at is null;

alter table public.clips enable row level security;
alter table public.lead_chat enable row level security;
drop policy if exists clips_team on public.clips;
create policy clips_team on public.clips for all to authenticated
  using ((select public.sees_team())) with check ((select public.sees_team()));
drop policy if exists lead_chat_team on public.lead_chat;
create policy lead_chat_team on public.lead_chat for all to authenticated
  using ((select public.sees_team())) with check ((select public.sees_team()));
revoke all on public.clips, public.lead_chat from anon;

/* ------------------------------------------------------------------------------ alerts */
-- One alert per person per card per kind within a few minutes, so 10 uploads make 1 ping, not 10.
create or replace function public.clip_ping(p_user uuid, p_lead bigint, p_kind text, p_title text, p_body text, p_tone text, p_quiet interval default interval '10 minutes')
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user is not distinct from auth.uid() then return; end if;
  if exists (select 1 from public.notifications n where n.user_id = p_user and n.kind = p_kind
               and (n.data->>'lead_id')::bigint = p_lead and n.created_at > now() - p_quiet) then return; end if;
  perform public.notify(p_user, p_kind, p_title, p_body, '/outreach/clips?card=' || p_lead, p_tone, jsonb_build_object('lead_id', p_lead));
end $$;
revoke all on function public.clip_ping(uuid, bigint, text, text, text, text, interval) from public, anon, authenticated;

create or replace function public.lead_label(l public.email_leads) returns text
language sql stable as $$ select coalesce(nullif(btrim(l.name), ''), nullif(btrim(l.business), ''), l.email) $$;

-- A prospect's stage moves: log it on the card, and a new yes is a red alert for Ashar and Isaiah.
create or replace function public.email_leads_clip_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_yes text[] := array['yes_1', 'ready_to_build', 'building'];
  v_label text := public.lead_label(new);
  v_words text := case new.stage
    when 'yes_1' then 'Said yes to the free clips' when 'ready_to_build' then 'Answered the questions'
    when 'building' then 'Building the clips' when 'built' then 'Clips ready to send' when 'delivered' then 'Clips sent'
    when 'booked' then 'Call booked' when 'won' then 'Won: now a client' when 'lost' then 'Lost' when 'nurture' then 'Went quiet'
    else null end;
begin
  if tg_op = 'UPDATE' and new.stage is not distinct from old.stage then return new; end if;
  if v_words is not null then
    insert into public.lead_chat (email_lead_id, author_id, kind, body) values (new.id, auth.uid(), 'event', v_words);
  end if;
  if new.stage = any (v_yes) and (tg_op = 'INSERT' or not old.stage = any (v_yes || array['built', 'delivered', 'booked', 'won'])) then
    perform public.clip_ping(public.clip_maker(), new.id, 'clips.new_yes', 'New yes: ' || v_label,
      'Make their free clips' || coalesce(' · due ' || to_char(new.deadline, 'Mon DD'), '') || '.', 'danger', interval '1 day');
    perform public.clip_ping(public.clip_reviewer(), new.id, 'clips.new_yes', 'New yes: ' || v_label,
      'Ashar has been told to make their clips.', 'danger', interval '1 day');
  end if;
  return new;
end $$;
drop trigger if exists email_leads_clip_events on public.email_leads;
create trigger email_leads_clip_events after insert or update of stage on public.email_leads
  for each row execute function public.email_leads_clip_events();

-- Clips uploaded or reviewed: logged on the card; Isaiah hears about uploads, Ashar about changes.
create or replace function public.clips_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  l public.email_leads;
  v_who text := coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'Someone');
  v_left int;
begin
  select * into l from public.email_leads where id = new.email_lead_id;
  if tg_op = 'INSERT' then
    insert into public.lead_chat (email_lead_id, kind, body) values (new.email_lead_id, 'event',
      v_who || ' uploaded ' || coalesce(nullif(new.file_name, ''), 'a clip') || case when new.replaces is not null then ' (new version)' else '' end);
    -- Uploading means it is being built.
    if l.stage in ('yes_1', 'ready_to_build') then update public.email_leads set stage = 'building', stage_at = now() where id = l.id; end if;
    perform public.clip_ping(public.clip_reviewer(), l.id, 'clips.to_review', 'Clips to review: ' || public.lead_label(l),
      'Swipe through them on the Clips page.', 'info');
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  insert into public.lead_chat (email_lead_id, kind, body) values (new.email_lead_id, 'event',
    v_who || case new.status when 'approved' then ' approved ' when 'rejected' then ' rejected ' when 'changes' then ' asked for changes on ' else ' put back ' end
    || coalesce(nullif(new.file_name, ''), 'a clip') || coalesce(nullif(': ' || btrim(new.note), ': '), ''));
  if new.status in ('changes', 'rejected') then
    perform public.clip_ping(public.clip_maker(), l.id, 'clips.changes', 'Changes needed: ' || public.lead_label(l),
      'Isaiah left notes on the clips.', 'warning');
  end if;
  -- Everything reviewed, nothing waiting, at least one good: ready to send.
  select count(*) into v_left from public.clips where email_lead_id = l.id and status in ('review', 'changes')
     and not exists (select 1 from public.clips n where n.replaces = clips.id);
  if v_left = 0 and l.stage in ('yes_1', 'ready_to_build', 'building')
     and exists (select 1 from public.clips where email_lead_id = l.id and status = 'approved') then
    update public.email_leads set stage = 'built', stage_at = now() where id = l.id;
    perform public.clip_ping(public.clip_reviewer(), l.id, 'clips.ready', 'Ready to send: ' || public.lead_label(l),
      'Every clip is approved. Send them and mark Sent.', 'success');
  end if;
  return new;
end $$;
drop trigger if exists clips_events on public.clips;
create trigger clips_events after insert or update of status on public.clips
  for each row execute function public.clips_events();

-- A message on the card reaches the other one of Ashar and Isaiah.
create or replace function public.lead_chat_ping() returns trigger
language plpgsql security definer set search_path = public as $$
declare l public.email_leads; v_who text;
begin
  if new.kind not in ('message', 'ask') then return new; end if;
  select * into l from public.email_leads where id = new.email_lead_id;
  v_who := coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = new.author_id), 'Someone');
  perform public.clip_ping(u, l.id, case new.kind when 'ask' then 'clips.ask' else 'clips.message' end,
    case new.kind when 'ask' then v_who || ' needs something: ' else v_who || ' on ' end || public.lead_label(l),
    left(new.body, 140), case new.kind when 'ask' then 'warning' else 'info' end, interval '3 minutes')
  from unnest(array[public.clip_maker(), public.clip_reviewer()]) u;
  return new;
end $$;
drop trigger if exists lead_chat_ping on public.lead_chat;
create trigger lead_chat_ping after insert on public.lead_chat for each row execute function public.lead_chat_ping();

/* ------------------------------------------------------------------ the 9am summary (PKT) */
create or replace function public.clip_morning_digest() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Karachi')::date;
  v_new int; v_due int; v_late int; v_changes int; v_review int; v_send int; v_quiet int; v_asks int;
begin
  select count(*) into v_new from public.email_leads where stage in ('yes_1', 'ready_to_build')
     and not exists (select 1 from public.clips c where c.email_lead_id = email_leads.id);
  select count(*) filter (where deadline = v_today), count(*) filter (where deadline < v_today) into v_due, v_late
    from public.email_leads where stage in ('yes_1', 'ready_to_build', 'building');
  select count(distinct email_lead_id) filter (where status = 'changes'), count(distinct email_lead_id) filter (where status = 'review')
    into v_changes, v_review from public.clips c where not exists (select 1 from public.clips n where n.replaces = c.id);
  select count(*) into v_send from public.email_leads where stage = 'built';
  select count(*) into v_quiet from public.email_leads where stage = 'delivered' and stage_at < now() - interval '2 days';
  select count(distinct email_lead_id) into v_asks from public.lead_chat where kind = 'ask' and resolved_at is null;
  if v_new + v_due + v_late + v_changes > 0 then
    perform public.notify(public.clip_maker(), 'clips.digest', 'Your clips today',
      concat_ws(' · ', nullif(v_late || ' overdue', '0 overdue'), nullif(v_due || ' due today', '0 due today'),
                nullif(v_new || ' new', '0 new'), nullif(v_changes || ' with changes', '0 with changes')),
      '/outreach/clips', case when v_late > 0 then 'danger' else 'info' end, '{}'::jsonb);
  end if;
  if v_review + v_send + v_quiet + v_asks > 0 then
    perform public.notify(public.clip_reviewer(), 'clips.digest', 'Clips today',
      concat_ws(' · ', nullif(v_review || ' to review', '0 to review'), nullif(v_send || ' ready to send', '0 ready to send'),
                nullif(v_quiet || ' gone quiet', '0 gone quiet'), nullif(v_asks || ' Ashar needs', '0 Ashar needs')),
      '/outreach/clips', 'info', '{}'::jsonb);
  end if;
end $$;
revoke all on function public.clip_morning_digest() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'nuuke-clip-digest';
  perform cron.schedule('nuuke-clip-digest', '0 4 * * *', 'select public.clip_morning_digest()');
exception when others then null; -- no pg_cron locally
end $$;

/* --------------------------------------------------------------------- the menu's red number */
-- What's waiting on the person asking: Ashar's builds and changes, Isaiah's reviews, sends and asks.
create or replace function public.clip_badge() returns int
language sql stable security definer set search_path = public as $$
  select case
    when not public.sees_team() then 0
    when auth.uid() = public.clip_maker() then
      (select count(*) from public.email_leads l where l.stage in ('yes_1', 'ready_to_build', 'building')
         and (not exists (select 1 from public.clips c where c.email_lead_id = l.id)
              or l.deadline <= (now() at time zone 'Asia/Karachi')::date
              or exists (select 1 from public.clips c where c.email_lead_id = l.id and c.status = 'changes'
                           and not exists (select 1 from public.clips n where n.replaces = c.id))))::int
    else
      (select count(*) from public.email_leads l where l.stage = 'built'
         or exists (select 1 from public.clips c where c.email_lead_id = l.id and c.status = 'review')
         or exists (select 1 from public.lead_chat a where a.email_lead_id = l.id and a.kind = 'ask' and a.resolved_at is null))::int
  end
$$;
revoke all on function public.clip_badge() from public, anon;
grant execute on function public.clip_badge() to authenticated;
