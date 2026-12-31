-- Notification fixes from the QA audit.
--  1. Clients read calendar times in their own zone (Eastern when we don't know it), with the zone named.
--  2. Client due-date reminders follow the client's calendar day and only go out 9 am to 8 pm their time.
--  3. Review reminders: one per project about two days after the ask and one about five days after, then none.
--  4. "New sample" keeps the 48-hour rule and says "already late" instead of "due in 1 h".
--  5. Sample pushes read naturally for every offer, and say "hold" where taking is a hold.
--  6. Nobody gets the same news twice: admins who are also the maker, rep, creator or closer hear once.
--  7. Task links open the task on projects without a Board tab (they go to the Calendar there).

/* ----------------------------------------------------------------------------- helpers */

-- A zone Postgres knows, or the default. Projects store whatever the picker sent, so a bad value must
-- never break a sweep for everyone.
create or replace function public.safe_tz(p_tz text, p_default text default 'America/New_York') returns text
language plpgsql stable set search_path = public as $$
begin
  if nullif(btrim(coalesce(p_tz, '')), '') is null then return p_default; end if;
  perform now() at time zone btrim(p_tz);
  return btrim(p_tz);
exception when others then
  return p_default;
end $$;

-- The client's zone for a project: what the team set on its chat, else Eastern.
create or replace function public.client_tz(p_project bigint) returns text
language sql stable security definer set search_path = public as $$
  select public.safe_tz((select client_timezone from public.projects where id = p_project))
$$;
revoke all on function public.client_tz(bigint) from public, anon, authenticated;

-- The short zone name the app shows (src/lib/timezones.ts ZONES), e.g. "ET".
create or replace function public.tz_short(p_tz text) returns text
language sql immutable as $$
  select case p_tz
    when 'America/New_York' then 'ET' when 'America/Chicago' then 'CT' when 'America/Denver' then 'MT'
    when 'America/Phoenix' then 'AZ' when 'America/Los_Angeles' then 'PT' when 'America/Anchorage' then 'AKT'
    when 'Pacific/Honolulu' then 'HT' when 'America/Halifax' then 'AT' when 'America/St_Johns' then 'NT'
    when 'Europe/London' then 'UK' when 'Europe/Dublin' then 'IE' when 'Europe/Berlin' then 'CET'
    when 'Asia/Dubai' then 'GST' when 'Asia/Karachi' then 'PKT' when 'Asia/Kolkata' then 'IST'
    when 'Australia/Sydney' then 'AET' when 'Australia/Perth' then 'AWT' when 'Pacific/Auckland' then 'NZT'
    else public.tz_label(p_tz) || ' time'
  end
$$;

-- Like notify_admins, minus the people who already heard about it another way.
create or replace function public.notify_admins_except(
  p_except uuid[], p_kind text, p_title text, p_body text default null,
  p_link text default null, p_tone text default 'info', p_data jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select id, p_kind, p_title, p_body, p_link, p_tone, coalesce(p_data, '{}'::jsonb)
    from public.profiles
   where role = 'admin' and is_active
     and not (id = any (array_remove(coalesce(p_except, '{}'::uuid[]), null)))
$$;
revoke execute on function public.notify_admins_except(uuid[], text, text, text, text, text, jsonb) from public, anon, authenticated;

-- Where a task opens: its Board, or the Calendar on projects that have no Board (Marketing only).
-- Every project has a Calendar, and it opens ?task= too.
create or replace function public.project_task_link(p_project bigint, p_task bigint) returns text
language sql stable security definer set search_path = public as $$
  select '/projects/' || p_project
         || case when exists (select 1 from public.projects p
                               where p.id = p_project and cardinality(p.kinds) > 0
                                 and not p.kinds && array['build', 'books']::text[])
                 then '/calendar' else '/board' end
         || '?task=' || p_task
$$;
revoke all on function public.project_task_link(bigint, bigint) from public, anon, authenticated;

/* ------------------------------------------------------------ 1. calendar times for clients */

create or replace function public.on_event_added()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  -- Clients read times in their own zone (Eastern when we don't know it), never Pakistan time.
  v_tz text := public.client_tz(new.project_id);
begin
  if coalesce(current_setting('nuuke.bulk', true), '') = 'on' then
    return new;
  end if;
  perform public.log_project(new.project_id, 'event',
    public.actor_name() || ' added ' || new.kind || ' “' || new.title || '” on '
      || to_char(new.starts_at at time zone case when new.client_visible then v_tz else public.app_tz() end, 'DD Mon'),
    '/projects/' || new.project_id || '/calendar', new.client_visible);
  if new.client_visible and new.kind in ('meeting', 'launch', 'milestone') then
    perform public.notify_project(new.project_id, 'clients', 'project_event', 'New on your calendar: ' || new.title,
      case when new.all_day then to_char(new.starts_at at time zone 'UTC', 'Dy DD Mon')
           else to_char(new.starts_at at time zone v_tz, 'Dy DD Mon, FMHH12:MI AM') || ' ' || public.tz_short(v_tz) end,
      '/projects/' || new.project_id || '/calendar', 'info');
  end if;
  return new;
end
$$;

/* --------------------------------------------------- 2 + 3. due-date and review reminders */

-- The client's own reminder day, apart from the team's (Pakistan) one.
alter table public.tasks add column if not exists client_reminded_on date;
-- Tasks already reminded keep that, so nothing old goes out again as "Overdue".
update public.tasks set client_reminded_on = reminded_on
 where reminded_on is not null and client_reminded_on is null;

-- How many review reminders a file has had since the review was asked for (at most 2).
alter table public.project_files add column if not exists review_reminders smallint not null default 0;
-- Files the old rule already reminded about: one more at day five, or none when they're past it.
update public.project_files
   set review_reminders = case when review_requested_at < now() - interval '120 hours' then 2 else 1 end
 where review_status = 'pending' and review_reminded_at is not null and review_reminders = 0;

-- A new ask for a review starts the count again (files_guard resets review_reminded_at the same way).
create or replace function public.files_review_reminders_reset() returns trigger
language plpgsql set search_path = public as $$
begin
  new.review_reminders := 0;
  return new;
end $$;
drop trigger if exists files_review_reminders_reset on public.project_files;
create trigger files_review_reminders_reset before update on public.project_files
  for each row when (new.review_status = 'pending' and old.review_status is distinct from 'pending')
  execute function public.files_review_reminders_reset();

create or replace function public.project_sweep()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_today date := public.local_today();
  r record;
  a record;
begin
  -- A phase (sprint) whose dates have come starts by itself. The one before it, if
  -- its dates are over, finishes and hands its unfinished tasks on.
  for r in
    select s.* from public.sprints s join public.projects p on p.id = s.project_id
     where p.archived_at is null and s.status = 'planned' and s.starts_on <= v_today and s.ends_on >= v_today
     order by s.project_id, s.starts_on
  loop
    if exists (select 1 from public.sprints x where x.project_id = r.project_id and x.status = 'active' and x.ends_on >= v_today) then
      continue;
    end if;
    for a in select * from public.sprints where project_id = r.project_id and status = 'active' loop
      update public.tasks set sprint_id = r.id where sprint_id = a.id and status <> 'done';
      update public.sprints set status = 'done', completed_at = now() where id = a.id;
      perform public.log_project(a.project_id, 'sprint_done', a.name || ' ended', '/projects/' || a.project_id || '/sprints', true);
    end loop;
    update public.sprints set status = 'active', completed_at = null where id = r.id;
    perform public.log_project(r.project_id, 'sprint', r.name || ' started', '/projects/' || r.project_id || '/calendar', true);
    perform public.notify_project(r.project_id, 'team_admins', 'project_phase', 'Now: ' || r.name,
      coalesce(r.goal, public.project_name(r.project_id)), '/projects/' || r.project_id || '/calendar', 'info');
    perform public.notify_project(r.project_id, 'clients', 'project_phase', 'Now: ' || r.name,
      coalesce(r.goal, public.project_name(r.project_id)), '/projects/' || r.project_id || '/calendar', 'info');
  end loop;

  -- Reminders: the day before, on the day, and the first day late. To the person on
  -- the task, or the project lead when nobody is, on the team's (Pakistan) calendar day.
  with due as (
    update public.tasks t set reminded_on = v_today
      from public.projects p
     where p.id = t.project_id and p.archived_at is null
       and t.status <> 'done' and t.due_on is not null
       and (t.reminded_on is null or t.reminded_on < v_today)
       and (t.due_on = v_today + 1 or t.due_on = v_today
            or (t.due_on < v_today and (t.reminded_on is null or t.reminded_on <= t.due_on)))
    returning t.id, t.project_id, t.title, t.due_on, t.assignee_id, t.owner_label, p.name as project
  ), who as (
    select d.*, d.assignee_id as user_id from due d where d.assignee_id is not null
    union
    select d.*, pm.profile_id from due d
      join public.project_members pm on pm.project_id = d.project_id and pm.is_lead
      join public.profiles pr on pr.id = pm.profile_id and pr.is_active and pr.role <> 'client'
     where d.assignee_id is null
  )
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select user_id, 'task_due',
         case when due_on < v_today then 'Overdue: ' when due_on = v_today then 'Due today: ' else 'Tomorrow: ' end || title,
         project || coalesce(' · ' || owner_label, ''),
         '/projects/' || project_id || '/calendar?task=' || id,
         case when due_on < v_today then 'danger' when due_on = v_today then 'warning' else 'info' end,
         jsonb_build_object('task_id', id)
    from who;

  -- The client's tasks: the same three reminders on the client's own calendar day (Eastern when
  -- we don't know their zone), sent between 9 am and 8 pm their time, each one once.
  with pz as (
    select p.id, p.name, public.safe_tz(p.client_timezone) as tz
      from public.projects p
     where p.archived_at is null
       and exists (select 1 from public.tasks t where t.project_id = p.id and t.status <> 'done' and t.due_on is not null
                     and t.side in ('client', 'both') and t.client_visible)
  ), pd as (
    select pz.id, pz.name, (now() at time zone pz.tz)::date as today
      from pz where extract(hour from now() at time zone pz.tz) between 9 and 19
  ), due as (
    update public.tasks t set client_reminded_on = pd.today
      from pd
     where t.project_id = pd.id
       and t.status <> 'done' and t.due_on is not null and t.side in ('client', 'both') and t.client_visible
       and (t.client_reminded_on is null or t.client_reminded_on < pd.today)
       and (t.due_on = pd.today + 1 or t.due_on = pd.today
            or (t.due_on < pd.today and (t.client_reminded_on is null or t.client_reminded_on <= t.due_on)))
    returning t.id, t.project_id, t.title, t.due_on, t.side, t.owner_label, pd.name as project, pd.today
  )
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select pm.profile_id, 'task_due',
         case when d.due_on < d.today then 'Overdue: ' when d.due_on = d.today then 'Due today: ' else 'Tomorrow: ' end || d.title,
         d.project || coalesce(' · ' || d.owner_label, '')
           || case when d.side = 'client' then ' · this one is yours' else ' · yours and ours' end,
         '/projects/' || d.project_id || '/calendar?task=' || d.id,
         case when d.due_on < d.today then 'danger' when d.due_on = d.today then 'warning' else 'info' end,
         jsonb_build_object('task_id', d.id)
    from due d
    join public.project_members pm on pm.project_id = d.project_id
    join public.profiles pr on pr.id = pm.profile_id and pr.is_active and pr.role = 'client';

  -- Reviews the client has not got to: one nudge per project about two days after the ask and one
  -- more about five days after, between 9 am and 8 pm their time, then no more. Anything else on
  -- the project within a day of its own nudge goes with it, so a batch of clips is one push.
  with pz as (
    select p.id, p.name, public.safe_tz(p.client_timezone) as tz
      from public.projects p
     where p.archived_at is null
       and exists (select 1 from public.project_files f
                    where f.project_id = p.id and f.review_status = 'pending' and f.review_reminders < 2
                      and (f.review_reminded_at is null or f.review_reminded_at < now() - interval '48 hours')
                      and f.review_requested_at < now() - case when f.review_reminders = 0 then interval '48 hours' else interval '120 hours' end)
  ), due as (
    select pz.id, pz.name from pz where extract(hour from now() at time zone pz.tz) between 9 and 19
  ), nudged as (
    update public.project_files f
       set review_reminded_at = now(), review_reminders = f.review_reminders + 1
      from due
     where f.project_id = due.id and f.review_status = 'pending' and f.review_reminders < 2
       and (f.review_reminded_at is null or f.review_reminded_at < now() - interval '48 hours')
       and f.review_requested_at < now() - case when f.review_reminders = 0 then interval '24 hours' else interval '96 hours' end
    returning f.project_id
  ), waiting as (
    select due.id as project_id, due.name as project, w.n, w.first_id, w.first_title
      from due
      cross join lateral (
        select count(*) as n, (array_agg(f.id order by f.review_requested_at, f.id))[1] as first_id,
               (array_agg(f.title order by f.review_requested_at, f.id))[1] as first_title
          from public.project_files f where f.project_id = due.id and f.review_status = 'pending') w
     where exists (select 1 from nudged x where x.project_id = due.id)
  )
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select pm.profile_id, 'review_reminder',
         'Still waiting on your review: ' || case when w.n = 1 then w.first_title else w.n || ' files' end,
         'The team on ' || w.project || ' needs your go-ahead to keep moving.',
         case when w.n = 1 then '/projects/' || w.project_id || '/files/' || w.first_id else '/projects/' || w.project_id end,
         'warning',
         jsonb_build_object('project_id', w.project_id, 'count', w.n) || case when w.n = 1 then jsonb_build_object('file_id', w.first_id) else '{}'::jsonb end
    from waiting w
    join public.project_members pm on pm.project_id = w.project_id
    join public.profiles pr on pr.id = pm.profile_id and pr.role = 'client' and pr.is_active;
end
$$;

/* ------------------------------------------------------------------- 4 + 5. sample pushes */

create or replace function public.email_leads_clip_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_yes text[] := array['yes_1', 'ready_to_build', 'building'];
  v_label text := public.lead_label(new);
  v_words text := case new.stage
    when 'yes_1' then 'Said yes to the free sample' when 'ready_to_build' then 'Answered the questions'
    when 'building' then 'Being made' when 'built' then 'Ready to send from ' || coalesce(nullif(new.inbox, ''), 'the same inbox')
    when 'delivered' then 'Sent' when 'meeting_requested' then 'Picked a meeting time'
    when 'booked' then 'Meeting booked' when 'won' then 'Won: now a client' when 'lost' then 'Lost' when 'nurture' then 'Went quiet'
    else null end;
  v_left interval;
begin
  if tg_op = 'UPDATE' and new.stage is not distinct from old.stage then return new; end if;
  if v_words is not null then
    insert into public.lead_chat (email_lead_id, author_id, kind, body) values (new.id, auth.uid(), 'event', v_words);
  end if;
  if new.stage = any (v_yes) and (tg_op = 'INSERT' or not old.stage = any (v_yes || array['built', 'delivered', 'meeting_requested', 'booked', 'won'])) then
    if public.app_flag('sample_alerts') then
      -- Yeses older than 2 days are backlog: they show as late on Samples but ping nobody.
      if coalesce(new.yes_at, new.stage_at, now()) > now() - interval '48 hours' then
        v_left := coalesce(new.due_at, now() + interval '24 hours') - now();
        perform public.sample_ping(new, 'samples.new',
          case when v_left <= interval '0' then 'New sample · already late'
               when v_left < interval '1 hour' then 'New sample · due in under 1 h'
               else 'New sample · due in ' || round(extract(epoch from v_left) / 3600) || ' h' end,
          v_label || ' said yes to the ' || public.sample_what(new) || '. Open it and hold to take it.', 'danger', true);
      end if;
    else
      -- Before the new screens are live: the old pings, unchanged.
      perform public.clip_ping(public.clip_maker(), new.id, 'clips.new_yes', 'New yes: ' || v_label,
        'Make their free clips' || coalesce(' · due ' || to_char(new.deadline, 'Mon DD'), '') || '.', 'danger', interval '1 day');
      perform public.clip_ping(public.clip_reviewer(), new.id, 'clips.new_yes', 'New yes: ' || v_label,
        'Ashar has been told to make their clips.', 'danger', interval '1 day');
    end if;
  end if;
  -- Until launch Isaiah sends the finished ones by hand. After launch the engine sends them, so no
  -- ping: two people sending would email the prospect twice.
  if new.stage = 'built' and (tg_op = 'INSERT' or old.stage is distinct from 'built') and not public.app_flag('sample_alerts') then
    perform public.clip_ping(public.clip_reviewer(), new.id, 'clips.ready', 'Ready to send: ' || v_label,
      'Send it from ' || coalesce(nullif(new.inbox, ''), 'the same inbox') || ' with ' || coalesce(nullif(new.deliverable_url, ''), 'the link') || ', then mark Sent.', 'success');
  end if;
  if new.stage = 'meeting_requested' and (tg_op = 'INSERT' or old.stage is distinct from 'meeting_requested') then
    perform public.notify_admins('samples.meeting', 'Meeting to book: ' || v_label,
      coalesce('Picked ' || to_char(new.meeting_time at time zone coalesce(nullif(new.meeting_tz, ''), 'America/New_York'), 'Dy FMHH12:MI AM'), 'Wants a time') || '. Drag it onto a closer.',
      '/samples/meetings', 'success', jsonb_build_object('lead_id', new.id));
  end if;
  return new;
end $$;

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
        perform public.sample_ping(l, 'samples.late', v_label || '’s sample is late',
          case when l.taken_by is null then 'Nobody has taken it yet. Open it and hold to take it, then send it now. Admins were told.'
               else 'Send it now. Admins were told.' end, 'danger', false);
        -- Admins who just got the push above (a maker who is also an admin) don't get a second one.
        perform public.notify_admins_except(
          case when l.taken_by is null then array(select public.sample_makers()) else array[l.taken_by] end,
          'samples.late', 'Late sample: ' || v_label,
          coalesce((select split_part(full_name, ' ', 1) || ' has it' from public.profiles where id = l.taken_by), 'Nobody has taken it') || '.',
          '/outreach/clips?card=' || l.id, 'danger', jsonb_build_object('lead_id', l.id));
        perform public.sample_alert_once(l.id, 'unseen_admin');
      elsif v_step = 'two_left' then
        perform public.sample_ping(l, 'samples.two_left', 'Under 2 hours left: ' || v_label,
          case when l.taken_by is null then 'Nobody has taken it yet, and it’s due at '
               else 'Send the ' || public.sample_what(l) || ' by ' end
            || to_char(l.due_at at time zone 'Asia/Karachi', 'FMHH12:MI AM') || ' PKT.', 'danger', false);
      elsif v_step = 'half' then
        perform public.sample_ping(l, 'samples.half', 'Halfway on ' || v_label,
          greatest(1, round(extract(epoch from v_left) / 3600)) || ' h left on the ' || public.sample_what(l) || '.', 'warning', false);
      else
        perform public.sample_ping(l, 'samples.unseen', 'Nobody has taken ' || v_label || '’s sample',
          greatest(1, round(extract(epoch from v_left) / 3600)) || ' h left. Open it and hold to take it.', 'danger', true);
      end if;
    end if;
    -- Admins hear once about anything nobody has taken after 2½ hours.
    if l.taken_by is null and now() > v_start + interval '2 hours 30 minutes' and v_left > interval '0'
       and public.sample_alert_once(l.id, 'unseen_admin') then
      perform public.notify_admins('samples.unseen', 'Still not taken: ' || v_label,
        'Nobody has taken the ' || public.sample_what(l) || ' yet, 2½ hours after the yes.', '/outreach/clips?card=' || l.id, 'danger', jsonb_build_object('lead_id', l.id));
    end if;
  end loop;
end $$;

/* ------------------------------------------------------------------- 6. no double pushes */

-- A won deal: the rep hears "Deal closed!", the other admins hear who closed it. When a paid payment
-- link made the deal, its creator is told "X paid" by payment_link_paid instead.
create or replace function public.deals_after_write()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_name text;
  v_admin boolean;
  v_told uuid := nullif(current_setting('nuuke.paid_link_creator', true), '')::uuid;
begin
  if new.stage = 'won' and (tg_op = 'INSERT' or old.stage is distinct from 'won') then
    select full_name, role = 'admin' into v_name, v_admin from public.profiles where id = new.owner_id;
    if new.owner_id is distinct from v_told then
      perform public.notify(new.owner_id, 'deal.won', 'Deal closed!',
        format('%s — $%s. Huge.', new.title, to_char(new.amount_usd, 'FM999,999,990')),
        case when v_admin then '/admin/sales' else '/sales/pipeline' end, 'celebrate',
        jsonb_build_object('deal_id', new.id, 'amount', new.amount_usd));
    end if;
    perform public.notify_admins_except(array[new.owner_id, v_told], 'deal.won', format('%s closed $%s', v_name, to_char(new.amount_usd, 'FM999,999,990')),
      new.title, '/admin/sales', 'celebrate', jsonb_build_object('deal_id', new.id, 'owner_id', new.owner_id));
  end if;
  -- Keep the lead's place in the funnel in step with its deal.
  if new.lead_id is not null and tg_op = 'UPDATE' and new.stage is distinct from old.stage then
    update public.leads
       set stage = case when new.stage in ('won', 'lost') then 'closed' else 'pipeline' end,
           status = case new.stage when 'won' then 'won' when 'lost' then 'not_interested' else status end
     where id = new.lead_id;
  end if;
  return new;
end
$$;

create or replace function public.payment_link_paid(
  p_id bigint, p_status text, p_mode text, p_order text, p_capture text,
  p_payer_name text, p_payer_email text, p_amount numeric, p_currency text,
  p_fee numeric, p_net numeric, p_paid_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v public.payment_links;
  v_was text;
begin
  select * into v from public.payment_links where id = p_id for update;
  if not found then
    raise exception 'No payment link %', p_id;
  end if;
  v_was := v.status;
  if p_status not in ('paid', 'pending') then
    raise exception 'Unknown status %', p_status;
  end if;
  if v.status in ('paid', 'refunded') or (v.status = 'pending' and p_status = 'pending') then
    return jsonb_build_object('changed', false, 'status', v.status);
  end if;
  if upper(p_currency) <> v.currency or p_amount <> v.total then
    perform public.notify_admins('payment.mismatch', format('Check payment %s', v.number),
      format('PayPal reported %s but the invoice is for %s.', public.money(upper(p_currency), p_amount), public.money(v.currency, v.total)),
      '/payments?link=' || v.id, 'danger', jsonb_build_object('link_id', v.id));
  end if;

  update public.payment_links set
    status = p_status, mode = p_mode, paypal_order_id = coalesce(p_order, paypal_order_id),
    paypal_capture_id = coalesce(p_capture, paypal_capture_id),
    payer_name = coalesce(p_payer_name, payer_name), payer_email = coalesce(p_payer_email, payer_email),
    paid_amount = p_amount, paypal_fee = coalesce(p_fee, paypal_fee), net_amount = coalesce(p_net, net_amount),
    paid_at = case when p_status = 'paid' then coalesce(p_paid_at, now()) else paid_at end,
    closed_at = null, closed_by = null
  where id = p_id
  returning * into v;

  if p_status = 'paid' then
    -- The creator hears "X paid" below, so the deal this makes doesn't also tell them "Deal closed!".
    perform set_config('nuuke.paid_link_creator', coalesce(v.created_by::text, ''), true);
    perform public.payment_link_sync_deal(p_id);
    perform set_config('nuuke.paid_link_creator', '', true);
    select * into v from public.payment_links where id = p_id;
    if v.created_by is not null then
      perform public.notify(v.created_by, 'payment.paid',
        format('%s paid %s%s', v.client_name, public.money(v.currency, v.total), case when v.mode = 'sandbox' then ' (test)' else '' end),
        format('%s · %s', v.number, v.purpose), '/payments?link=' || v.id, 'celebrate',
        jsonb_build_object('link_id', v.id));
    end if;
    -- With a deal, the deal's own "closed" alert tells the admins.
    if v.deal_id is null then
      perform public.notify_admins_except(array[v.created_by], 'payment.paid',
        format('Payment received: %s%s', public.money(v.currency, v.total), case when v.mode = 'sandbox' then ' (test)' else '' end),
        format('%s · %s · %s', v.number, v.client_name, v.purpose), '/payments?link=' || v.id, 'success',
        jsonb_build_object('link_id', v.id));
    end if;
  elsif v.created_by is not null then
    perform public.notify(v.created_by, 'payment.pending', format('%s is paying %s', v.client_name, v.number),
      'PayPal is still clearing it. It will turn paid on its own.', '/payments?link=' || v.id, 'info',
      jsonb_build_object('link_id', v.id));
  end if;
  return jsonb_build_object('changed', true, 'status', v.status, 'was', v_was);
end
$$;

create or replace function public.outreach_sweep()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_today date := public.outreach_today();
  v_now_et timestamp := now() at time zone 'America/New_York';
  v_closer uuid := (select outreach_closer_id from public.settings);
  v_nums jsonb;
  v_text text;
begin
  for r in
    select id from public.outreach_prospects
     where status = 'sent' and follow_step = 2 and next_follow_on < v_today
     for update skip locked
  loop
    update public.outreach_prospects set status = 'no_reply', next_follow_on = null where id = r.id;
    insert into public.outreach_events (prospect_id, kind) values (r.id, 'no_reply');
  end loop;

  if extract(hour from v_now_et) >= 10 then
    for r in
      select p.* from public.outreach_prospects p
       where p.status = 'booked' and p.reminded_at is null and p.setter_id is not null
         and (p.call_at at time zone 'America/New_York')::date = v_today + 1
         and not exists (select 1 from public.notifications n
                          where n.user_id = p.setter_id and n.kind = 'outreach.remind'
                            and (n.data ->> 'prospect_id')::bigint = p.id and n.created_at > now() - interval '20 hours')
    loop
      perform public.notify(r.setter_id, 'outreach.remind', format('Remind %s about tomorrow', r.name),
        format('Their call with Isaiah is %s ET. Send the "looking forward to tomorrow" note.',
               to_char(r.call_at at time zone 'America/New_York', 'Dy HH12:MI AM')),
        '/outreach?p=' || r.id, 'warning', jsonb_build_object('prospect_id', r.id));
    end loop;
  end if;

  -- Friday from 4 PM Eastern: the week's numbers, once per setter (an earlier
  -- report today means it already went out). A closer who is also an admin gets it once.
  if extract(isodow from v_now_et) = 5 and extract(hour from v_now_et) >= 16 then
    for r in
      select distinct p.setter_id, pr.full_name from public.outreach_prospects p
        join public.profiles pr on pr.id = p.setter_id
       where pr.is_active
         and not exists (select 1 from public.notifications n
                          where n.kind = 'outreach.week' and n.data ->> 'setter_id' = p.setter_id::text
                            and (n.created_at at time zone 'America/New_York')::date = v_today)
    loop
      v_nums := public.outreach_numbers_for(r.setter_id);
      v_text := format('Memos %s · Replies %s · Booked %s · Held %s · No IG %s',
                       v_nums #>> '{week,memos}', v_nums #>> '{week,replies}', v_nums #>> '{week,booked}',
                       v_nums #>> '{week,held}', v_nums #>> '{week,no_ig}');
      if v_closer is not null then
        perform public.notify(v_closer, 'outreach.week', format('%s''s week', r.full_name), v_text,
          '/outreach', 'info', jsonb_build_object('setter_id', r.setter_id));
      end if;
      perform public.notify_admins_except(array[v_closer], 'outreach.week', format('%s''s week', r.full_name), v_text,
        '/outreach', 'info', jsonb_build_object('setter_id', r.setter_id));
    end loop;
  end if;
end
$$;

/* ------------------------------------------------------- 7. task links that open the task */

create or replace function public.on_task_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_link text;
  v_status text := case new.status
    when 'backlog' then 'Backlog' when 'todo' then 'To do' when 'in_progress' then 'In progress'
    when 'review' then 'In review' else 'Done' end;
begin
  if coalesce(current_setting('nuuke.bulk', true), '') = 'on' then
    return new;
  end if;
  v_link := public.project_task_link(new.project_id, new.id);

  if tg_op = 'INSERT' then
    perform public.log_project(new.project_id, 'task', public.actor_name() || ' added “' || new.title || '”', v_link, new.client_visible);
  elsif new.status is distinct from old.status then
    perform public.log_project(new.project_id, case when new.status = 'done' then 'task_done' else 'task' end,
      public.actor_name() || case when new.status = 'done' then ' finished “' || new.title || '”'
                                  else ' moved “' || new.title || '” to ' || v_status end,
      v_link, new.client_visible);
    if new.status = 'review' and new.created_by is not null and new.created_by is distinct from auth.uid()
       and new.created_by is distinct from new.assignee_id then
      perform public.notify(new.created_by, 'task_review', 'Ready for review: ' || new.title,
        public.actor_name() || ' · ' || public.project_name(new.project_id), v_link, 'info');
    end if;
  end if;

  if new.assignee_id is not null and new.assignee_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    perform public.notify(new.assignee_id, 'task_assigned', 'New task: ' || new.title,
      public.actor_name() || ' gave you this on ' || public.project_name(new.project_id)
        || coalesce(' · due ' || to_char(new.due_on, 'DD Mon'), ''),
      v_link, case when new.priority = 'urgent' then 'warning' else 'info' end);
  elsif tg_op = 'INSERT' and new.assignee_id is null and new.due_on is not null then
    -- On the calendar with nobody on it yet: the project lead hears about it.
    insert into public.notifications (user_id, kind, title, body, link, tone)
    select pm.profile_id, 'task_assigned', 'On the calendar: ' || new.title,
           public.project_name(new.project_id) || ' · due ' || to_char(new.due_on, 'Dy DD Mon') || ' · nobody on it yet',
           v_link, 'info'
      from public.project_members pm
      join public.profiles pr on pr.id = pm.profile_id and pr.is_active and pr.role <> 'client'
     where pm.project_id = new.project_id and pm.is_lead and pm.profile_id is distinct from auth.uid();
  end if;
  return new;
end
$$;

create or replace function public.on_task_comment()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_task public.tasks;
  v_link text;
  v_client boolean := (select role = 'client' from public.profiles where id = new.author_id);
begin
  select * into v_task from public.tasks where id = new.task_id;
  v_link := public.project_task_link(v_task.project_id, v_task.id);
  if v_client then
    perform public.notify_project(v_task.project_id, 'team', 'client_comment',
      public.actor_name() || ' commented on “' || v_task.title || '”', left(new.body, 160), v_link, 'warning');
  else
    insert into public.notifications (user_id, kind, title, body, link, tone)
    select distinct u, 'task_comment', public.actor_name() || ' on “' || v_task.title || '”', left(new.body, 160), v_link, 'info'
      from unnest(array[v_task.assignee_id, v_task.created_by]) u
     where u is not null and u is distinct from auth.uid();
  end if;
  return new;
end
$$;
