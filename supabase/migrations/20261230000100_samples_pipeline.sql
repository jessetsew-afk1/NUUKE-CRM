-- Free samples, from the yes to the meeting, run from the app.
--
--  1. A prospect says yes to any inbox. The card gets a department, an offer and a clock:
--     6 hours for priority 1 (answered our questions), 24 hours for priority 2.
--  2. Every project manager sees every sample. One holds "I've got it" (take_sample), makes it,
--     uploads it and holds to send (finish_sample). There are 10 minutes to undo; then the card
--     moves to `built` with its share link, and the outreach engine replies from the same inbox.
--  3. Reminders climb a ladder (sample_sweep, every 5 minutes): unseen after 2 h, halfway,
--     2 h left, late. Admins hear about anything nobody took and anything late. The ladder stays
--     off, and the old Ashar/Isaiah pings carry on, until samples_go_live() is run at launch.
--  4. A prospect who picks a time lands in `meeting_requested`. An admin gives it to a closer
--     (assign_meeting): a meeting is made for the closer and the engine is told to confirm it.
-- Additive: new columns, new functions, wider read access for project managers.

/* ------------------------------------------------------------------------ who works them */
-- Admins, sales leads, project managers and the production team.
create or replace function public.works_samples() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active
                   and (p.role in ('admin', 'production') or p.is_sales_lead or p.is_project_manager))
$$;
revoke all on function public.works_samples() from public, anon;
grant execute on function public.works_samples() to authenticated;

-- The people who make samples and get their reminders: production, project managers, and Ashar.
create or replace function public.sample_makers() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.profiles where is_active and (role = 'production' or is_project_manager)
  union select public.clip_maker() where public.clip_maker() is not null
$$;
revoke all on function public.sample_makers() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['email_queue', 'email_leads', 'email_messages', 'email_actions'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || '_team_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.works_samples()))', t || '_team_read', t);
  end loop;
  drop policy if exists email_leads_team_write on public.email_leads;
  create policy email_leads_team_write on public.email_leads for update to authenticated
    using ((select public.works_samples())) with check ((select public.works_samples()));
  if to_regclass('public.email_actions') is not null then
    drop policy if exists email_actions_team_insert on public.email_actions;
    create policy email_actions_team_insert on public.email_actions for insert to authenticated
      with check ((select public.works_samples()));
  end if;
end $$;

drop policy if exists clips_team on public.clips;
create policy clips_team on public.clips for all to authenticated
  using ((select public.works_samples())) with check ((select public.works_samples()));
drop policy if exists lead_chat_team on public.lead_chat;
create policy lead_chat_team on public.lead_chat for all to authenticated
  using ((select public.works_samples())) with check ((select public.works_samples()));
drop policy if exists clips_team_read on storage.objects;
create policy clips_team_read on storage.objects for select to authenticated
  using (bucket_id = 'clips' and (select public.works_samples()));
drop policy if exists clips_team_write on storage.objects;
create policy clips_team_write on storage.objects for insert to authenticated
  with check (bucket_id = 'clips' and (select public.works_samples()));
drop policy if exists clips_team_delete on storage.objects;
create policy clips_team_delete on storage.objects for delete to authenticated
  using (bucket_id = 'clips' and (select public.works_samples()));

/* -------------------------------------------------------------------------- switches */
-- Small on/off switches for things that go live in steps.
--   sample_page:   the prospect's page at nuuke.space/s/<token> is deployed, so finished samples get that link.
--   sample_alerts: the new Samples screens are live, so the reminder ladder runs (see samples_go_live).
-- Until then the old pings (Ashar and Isaiah) carry on as before.
create table if not exists public.app_flags (key text primary key, on_ boolean not null default false, updated_at timestamptz not null default now());
alter table public.app_flags enable row level security;
drop policy if exists app_flags_read on public.app_flags;
create policy app_flags_read on public.app_flags for select to authenticated using (true);
insert into public.app_flags (key, on_) values ('sample_page', false), ('sample_alerts', false) on conflict (key) do nothing;
create or replace function public.app_flag(p_key text) returns boolean
language sql stable security definer set search_path = public as $$ select coalesce((select on_ from public.app_flags where key = p_key), false) $$;

/* ---------------------------------------------------------------------- the card's fields */
alter table public.email_leads
  add column if not exists department      text not null default '',
  add column if not exists offer           text not null default '',
  add column if not exists source_link     text not null default '',
  add column if not exists niche           text not null default '',
  add column if not exists pain            text not null default '',
  add column if not exists answers         text not null default '',
  add column if not exists maker_note      text not null default '',
  add column if not exists yes_at          timestamptz,
  add column if not exists due_at          timestamptz,
  add column if not exists taken_by        uuid references public.profiles (id) on delete set null,
  add column if not exists taken_at        timestamptz,
  add column if not exists send_after      timestamptz,
  add column if not exists sent_at         timestamptz,
  add column if not exists share_token     text,
  add column if not exists views           int not null default 0,
  add column if not exists first_viewed_at timestamptz,
  add column if not exists last_viewed_at  timestamptz,
  add column if not exists meeting_time    timestamptz,
  add column if not exists meeting_tz      text not null default '',
  add column if not exists meeting_quote   text not null default '',
  add column if not exists closer_id       uuid references public.profiles (id) on delete set null,
  add column if not exists meeting_id      bigint references public.meetings (id) on delete set null;
create unique index if not exists email_leads_share_token on public.email_leads (share_token) where share_token is not null;
create index if not exists email_leads_due on public.email_leads (due_at) where stage in ('yes_1', 'ready_to_build', 'building');

alter table public.email_leads drop constraint if exists email_leads_stage_check;
alter table public.email_leads add constraint email_leads_stage_check check (stage in
  ('sent', 'replied_no', 'question', 'yes_1', 'ready_to_build', 'building', 'built', 'delivered',
   'meeting_requested', 'booked', 'won', 'lost', 'nurture'));

alter table public.email_actions drop constraint if exists email_actions_action_check;
alter table public.email_actions add constraint email_actions_action_check
  check (action in ('approve', 'edit', 'reject', 'confirm_meeting'));

alter table public.meetings add column if not exists email_lead_id bigint references public.email_leads (id) on delete set null;

-- Which department a pod's samples belong to.
create or replace function public.dept_of_pod(p_pod text) returns text
language sql immutable as $$
  select case
    when p_pod in ('ebooks', 'books', 'story-house') then 'books'
    when p_pod in ('apps-product', 'ai-automation', '3d-motion') then 'build'
    when p_pod in ('expert-clips', 'social-growth') then 'marketing'
    else 'marketing' end
$$;

-- The clock: when the yes came, when it's due, and the link the prospect will open.
create or replace function public.email_leads_sample_clock() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(new.department, '') = '' then new.department := public.dept_of_pod(new.pod); end if;
  if new.stage in ('yes_1', 'ready_to_build', 'building') then
    new.yes_at := coalesce(new.yes_at, new.stage_at, now());
    if new.stage = 'ready_to_build' or btrim(coalesce(new.answers, '')) <> '' then
      new.due_at := least(coalesce(new.due_at, 'infinity'::timestamptz), greatest(new.yes_at, coalesce(new.stage_at, now())) + interval '6 hours',
                          new.yes_at + interval '24 hours');
    else
      new.due_at := coalesce(new.due_at, new.yes_at + interval '24 hours');
    end if;
    if new.share_token is null then new.share_token := substr(replace(gen_random_uuid()::text, '-', ''), 1, 14); end if;
  end if;
  return new;
end $$;
drop trigger if exists email_leads_sample_clock on public.email_leads;
create trigger email_leads_sample_clock before insert or update of stage, answers, department on public.email_leads
  for each row execute function public.email_leads_sample_clock();

-- Cards that are already waiting get their clock and link now.
update public.email_leads set department = public.dept_of_pod(pod) where department = '';
update public.email_leads set stage = stage where stage in ('yes_1', 'ready_to_build', 'building');

/* ------------------------------------------------------------------------------ alerts */
create table if not exists public.sample_alerts (
  lead_id bigint not null references public.email_leads (id) on delete cascade,
  step    text not null,
  at      timestamptz not null default now(),
  primary key (lead_id, step)
);
alter table public.sample_alerts enable row level security;
revoke all on public.sample_alerts from anon, authenticated;

-- True the first time a step fires for a card; false after that.
create or replace function public.sample_alert_once(p_lead bigint, p_step text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into public.sample_alerts (lead_id, step) values (p_lead, p_step);
  return true;
exception when unique_violation then
  return false;
end $$;
revoke all on function public.sample_alert_once(bigint, text) from public, anon, authenticated;

create or replace function public.sample_what(l public.email_leads) returns text
language sql stable as $$
  select case
    when l.offer = 'free_cover' then 'free cover'
    when l.offer = 'free_read' then 'free editorial read'
    when l.offer = 'free_prototype' then 'app prototype'
    when l.offer = 'free_clips' then 'free clips'
    when l.department = 'books' then 'free cover'
    when l.department = 'build' then 'free prototype'
    else 'free clips' end
$$;

-- Tells every sample maker (or just the one who took it), once per card and kind.
create or replace function public.sample_ping(l public.email_leads, p_kind text, p_title text, p_body text, p_tone text, p_everyone boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_everyone or l.taken_by is null then
    perform public.notify(u, p_kind, p_title, p_body, '/outreach/clips?card=' || l.id, p_tone, jsonb_build_object('lead_id', l.id))
       from public.sample_makers() u;
  else
    perform public.notify(l.taken_by, p_kind, p_title, p_body, '/outreach/clips?card=' || l.id, p_tone, jsonb_build_object('lead_id', l.id));
  end if;
end $$;
revoke all on function public.sample_ping(public.email_leads, text, text, text, text, boolean) from public, anon, authenticated;

-- A new yes reaches every maker straight away (replaces the old Ashar + Isaiah ping).
create or replace function public.email_leads_clip_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_yes text[] := array['yes_1', 'ready_to_build', 'building'];
  v_label text := public.lead_label(new);
  v_words text := case new.stage
    when 'yes_1' then 'Said yes to the free sample' when 'ready_to_build' then 'Answered the questions'
    when 'building' then 'Being made' when 'built' then 'Ready: the engine sends it from ' || coalesce(nullif(new.inbox, ''), 'the same inbox')
    when 'delivered' then 'Sent' when 'meeting_requested' then 'Picked a meeting time'
    when 'booked' then 'Meeting booked' when 'won' then 'Won: now a client' when 'lost' then 'Lost' when 'nurture' then 'Went quiet'
    else null end;
  v_hours int;
begin
  if tg_op = 'UPDATE' and new.stage is not distinct from old.stage then return new; end if;
  if v_words is not null then
    insert into public.lead_chat (email_lead_id, author_id, kind, body) values (new.id, auth.uid(), 'event', v_words);
  end if;
  if new.stage = any (v_yes) and (tg_op = 'INSERT' or not old.stage = any (v_yes || array['built', 'delivered', 'meeting_requested', 'booked', 'won'])) then
    if public.app_flag('sample_alerts') then
      v_hours := greatest(1, round(extract(epoch from (coalesce(new.due_at, now() + interval '24 hours') - now())) / 3600));
      perform public.sample_ping(new, 'samples.new', 'New sample · due in ' || v_hours || ' h',
        v_label || ' said yes to a ' || public.sample_what(new) || '. Hold to take it.', 'danger', true);
    else
      -- Before the new screens are live: the old pings, unchanged.
      perform public.clip_ping(public.clip_maker(), new.id, 'clips.new_yes', 'New yes: ' || v_label,
        'Make their free clips' || coalesce(' · due ' || to_char(new.deadline, 'Mon DD'), '') || '.', 'danger', interval '1 day');
      perform public.clip_ping(public.clip_reviewer(), new.id, 'clips.new_yes', 'New yes: ' || v_label,
        'Ashar has been told to make their clips.', 'danger', interval '1 day');
    end if;
  end if;
  -- Until the engine sends samples by itself, Isaiah still sends the finished ones by hand.
  if new.stage = 'built' and (tg_op = 'INSERT' or old.stage is distinct from 'built') then
    perform public.clip_ping(public.clip_reviewer(), new.id, 'clips.ready', 'Ready to send: ' || v_label,
      'Send it from ' || coalesce(nullif(new.inbox, ''), 'the same inbox') || ' with ' || coalesce(nullif(new.deliverable_url, ''), 'the link') || ', then mark Sent.', 'success');
  end if;
  if new.stage = 'meeting_requested' and (tg_op = 'INSERT' or old.stage is distinct from 'meeting_requested') then
    perform public.notify_admins('samples.meeting', 'Meeting to book: ' || v_label,
      coalesce('Picked ' || to_char(new.meeting_time at time zone coalesce(nullif(new.meeting_tz, ''), 'America/New_York'), 'Dy FMHH12:MI AM'), 'Wants a time') || '. Drag it onto a closer.',
      '/admin/meetings', 'success', jsonb_build_object('lead_id', new.id));
  end if;
  return new;
end $$;

-- The clips trigger must not jump to `built` while the 10-minute undo is open.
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
      v_who || ' uploaded ' || coalesce(nullif(new.file_name, ''), 'a file') || case when new.replaces is not null then ' (new version)' else '' end);
    if l.stage in ('yes_1', 'ready_to_build') then
      update public.email_leads set stage = 'building', stage_at = now(),
        taken_by = coalesce(taken_by, auth.uid()), taken_at = coalesce(taken_at, now()) where id = l.id;
    end if;
    if not public.app_flag('sample_alerts') then  -- the old flow: Isaiah reviews what Ashar uploads
      perform public.clip_ping(public.clip_reviewer(), l.id, 'clips.to_review', 'Clips to review: ' || public.lead_label(l),
        'Swipe through them on the Clips page.', 'info');
    end if;
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  insert into public.lead_chat (email_lead_id, kind, body) values (new.email_lead_id, 'event',
    v_who || case new.status when 'approved' then ' approved ' when 'rejected' then ' rejected ' when 'changes' then ' asked for changes on ' else ' put back ' end
    || coalesce(nullif(new.file_name, ''), 'a file') || coalesce(nullif(': ' || btrim(new.note), ': '), ''));
  if new.status in ('changes', 'rejected') and not public.app_flag('sample_alerts') then
    perform public.clip_ping(public.clip_maker(), l.id, 'clips.changes', 'Changes needed: ' || public.lead_label(l),
      'Isaiah left notes on the clips.', 'warning');
  end if;
  if l.send_after is not null then return new; end if;
  select count(*) into v_left from public.clips where email_lead_id = l.id and status in ('review', 'changes')
     and not exists (select 1 from public.clips n where n.replaces = clips.id);
  if v_left = 0 and l.stage in ('yes_1', 'ready_to_build', 'building')
     and exists (select 1 from public.clips where email_lead_id = l.id and status = 'approved') then
    update public.email_leads set stage = 'built', stage_at = now(), sent_at = coalesce(sent_at, now()),
      deliverable_url = case when deliverable_url = '' and public.app_flag('sample_page') then 'https://nuuke.space/s/' || share_token else deliverable_url end
     where id = l.id;
  end if;
  return new;
end $$;

/* ------------------------------------------------------------------ take it, send it */
create or replace function public.take_sample(p_lead bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l public.email_leads;
begin
  if not public.works_samples() then raise exception 'Only the team can take samples'; end if;
  select * into l from public.email_leads where id = p_lead for update;
  if not found then raise exception 'Sample not found'; end if;
  if l.taken_by is not null and l.taken_by <> auth.uid() then
    raise exception '% already has it', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = l.taken_by), 'Someone');
  end if;
  update public.email_leads set taken_by = auth.uid(), taken_at = coalesce(taken_at, now()),
    stage = case when stage in ('yes_1', 'ready_to_build') then 'building' else stage end,
    stage_at = case when stage in ('yes_1', 'ready_to_build') then now() else stage_at end,
    updated_at = now()
   where id = p_lead;
  insert into public.lead_chat (email_lead_id, kind, body)
  values (p_lead, 'event', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'Someone') || ' took it');
end $$;

-- The maker checked it and holds to send: 10 minutes to undo, then the sweep hands it to the engine.
create or replace function public.finish_sample(p_lead bigint, p_note text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare l public.email_leads; v_at timestamptz := now() + interval '10 minutes';
begin
  if not public.works_samples() then raise exception 'Only the team can send samples'; end if;
  select * into l from public.email_leads where id = p_lead for update;
  if not found then raise exception 'Sample not found'; end if;
  if not exists (select 1 from public.clips c where c.email_lead_id = p_lead and c.status <> 'rejected'
                   and not exists (select 1 from public.clips n where n.replaces = c.id)) then
    raise exception 'Upload the sample first';
  end if;
  update public.email_leads set maker_note = btrim(coalesce(p_note, '')), send_after = v_at,
    taken_by = coalesce(taken_by, auth.uid()), taken_at = coalesce(taken_at, now()), updated_at = now(),
    stage = case when stage in ('yes_1', 'ready_to_build') then 'building' else stage end
   where id = p_lead;
  update public.clips set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
   where email_lead_id = p_lead and status in ('review', 'changes')
     and not exists (select 1 from public.clips n where n.replaces = clips.id);
  insert into public.lead_chat (email_lead_id, kind, body)
  values (p_lead, 'event', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'Someone')
    || ' sent it · goes out from ' || coalesce(nullif(l.inbox, ''), 'the same inbox') || ' in 10 minutes');
  return v_at;
end $$;

create or replace function public.undo_sample_send(p_lead bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.works_samples() then raise exception 'Only the team can do that'; end if;
  update public.email_leads set send_after = null, updated_at = now()
   where id = p_lead and send_after is not null and send_after > now();
  if not found then raise exception 'Too late to undo: it has gone to the engine'; end if;
  insert into public.lead_chat (email_lead_id, kind, body) values (p_lead, 'event', 'Send undone');
end $$;

revoke all on function public.take_sample(bigint), public.finish_sample(bigint, text), public.undo_sample_send(bigint) from public, anon;
grant execute on function public.take_sample(bigint), public.finish_sample(bigint, text), public.undo_sample_send(bigint) to authenticated;

/* ------------------------------------------------------------------ the reminder ladder */
create or replace function public.sample_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.email_leads;
  v_start timestamptz;
  v_label text;
  v_left interval;
  v_step text;
begin
  -- The undo window closed: hand it to the engine with the link.
  update public.email_leads set stage = 'built', stage_at = now(), sent_at = now(), send_after = null,
    deliverable_url = case when deliverable_url = '' and public.app_flag('sample_page') then 'https://nuuke.space/s/' || share_token else deliverable_url end
   where send_after is not null and send_after <= now() and stage in ('yes_1', 'ready_to_build', 'building');

  if not public.app_flag('sample_alerts') then return; end if;

  -- One push per card per sweep: the most urgent step that has not fired yet. Lower steps are
  -- marked done with it, so a card that jumps straight to "2 hours left" does not also say "halfway".
  -- Yeses older than 2 days are backlog: they show as late in the app but ping nobody.
  for l in select * from public.email_leads
            where stage in ('yes_1', 'ready_to_build', 'building') and due_at is not null and send_after is null
              and coalesce(yes_at, stage_at) > now() - interval '48 hours'
  loop
    v_start := coalesce(l.yes_at, l.stage_at);
    v_label := public.lead_label(l);
    v_left  := l.due_at - now();
    v_step  := case
      when v_left <= interval '0' then 'late'
      when v_left < interval '2 hours' then 'two_left'
      when now() > v_start + (l.due_at - v_start) / 2 then 'half'
      when l.taken_by is null and now() > v_start + interval '2 hours' then 'unseen'
      else null end;
    if v_step is not null and public.sample_alert_once(l.id, v_step) then
      insert into public.sample_alerts (lead_id, step)
      select l.id, s from unnest(array['unseen', 'half', 'two_left', 'late']) with ordinality t (s, n)
       where n < array_position(array['unseen', 'half', 'two_left', 'late'], v_step)
      on conflict do nothing;
      if v_step = 'late' then
        perform public.sample_ping(l, 'samples.late', v_label || '’s sample is late', 'Send it now. Admins were told.', 'danger', false);
        perform public.notify_admins('samples.late', 'Late sample: ' || v_label,
          coalesce((select split_part(full_name, ' ', 1) || ' has it' from public.profiles where id = l.taken_by), 'Nobody has taken it') || '.',
          '/outreach/clips?card=' || l.id, 'danger', jsonb_build_object('lead_id', l.id));
        perform public.sample_alert_once(l.id, 'unseen_admin');
      elsif v_step = 'two_left' then
        perform public.sample_ping(l, 'samples.two_left', 'Under 2 hours left',
          v_label || '’s ' || public.sample_what(l) || ' is due at ' || to_char(l.due_at at time zone 'Asia/Karachi', 'FMHH12:MI AM') || ' (PKT).', 'danger', false);
      elsif v_step = 'half' then
        perform public.sample_ping(l, 'samples.half', 'Halfway on ' || v_label,
          greatest(1, round(extract(epoch from v_left) / 3600)) || ' h left on the ' || public.sample_what(l) || '.', 'warning', false);
      else
        perform public.sample_ping(l, 'samples.unseen', 'Nobody has taken ' || v_label || '’s sample',
          greatest(1, round(extract(epoch from v_left) / 3600)) || ' h left. Tap to take it.', 'danger', true);
      end if;
    end if;
    -- Admins hear once about anything nobody has taken after 2½ hours.
    if l.taken_by is null and now() > v_start + interval '2 hours 30 minutes' and v_left > interval '0'
       and public.sample_alert_once(l.id, 'unseen_admin') then
      perform public.notify_admins('samples.unseen', 'Still not taken: ' || v_label,
        'Nobody has taken this ' || public.sample_what(l) || ' after 2½ hours.', '/outreach/clips?card=' || l.id, 'danger', jsonb_build_object('lead_id', l.id));
    end if;
  end loop;
end $$;
revoke all on function public.sample_sweep() from public, anon, authenticated;

create or replace function public.run_sweeps()
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform public.attendance_sweep();
  perform public.sales_sweep();
  perform public.project_sweep();
  perform public.lead_recycle_sweep();
  perform public.game_sweep();
  perform public.payment_sweep();
  perform public.outreach_sweep();
  perform public.sample_sweep();
end
$$;
revoke execute on function public.run_sweeps() from public, anon, authenticated;

-- Turns the ladder on once the Samples screens are live. Old yeses (over 2 days) are marked done so
-- nobody gets a flood; admins get one line about them instead.
create or replace function public.samples_go_live() returns int
language plpgsql security definer set search_path = public as $$
declare v_old int;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'Only admins can do that'; end if;
  update public.app_flags set on_ = true, updated_at = now() where key = 'sample_alerts';
  select count(*) into v_old from public.email_leads
   where stage in ('yes_1', 'ready_to_build', 'building') and coalesce(yes_at, stage_at) <= now() - interval '48 hours';
  if v_old > 0 then
    perform public.notify_admins('samples.backlog', v_old || case when v_old = 1 then ' old yes was' else ' old yeses were' end || ' never made',
      'They are at the top of Samples, marked late. Take them or mark them lost.', '/outreach/clips', 'warning', '{}'::jsonb);
  end if;
  return v_old;
end $$;
revoke all on function public.samples_go_live() from public, anon;
grant execute on function public.samples_go_live() to authenticated;

/* -------------------------------------------------------------- the meeting, to a closer */
create or replace function public.assign_meeting(p_lead bigint, p_closer uuid, p_starts timestamptz, p_tz text, p_minutes int default 30)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  l public.email_leads;
  v_id bigint;
  v_closer text;
  v_tz text := coalesce(nullif(btrim(p_tz), ''), 'America/New_York');
begin
  if not public.is_admin() then raise exception 'Only admins hand out meetings'; end if;
  select * into l from public.email_leads where id = p_lead for update;
  if not found then raise exception 'Prospect not found'; end if;
  select full_name into v_closer from public.profiles where id = p_closer and is_active;
  if v_closer is null then raise exception 'Closer not found'; end if;

  insert into public.meetings (owner_id, title, starts_at, duration_minutes, timezone, notes, status, email_lead_id)
  values (p_closer, public.lead_label(l) || coalesce(nullif(' · ' || btrim(l.business), ' · '), ''), p_starts, greatest(5, least(480, p_minutes)), v_tz,
          nullif(concat_ws(E'\n', nullif('They said: ' || btrim(l.meeting_quote), 'They said: '), nullif('Sample: ' || btrim(l.maker_note), 'Sample: ')), ''),
          'scheduled', l.id)
  returning id into v_id;

  update public.email_leads set stage = 'booked', stage_at = now(), closer_id = p_closer, meeting_id = v_id,
    meeting_time = p_starts, meeting_tz = v_tz, updated_at = now()
   where id = p_lead;

  insert into public.email_actions (pod, outbox_id, action, body, requested_by)
  values (l.pod, 'meeting:' || l.id, 'confirm_meeting',
          jsonb_build_object('email_lead_id', l.id, 'to', l.email, 'inbox', l.inbox, 'closer', v_closer,
                             'starts_at', p_starts, 'timezone', v_tz, 'minutes', p_minutes)::text,
          coalesce((select email from public.profiles where id = auth.uid()), 'app'));

  perform public.notify(p_closer, 'meetings.assigned', 'New meeting: ' || public.lead_label(l),
    to_char(p_starts at time zone v_tz, 'Dy DD Mon, FMHH12:MI AM') || ' their time · ' ||
    to_char(p_starts at time zone 'Asia/Karachi', 'FMHH12:MI AM') || ' PKT', '/sales/meetings', 'success',
    jsonb_build_object('meeting_id', v_id, 'lead_id', l.id));
  return v_id;
end $$;
revoke all on function public.assign_meeting(bigint, uuid, timestamptz, text, int) from public, anon;
grant execute on function public.assign_meeting(bigint, uuid, timestamptz, text, int) to authenticated;

/* ------------------------------------------------------------------ the prospect's page */
-- What the prospect sees at nuuke.space/s/<token>: no sign-in, only this card's sample.
create or replace function public.sample_page(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.email_leads;
begin
  select * into l from public.email_leads where share_token = p_token and stage in ('built', 'delivered', 'meeting_requested', 'booked', 'won');
  if not found then return null; end if;
  update public.email_leads set views = views + 1, first_viewed_at = coalesce(first_viewed_at, now()), last_viewed_at = now() where id = l.id;
  if l.views = 0 then
    perform public.sample_ping(l, 'samples.viewed', public.lead_label(l) || ' opened the sample', 'First look, just now.', 'success', false);
  end if;
  return jsonb_build_object(
    'name', split_part(public.lead_label(l), ' ', 1), 'business', l.business, 'department', l.department, 'offer', l.offer,
    'note', l.maker_note, 'from', split_part(split_part(l.inbox, '@', 1), '.', 1),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'path', c.storage_path, 'name', c.file_name) order by c.created_at)
                         from public.clips c where c.email_lead_id = l.id and c.status = 'approved'
                           and not exists (select 1 from public.clips n where n.replaces = c.id)), '[]'::jsonb),
    'meeting_requested', l.stage in ('meeting_requested', 'booked', 'won'));
end $$;
revoke all on function public.sample_page(text) from public;
grant execute on function public.sample_page(text) to anon, authenticated;

-- The prospect taps a time on the page: same as replying with it.
create or replace function public.sample_pick_time(p_token text, p_starts timestamptz, p_tz text, p_words text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.email_leads set stage = 'meeting_requested', stage_at = now(), meeting_time = p_starts,
    meeting_tz = coalesce(nullif(btrim(p_tz), ''), 'America/New_York'),
    meeting_quote = left(coalesce(nullif(btrim(p_words), ''), 'Picked a time on the sample page'), 400), updated_at = now()
   where share_token = p_token and stage in ('built', 'delivered');
end $$;
revoke all on function public.sample_pick_time(text, timestamptz, text, text) from public;
grant execute on function public.sample_pick_time(text, timestamptz, text, text) to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.email_leads;
  end if;
exception when duplicate_object then null;
end $$;
