-- Notification fixes, second round (QA audit N9 to N28).
--  1. Nobody hears about what they just did themselves; the screen they did it on already said so (N9).
--  2. Card notes reach whoever has the card and the admins after launch; the old clips digest stops (N11, N12).
--  3. "Opened the sample" ignores the team's own preview and fires once per lead (N13).
--  4. No bursts of sample pushes at go-live or when the inbox scanner posts a batch of yeses (N14).
--  5. Tone means colour, not urgency: clients and DMs get amber or blue, urgency is spelled out (N16).
--  6. Clients hear about new invoices and the due date; closers hear when someone moves their meeting (N19).
--  7. Times, copy, links and chat merging tidied (N20 to N24, N28); project notices go to the project's
--     own people (N26); an unlock says so once (N27); the checklist activity opens its first task.
-- The push function (supabase/functions/push) is deployed separately; it reads the new push_payload keys.

/* ----------------------------------------------------------------------------- helpers */

-- "Tue 06 Oct, 3:00 PM ET · 12:00 AM PKT (next day)": the time in the first zone with its day, then in
-- the second with a note when that zone is on another day. Hours never have a leading zero.
create or replace function public.when_in(p_at timestamptz, p_tz text, p_other text default null) returns text
language sql stable set search_path = public as $$
  with z as (
    select public.safe_tz(p_tz) as a,
           case when nullif(btrim(coalesce(p_other, '')), '') is not null then public.safe_tz(p_other) end as b
  )
  select to_char(p_at at time zone z.a, 'Dy DD Mon, FMHH12:MI AM') || ' ' || public.tz_short(z.a)
         || case when z.b is null or z.b = z.a then ''
                 else ' · ' || to_char(p_at at time zone z.b, 'FMHH12:MI AM') || ' ' || public.tz_short(z.b)
                      || case sign((p_at at time zone z.b)::date - (p_at at time zone z.a)::date)
                           when 1 then ' (next day)' when -1 then ' (day before)' else '' end
            end
    from z
$$;

-- "1 client", "3 clients", or nothing when there are none.
create or replace function public.n_of(p_n int, p_one text, p_many text) returns text
language sql immutable as $$
  select case when coalesce(p_n, 0) = 0 then null when p_n = 1 then '1 ' || p_one else p_n || ' ' || p_many end
$$;

-- "a, b and c" from the parts that aren't empty.
create or replace function public.and_list(p_parts text[]) returns text
language sql immutable as $$
  select case when cardinality(a) <= 1 then a[1]
              else array_to_string(a[1:cardinality(a) - 1], ', ') || ' and ' || a[cardinality(a)] end
    from (select array_remove(p_parts, null) as a) s
$$;

-- Pushes a notification row again after it changed (a chat row that merged a newer message). Same
-- call as the notifications_push trigger, which only runs on insert.
create or replace function public.notification_repush(p_id bigint, p_user uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_secret text;
begin
  if not exists (select 1 from public.push_subscriptions where user_id = p_user) then return; end if;
  v_secret := (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret');
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://wmhncjzxvomyqucoahhh.supabase.co/functions/v1/push',
    body := jsonb_build_object('id', p_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 8000);
exception when others then
  return;
end $$;
revoke all on function public.notification_repush(bigint, uuid) from public, anon, authenticated;

-- The people who see an invoice under Invoices in the app (as my_invoices decides): the project's
-- clients, or the client whose sign-in email it was made out to.
create or replace function public.invoice_clients(l public.payment_links) returns setof uuid
language sql stable security definer set search_path = public as $$
  select pr.id from public.profiles pr
   where pr.role = 'client' and pr.is_active
     and ((l.project_id is not null
           and exists (select 1 from public.project_members pm where pm.project_id = l.project_id and pm.profile_id = pr.id))
          or (coalesce(l.client_email, '') <> ''
              and exists (select 1 from auth.users u where u.id = pr.id and lower(u.email) = lower(l.client_email))))
$$;
revoke all on function public.invoice_clients(public.payment_links) from public, anon, authenticated;

/* ------------------------------------------------------------- 1. not your own news (N9) */

-- Skipped when the person getting it is the one who did it. Kept, because they are the only place the
-- person learns it: an unlock (agent.unlock), and the late-arrival and over-break notices
-- (attendance.late, attendance.break). With nobody to tell, nothing is sent.
create or replace function public.notify(
  p_user uuid, p_kind text, p_title text, p_body text default null,
  p_link text default null, p_tone text default 'info', p_data jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select p_user, p_kind, p_title, p_body, p_link, p_tone, coalesce(p_data, '{}'::jsonb)
   where p_user is not null
     and (p_user is distinct from auth.uid() or p_kind in ('agent.unlock', 'attendance.late', 'attendance.break'))
$$;

-- Admins hear about what other people did, not about what they just did themselves.
create or replace function public.notify_admins(
  p_kind text, p_title text, p_body text default null,
  p_link text default null, p_tone text default 'info', p_data jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select id, p_kind, p_title, p_body, p_link, p_tone, coalesce(p_data, '{}'::jsonb)
    from public.profiles where role = 'admin' and is_active and id is distinct from auth.uid()
$$;

create or replace function public.notify_admins_except(
  p_except uuid[], p_kind text, p_title text, p_body text default null,
  p_link text default null, p_tone text default 'info', p_data jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select id, p_kind, p_title, p_body, p_link, p_tone, coalesce(p_data, '{}'::jsonb)
    from public.profiles
   where role = 'admin' and is_active and id is distinct from auth.uid()
     and not (id = any (array_remove(coalesce(p_except, '{}'::uuid[]), null)))
$$;

/* ----------------------------------------------- 7. project notices to the project (N26) */

-- 'team_admins' now means the same as 'team': the people on the project, admins only when they are on
-- it. Company-wide news still goes to every admin through notify_admins.
create or replace function public.notify_project(
  p_project bigint, p_who text, p_kind text, p_title text, p_body text default null,
  p_link text default null, p_tone text default 'info', p_data jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select id, p_kind, p_title, p_body, p_link, p_tone, coalesce(p_data, '{}'::jsonb)
    from (
      select distinct pr.id
        from public.project_members pm
        join public.profiles pr on pr.id = pm.profile_id
       where pm.project_id = p_project and pr.is_active
         and ((p_who = 'clients' and pr.role = 'client') or (p_who in ('team', 'team_admins') and pr.role <> 'client'))
    ) people
   where id is distinct from auth.uid()
$$;

create or replace function public.notify_project_quiet(
  p_project bigint, p_who text, p_kind text, p_title text, p_body text, p_link text, p_tone text, p_data jsonb, p_quiet interval
) returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select id, p_kind, p_title, p_body, p_link, p_tone, coalesce(p_data, '{}'::jsonb) || jsonb_build_object('project_id', p_project)
    from (
      select distinct pr.id
        from public.project_members pm
        join public.profiles pr on pr.id = pm.profile_id
       where pm.project_id = p_project and pr.is_active
         and ((p_who = 'clients' and pr.role = 'client') or (p_who in ('team', 'team_admins') and pr.role <> 'client'))
    ) people
   where id is distinct from auth.uid()
     and not exists (select 1 from public.notifications n where n.user_id = people.id and n.kind = p_kind
                       and n.data->>'project_id' = p_project::text and n.created_at > now() - p_quiet)
$$;

/* ------------------------------------------------- 2. card notes and the digest (N11, N12) */

-- A note on a card: before launch Ashar and Isaiah, after it whoever has the card (every sample maker
-- while nobody has it) and the admins, never the person who wrote it.
create or replace function public.lead_chat_ping() returns trigger
language plpgsql security definer set search_path = public as $$
declare l public.email_leads; v_who text;
begin
  if new.kind not in ('message', 'ask') then return new; end if;
  select * into l from public.email_leads where id = new.email_lead_id;
  v_who := coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = new.author_id), 'Someone');
  perform public.clip_ping(x.u, l.id, case new.kind when 'ask' then 'clips.ask' else 'clips.message' end,
    case new.kind when 'ask' then v_who || ' needs something: ' else v_who || ' on ' end || public.lead_label(l),
    left(new.body, 140), case new.kind when 'ask' then 'warning' else 'info' end, interval '3 minutes')
  from (
    -- Before launch: Ashar and Isaiah, as before.
    select unnest(array[public.clip_maker(), public.clip_reviewer()]) as u where not public.app_flag('sample_alerts')
    -- After launch: whoever has taken the card (every sample maker while nobody has), and the admins.
    union select l.taken_by where public.app_flag('sample_alerts') and l.taken_by is not null
    union select m from public.sample_makers() m where public.app_flag('sample_alerts') and l.taken_by is null
    union select p.id from public.profiles p where public.app_flag('sample_alerts') and p.role = 'admin' and p.is_active
  ) x
  where x.u is not null and x.u is distinct from new.author_id;
  return new;
end $$;

-- Clip and sample links open the card itself (the old /outreach/clips?card= link only redirected there).
create or replace function public.clip_ping(p_user uuid, p_lead bigint, p_kind text, p_title text, p_body text, p_tone text, p_quiet interval default interval '10 minutes')
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user is not distinct from auth.uid() then return; end if;
  if exists (select 1 from public.notifications n where n.user_id = p_user and n.kind = p_kind
               and (n.data->>'lead_id')::bigint = p_lead and n.created_at > now() - p_quiet) then return; end if;
  perform public.notify(p_user, p_kind, p_title, p_body, '/samples/card/' || p_lead, p_tone, jsonb_build_object('lead_id', p_lead));
end $$;

create or replace function public.sample_ping(l public.email_leads, p_kind text, p_title text, p_body text, p_tone text, p_everyone boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_everyone or l.taken_by is null then
    perform public.notify(u, p_kind, p_title, p_body, '/samples/card/' || l.id, p_tone, jsonb_build_object('lead_id', l.id))
       from public.sample_makers() u;
  else
    perform public.notify(l.taken_by, p_kind, p_title, p_body, '/samples/card/' || l.id, p_tone, jsonb_build_object('lead_id', l.id));
  end if;
end $$;

-- The old morning summary of clips. After launch the sample ladder pings each card on its own clock,
-- and this would count the 48-hour backlog as "overdue" every morning, so it stops.
create or replace function public.clip_morning_digest() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Karachi')::date;
  v_new int; v_due int; v_late int; v_changes int; v_review int; v_send int; v_quiet int; v_asks int;
begin
  -- After launch the sample ladder pings each card on its own clock; this old summary would count the
  -- 48-hour backlog as "overdue" every morning and repeat the ladder, so it stays quiet.
  if public.app_flag('sample_alerts') then return; end if;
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

-- 16:05 Pakistan time, the start of the shift (it ran at 09:00, outside office hours). It only sends
-- anything while the sample alerts are off.
select cron.schedule('nuuke-clip-digest', '5 11 * * *', 'select public.clip_morning_digest()');

/* ------------------------------------------------------------ 3. the first look (N13) */

-- The prospect's page. A signed-in team member checking the link doesn't count as a view, and the
-- "opened the sample" ping goes out once per lead (sample_alerts step 'viewed').
create or replace function public.sample_page(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.email_leads;
begin
  select * into l from public.email_leads where share_token = p_token and stage in ('built', 'delivered', 'meeting_requested', 'booked', 'won');
  if not found then return null; end if;
  -- Someone signed in who isn't a client is the team checking the link: no view, no ping.
  if not exists (select 1 from public.profiles where id = auth.uid() and role <> 'client') then
    update public.email_leads set views = views + 1, first_viewed_at = coalesce(first_viewed_at, now()), last_viewed_at = now() where id = l.id;
    -- The first look pings once per lead, however many tabs open it at the same moment.
    if public.app_flag('sample_alerts') and public.sample_alert_once(l.id, 'viewed') then
      perform public.sample_ping(l, 'samples.viewed', public.lead_label(l) || ' opened the sample', 'First look, just now.', 'success', false);
    end if;
  end if;
  return jsonb_build_object(
    'name', split_part(public.lead_label(l), ' ', 1), 'business', l.business, 'department', l.department, 'offer', l.offer,
    'note', l.maker_note, 'from', split_part(split_part(l.inbox, '@', 1), '.', 1),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'path', c.storage_path, 'name', c.file_name) order by c.created_at)
                         from public.clips c where c.email_lead_id = l.id and c.status = 'approved'
                           and not exists (select 1 from public.clips n where n.replaces = c.id)), '[]'::jsonb),
    'meeting_requested', l.stage in ('meeting_requested', 'booked', 'won'));
end $$;

-- Samples already opened have had their first look (or the team's preview took it): no ping on a later open.
insert into public.sample_alerts (lead_id, step)
select id, 'viewed' from public.email_leads where views > 0
on conflict do nothing;

/* ------------------------------------------------------------ 4. no push bursts (N14) */

-- Go-live: cards already in progress pick up the ladder where they are, instead of every passed step
-- firing on the first sweep.
create or replace function public.samples_go_live() returns int
language plpgsql security definer set search_path = public as $$
declare v_old int;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'Only admins can do that'; end if;
  -- Cards already in progress pick up the ladder from where they are: the steps they have passed are
  -- marked done first, so the first sweep doesn't send every maker each card's late, half and 2-hour pushes at once.
  insert into public.sample_alerts (lead_id, step)
  select l.id, s.step from public.email_leads l
   cross join lateral (values ('unseen', 1), ('unseen_admin', 1), ('half', 2), ('two_left', 3), ('late', 4)) s (step, n)
   where l.stage in ('yes_1', 'ready_to_build', 'building') and l.due_at is not null
     and coalesce(l.yes_at, l.stage_at) > now() - interval '48 hours'
     and s.n <= case when l.due_at <= now() then 4
                     when l.due_at - now() < interval '2 hours' then 3
                     when now() > coalesce(l.yes_at, l.stage_at) + (l.due_at - coalesce(l.yes_at, l.stage_at)) / 2 then 2
                     when now() > coalesce(l.yes_at, l.stage_at) + interval '2 hours' then 1
                     else 0 end
  on conflict do nothing;
  update public.app_flags set on_ = true, updated_at = now() where key in ('sample_alerts', 'sample_page');
  select count(*) into v_old from public.email_leads
   where stage in ('yes_1', 'ready_to_build', 'building') and coalesce(yes_at, stage_at) <= now() - interval '48 hours';
  if v_old > 0 then
    perform public.notify_admins('samples.backlog', v_old || case when v_old = 1 then ' old yes was' else ' old yeses were' end || ' never made',
      'They are at the top of Samples, marked late. Take them or mark them lost.', '/samples', 'warning', '{}'::jsonb);
  end if;
  return v_old;
end $$;

-- "New sample" to every maker. When the inbox scanner posts a batch of yeses, each maker gets the
-- first three as pushes of their own; more in the same 5 minutes fold into the latest unread one
-- ("4 new samples", opening Samples), which doesn't push again.
create or replace function public.sample_new_ping(l public.email_leads, p_title text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare
  u uuid;
  v_recent int;
  v_id bigint;
begin
  for u in select m from public.sample_makers() m loop
    continue when u is null or u is not distinct from auth.uid();
    select count(*), max(n.id) filter (where n.read_at is null) into v_recent, v_id
      from public.notifications n
     where n.user_id = u and n.kind = 'samples.new' and n.created_at > now() - interval '5 minutes';
    if v_recent >= 3 and v_id is not null then
      update public.notifications n
         set title = (coalesce((n.data->>'count')::int, 1) + 1) || ' new samples',
             body = 'Latest: ' || public.lead_label(l) || '. Open Samples and hold to take one.',
             link = '/samples',
             data = n.data || jsonb_build_object('count', coalesce((n.data->>'count')::int, 1) + 1)
       where n.id = v_id;
    else
      perform public.notify(u, 'samples.new', p_title, p_body, '/samples/card/' || l.id, 'warning', jsonb_build_object('lead_id', l.id));
    end if;
  end loop;
end $$;
revoke all on function public.sample_new_ping(public.email_leads, text, text) from public, anon, authenticated;

-- "New sample" names the prospect in the title, is amber (it's good news that needs a hand) and goes
-- through sample_new_ping. "Meeting to book" shows the time in their zone and in PKT.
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
        perform public.sample_new_ping(new,
          'New sample: ' || v_label
            || case when v_left <= interval '0' then ' · already late'
                    when v_left < interval '1 hour' then ' · due in under 1 h'
                    else ' · due in ' || round(extract(epoch from v_left) / 3600) || ' h' end,
          'They said yes to the ' || public.sample_what(new) || '. Open it and hold to take it.');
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
      coalesce('Picked ' || public.when_in(new.meeting_time, coalesce(nullif(new.meeting_tz, ''), 'America/New_York'), 'Asia/Karachi'), 'Wants a time') || '. Drag it onto a closer.',
      '/samples/meetings', 'success', jsonb_build_object('lead_id', new.id));
  end if;
  return new;
end $$;

-- Links open the card. When nobody has a card, the push above went to every maker, so a maker who is
-- also an admin doesn't get "Still not taken" for it in the same sweep.
create or replace function public.sample_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.email_leads;
  v_start timestamptz;
  v_label text;
  v_left interval;
  v_step text;
  v_pinged boolean;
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
    v_pinged := false;
    v_label := public.lead_label(l);
    v_left  := l.due_at - now();
    v_step  := case
      when v_left <= interval '0' then 'late'
      when v_left < interval '2 hours' then 'two_left'
      when now() > v_start + (l.due_at - v_start) / 2 then 'half'
      when l.taken_by is null and now() > v_start + interval '2 hours' then 'unseen'
      else null end;
    if v_step is not null and public.sample_alert_once(l.id, v_step) then
      v_pinged := true;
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
          '/samples/card/' || l.id, 'danger', jsonb_build_object('lead_id', l.id));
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
      -- Nobody has it, so the push above went to every maker: a maker who is also an admin already heard this sweep.
      perform public.notify_admins_except(case when v_pinged then array(select public.sample_makers()) else '{}'::uuid[] end,
        'samples.unseen', 'Still not taken: ' || v_label,
        'Nobody has taken the ' || public.sample_what(l) || ' yet, 2½ hours after the yes.', '/samples/card/' || l.id, 'danger', jsonb_build_object('lead_id', l.id));
    end if;
  end loop;
end $$;

/* --------------------------------------------------------- 5. tone and urgency (N16) */

-- A review request is amber for the client, not the red error tone.
create or replace function public.on_file_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_link text := '/projects/' || new.project_id || '/files/' || new.id;
  v_label text := new.title || case when new.version > 1 then ' (v' || new.version || ')' else '' end;
  v_media boolean := coalesce(new.mime_type, '') ~ '^(video|image)/';
begin
  if tg_op = 'INSERT' then
    if new.from_client then
      perform public.log_project(new.project_id, 'file', public.actor_name() || ' sent “' || v_label || '”', v_link, true);
      perform public.notify_project(new.project_id, 'team', 'client_file', public.actor_name() || ' sent a file',
        v_label || ' · ' || public.project_name(new.project_id), v_link, 'info');
    else
      perform public.log_project(new.project_id, 'file',
        public.actor_name() || case when new.version > 1 then ' uploaded a new version of “' else ' uploaded “' end || v_label || '”',
        v_link, new.client_visible);
    end if;
  end if;

  if new.review_status = 'pending' and (tg_op = 'INSERT' or old.review_status is distinct from 'pending') then
    if tg_op = 'UPDATE' then
      perform public.log_project(new.project_id, 'review_requested',
        public.actor_name() || ' asked for a review of “' || v_label || '”', v_link, true);
    end if;
    -- Clips and images: one alert per batch, opening the client's home where they swipe through them all.
    if v_media then
      perform public.notify_project_quiet(new.project_id, 'clients', 'review_requested', 'New clips to review',
        'Open NUUKE and swipe through them: right if you love it, up for changes.',
        '/projects/' || new.project_id, 'warning', jsonb_build_object('file_id', new.id), interval '30 minutes');
    else
      perform public.notify_project(new.project_id, 'clients', 'review_requested', 'Review now: ' || v_label,
        public.actor_name() || ' shared this for your review on ' || public.project_name(new.project_id) || '.',
        v_link, 'warning', jsonb_build_object('file_id', new.id, 'project_id', new.project_id));
    end if;
  elsif tg_op = 'UPDATE' and new.client_visible and not old.client_visible and new.review_status = 'none' then
    perform public.log_project(new.project_id, 'file', public.actor_name() || ' shared “' || v_label || '”', v_link, true);
  end if;
  return new;
end
$$;

-- A DM is blue (info); a mention or a reply to you is amber. A reply says "replied to you".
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
  v_reply boolean;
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
    v_reply := v_mention and not r.user_id = any (new.mentions);
    continue when r.notify = 'none';
    continue when not v_mention and ((v_thread.pair_key is null and r.notify = 'mentions') or coalesce(r.muted_until > now(), false));
    perform public.chat_notify(r.user_id, v_conv, case when v_mention then 'chat_mention' else 'dm' end,
      case when v_thread.pair_key is not null then v_name
           when v_mention then split_part(v_name, ' ', 1) || case when v_reply then ' replied to you · ' else ' mentioned you · ' end || coalesce(v_thread.title, 'Group')
           else coalesce(v_thread.title, 'Group chat') end,
      case when v_thread.pair_key is not null then v_preview else split_part(v_name, ' ', 1) || ': ' || v_preview end,
      v_link, case when v_mention then 'warning' else 'info' end, v_mention);
  end loop;
  return new;
end
$$;

-- The tone, urgency spelled out (it no longer follows the tone alone) and the iPhone's group and
-- replace keys. The push function sends the notification's id itself.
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
    'tone', n.tone,
    -- How soon it must arrive: anything amber or red, and chat and new samples whatever their colour.
    'urgent', n.tone in ('danger', 'warning') or n.kind in ('dm', 'chat_mention', 'client_message', 'team_message', 'samples.new'),
    -- iPhone: one Lock Screen group per chat, card or project, and a chat's newer banner replaces its older one.
    'thread', left(coalesce(n.data->>'conv', 'lead:' || (n.data->>'lead_id'), 'project:' || (n.data->>'project_id'), n.kind), 64),
    'collapse', left(coalesce(n.data->>'conv', n.kind || ':' || (n.data->>'lead_id')), 64),
    'unread', (select count(*) from public.notifications x where x.user_id = n.user_id and x.read_at is null),
    'subs', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                        from public.push_subscriptions s where s.user_id = n.user_id), '[]'::jsonb));
end
$$;

/* ---------------------------------------------- 6. invoices and moved meetings (N19) */

-- A new invoice: its clients hear once, in the app. Test (sandbox) links never. A link that reopens
-- after a failed payment doesn't count as new.
create or replace function public.payment_links_client_notice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'open' or coalesce(new.mode, '') = 'sandbox' then return new; end if;
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select c.id, 'invoice.new', 'New invoice' || coalesce(': ' || new.number, ''),
         concat_ws(' · ', public.money(new.currency, new.total), nullif(btrim(new.purpose), ''), 'due ' || to_char(new.due_on, 'FMDD Mon')),
         '/invoices' || coalesce('?invoice=' || new.number, ''), 'info', jsonb_build_object('link_id', new.id)
    from public.invoice_clients(new) c (id)
   where c.id is distinct from auth.uid()
     and not exists (select 1 from public.notifications n
                      where n.user_id = c.id and n.kind = 'invoice.new' and n.data->>'link_id' = new.id::text);
  return new;
end $$;
revoke all on function public.payment_links_client_notice() from public, anon, authenticated;
drop trigger if exists payment_links_client_notice on public.payment_links;
create trigger payment_links_client_notice after insert or update of status, project_id, client_email on public.payment_links
  for each row execute function public.payment_links_client_notice();

-- The staff nudge as before, plus the client's reminder on the due date.
create or replace function public.payment_sweep()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_body text;
begin
  for r in
    select l.*, p.is_active as maker_active
      from public.payment_links l
      left join public.profiles p on p.id = l.created_by
     where l.status = 'open' and l.next_check_at <= now()
     for update of l skip locked
  loop
    v_body := format('%s · %s, unpaid for %s days. Keep it open or close it?',
                     r.client_name, public.money(r.currency, r.total), extract(day from now() - r.created_at)::int);
    if r.created_by is not null and r.maker_active then
      perform public.notify(r.created_by, 'payment.check', format('Still waiting on %s', r.number), v_body,
        '/payments?link=' || r.id, 'warning', jsonb_build_object('link_id', r.id));
    else
      perform public.notify_admins('payment.check', format('Still waiting on %s', r.number), v_body,
        '/payments?link=' || r.id, 'warning', jsonb_build_object('link_id', r.id));
    end if;
    update public.payment_links set asked_at = now(), next_check_at = now() + interval '10 days' where id = r.id;
  end loop;

  -- Clients: one reminder on the due date, in the daytime where they are (Eastern when we don't know).
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select c.id, 'invoice.due', 'Invoice due today' || coalesce(': ' || l.number, ''),
         concat_ws(' · ', public.money(l.currency, l.total), nullif(btrim(l.purpose), '')) || '. You can pay it in the app.',
         '/invoices' || coalesce('?invoice=' || l.number, ''), 'warning', jsonb_build_object('link_id', l.id)
    from public.payment_links l
    cross join lateral (select case when l.project_id is not null then public.client_tz(l.project_id) else 'America/New_York' end as tz) z
    cross join lateral public.invoice_clients(l) c (id)
   where l.status = 'open' and coalesce(l.mode, '') <> 'sandbox'
     and l.due_on between current_date - 1 and current_date + 1
     and l.due_on = (now() at time zone z.tz)::date
     and extract(hour from now() at time zone z.tz) between 9 and 19
     and not exists (select 1 from public.notifications n
                      where n.user_id = c.id and n.kind = 'invoice.due' and n.data->>'link_id' = l.id::text);
end
$$;

-- The closer hears when someone else moves or cancels their meeting, on their own Meetings page.
create or replace function public.on_meeting_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_rep text := coalesce((select full_name from public.profiles where id = new.owner_id), 'A rep');
  v_when text := public.meeting_when(new.starts_at, new.timezone);
  -- When a login is deleted, its meetings drop it automatically; there is nobody left to tell.
  v_old_tm_exists boolean := tg_op = 'UPDATE' and old.technical_manager_id is not null
                             and exists (select 1 from public.profiles where id = old.technical_manager_id);
  v_owner_link text := case when (select role from public.profiles where id = new.owner_id) = 'admin' then '/admin/meetings' else '/sales/meetings' end;
begin
  -- The closer hears when someone else cancels or moves their meeting (an admin giving out sample
  -- meetings, say). A closer who is also the technical manager hears it once, below.
  if tg_op = 'UPDATE' and new.owner_id is not null and new.owner_id is distinct from auth.uid()
     and new.owner_id is distinct from new.technical_manager_id then
    if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      perform public.notify(new.owner_id, 'meeting.cancelled', 'Meeting cancelled: ' || new.title, v_when, v_owner_link, 'warning',
        jsonb_build_object('meeting_id', new.id));
    elsif new.starts_at is distinct from old.starts_at and new.status <> 'cancelled' then
      perform public.notify(new.owner_id, 'meeting.moved', 'Meeting moved: ' || new.title, 'Now ' || v_when, v_owner_link, 'warning',
        jsonb_build_object('meeting_id', new.id));
    end if;
  end if;

  if new.technical_manager_id is null or new.technical_manager_id = auth.uid() then
    -- Someone taken off a meeting is told too.
    if v_old_tm_exists and old.technical_manager_id is distinct from new.technical_manager_id
       and old.technical_manager_id is distinct from auth.uid() then
      perform public.notify(old.technical_manager_id, 'meeting.tm_removed', 'Taken off a meeting: ' || new.title,
        v_when, '/meetings/tech', 'info');
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' or new.technical_manager_id is distinct from old.technical_manager_id then
    perform public.notify(new.technical_manager_id, 'meeting.tm_assigned', 'New client meeting: ' || new.title,
      v_when || ' · booked by ' || v_rep, '/meetings/tech?meeting=' || new.id, 'info');
    if v_old_tm_exists and old.technical_manager_id is distinct from auth.uid() then
      perform public.notify(old.technical_manager_id, 'meeting.tm_removed', 'Taken off a meeting: ' || new.title,
        v_when, '/meetings/tech', 'info');
    end if;
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    perform public.notify(new.technical_manager_id, 'meeting.cancelled', 'Meeting cancelled: ' || new.title,
      v_when, '/meetings/tech?meeting=' || new.id, 'warning');
  elsif new.starts_at is distinct from old.starts_at then
    perform public.notify(new.technical_manager_id, 'meeting.moved', 'Meeting moved: ' || new.title,
      'Now ' || v_when, '/meetings/tech?meeting=' || new.id, 'warning');
  end if;
  return new;
end
$$;

/* ------------------------------------------------------- 7. times, copy and links (N20 to N24) */

-- Staff meeting times: "Tue 06 Oct, 12:00 AM PKT · 3:00 PM ET (day before)".
create or replace function public.meeting_when(p_at timestamptz, p_tz text)
returns text
language sql stable
as $$
  select public.when_in(p_at, public.app_tz(), p_tz)
$$;

-- "New meeting": the prospect's time and PKT with a day note, opening the prospect's card.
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
    public.when_in(p_starts, v_tz, 'Asia/Karachi'), '/samples/prospect/' || l.id, 'success',
    jsonb_build_object('meeting_id', v_id, 'lead_id', l.id));
  return v_id;
end $$;

-- An admin's own meeting reminder opens the admin Meetings calendar (the sales page sends admins away).
create or replace function public.sales_sweep()
returns void
language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  for r in
    update public.meetings set reminded_at = now()
     where status = 'scheduled' and reminded_at is null
       and starts_at between now() and now() + interval '15 minutes'
    returning id, owner_id, technical_manager_id, title, starts_at, timezone
  loop
    perform public.notify(r.owner_id, 'meeting.soon', 'Meeting starting soon',
      format('%s — %s', r.title, public.meeting_when(r.starts_at, r.timezone)),
      case when (select role from public.profiles where id = r.owner_id) = 'admin' then '/admin/meetings' else '/sales/meetings' end, 'info');
    if r.technical_manager_id is not null then
      perform public.notify(r.technical_manager_id, 'meeting.soon', 'Your client meeting starts soon',
        format('%s — %s', r.title, public.meeting_when(r.starts_at, r.timezone)), '/meetings/tech?meeting=' || r.id, 'warning');
    end if;
  end loop;
end
$$;

-- No leading " · " when the practice is empty, and hours without a leading zero.
create or replace function public.outreach_act(p_id bigint, p_action text, p_note text default null, p_call_at timestamptz default null)
returns public.outreach_prospects
language plpgsql security definer set search_path = public
as $$
declare
  v public.outreach_prospects;
  v_runs boolean := public.runs_outreach();
  v_today date := public.outreach_today();
  v_closer uuid := (select outreach_closer_id from public.settings);
  v_setter_name text;
  v_link text := '/outreach?p=' || p_id;
  v_kind text;
begin
  select * into v from public.outreach_prospects where id = p_id for update;
  if not found then
    raise exception 'That prospect no longer exists';
  end if;
  if not (v_runs or (v.setter_id = auth.uid() and public.is_setter())) then
    raise exception 'That prospect isn''t on your list' using errcode = '42501';
  end if;
  select full_name into v_setter_name from public.profiles where id = v.setter_id;

  case p_action
  when 'sent' then
    if v.status <> 'not_sent' then
      raise exception '% has already had a memo', v.name;
    end if;
    update public.outreach_prospects
       set status = 'sent', sent_at = now(), last_touch_at = now(), follow_step = 0, next_follow_on = v_today + 3
     where id = p_id returning * into v;
    v_kind := 'memo';

  when 'followed' then
    if v.status not in ('sent', 'info') then
      raise exception 'There''s no follow-up due for %', v.name;
    end if;
    if v.status = 'info' then
      -- "Send me info": asked again two days after Isaiah's examples; then it's a normal wait.
      update public.outreach_prospects
         set status = 'sent', last_touch_at = now(), follow_step = 2, next_follow_on = v_today + 3
       where id = p_id returning * into v;
    elsif v.follow_step = 0 then
      update public.outreach_prospects
         set follow_step = 1, last_touch_at = now(), next_follow_on = greatest(v_today + 1, (v.sent_at at time zone 'America/New_York')::date + 7)
       where id = p_id returning * into v;
    elsif v.follow_step = 1 then
      -- The last note. Three quiet days after it and they become "No reply".
      update public.outreach_prospects
         set follow_step = 2, last_touch_at = now(), next_follow_on = v_today + 3
       where id = p_id returning * into v;
    else
      raise exception 'Both follow-ups have gone to %. Wait for a reply.', v.name;
    end if;
    v_kind := 'follow_up';

  when 'replied' then
    if v.status not in ('sent', 'info', 'replied', 'no_show') then
      raise exception '% isn''t waiting on a reply', v.name;
    end if;
    if p_note not in ('yes', 'cost', 'info', 'have_someone', 'not_interested', 'medical', 'other') or p_note is null then
      raise exception 'Pick what they said';
    end if;
    update public.outreach_prospects
       set status = case p_note when 'info' then 'info' when 'have_someone' then 'no' when 'not_interested' then 'no' else 'replied' end,
           reply_kind = p_note, replied_at = coalesce(replied_at, now()), last_touch_at = now(),
           next_follow_on = case when p_note = 'info' then v_today + 2 else null end
     where id = p_id returning * into v;
    v_kind := 'reply';
    if p_note = 'info' and v_closer is not null then
      perform public.notify(v_closer, 'outreach.info', format('%s wants info', v.name),
        concat_ws('. ', nullif(concat_ws(' · ', nullif(btrim(v.practice), ''), nullif(btrim(v.hook), '')), ''), 'Email them two examples today')
          || format('. %s will ask again in 2 days.', coalesce(v_setter_name, 'The setter')),
        '/outreach?p=' || v.id, 'warning', jsonb_build_object('prospect_id', v.id));
    elsif p_note = 'yes' and v_closer is not null then
      perform public.notify(v_closer, 'outreach.yes', format('%s said yes', v.name),
        concat_ws(' · ', nullif(btrim(v.practice), ''), 'Booking link sent') || '. You''ll hear when they pick a time.',
        '/outreach?p=' || v.id, 'success', jsonb_build_object('prospect_id', v.id));
    end if;

  when 'booked' then
    if p_call_at is null then
      raise exception 'Add the time they picked';
    end if;
    if v.status in ('held', 'no_ig') then
      raise exception '% can''t be booked from here', v.name;
    end if;
    update public.outreach_prospects
       set status = 'booked', booked_at = coalesce(booked_at, now()), call_at = p_call_at, reminded_at = null,
           last_touch_at = now(), next_follow_on = null, reply_note = coalesce(nullif(btrim(p_note), ''), reply_note)
     where id = p_id returning * into v;
    v_kind := 'booked';
    if v_closer is not null then
      perform public.notify(v_closer, 'outreach.booked',
        format('Booked: %s, %s ET', v.name, to_char(p_call_at at time zone 'America/New_York', 'Dy DD Mon, FMHH12:MI AM')),
        concat_ws(' · ', v.practice, 'Hook: ' || v.hook, nullif(btrim(p_note), '')),
        '/outreach?p=' || v.id, 'celebrate', jsonb_build_object('prospect_id', v.id));
    end if;

  when 'reminded' then
    if v.status <> 'booked' then
      raise exception '% has no call booked', v.name;
    end if;
    update public.outreach_prospects set reminded_at = now(), last_touch_at = now() where id = p_id returning * into v;
    v_kind := 'reminder';

  when 'held', 'no_show' then
    if not v_runs then
      raise exception 'Isaiah marks whether the call was held' using errcode = '42501';
    end if;
    if v.status not in ('booked', 'held', 'no_show') then
      raise exception '% has no call booked', v.name;
    end if;
    update public.outreach_prospects
       set status = p_action, held_at = case when p_action = 'held' then now() else null end,
           outcome_note = coalesce(nullif(btrim(p_note), ''), outcome_note)
     where id = p_id returning * into v;
    v_kind := p_action;
    if v.setter_id is not null then
      if p_action = 'held' then
        perform public.notify(v.setter_id, 'outreach.held', format('Call held with %s', v.name),
          format('+$%s for you. Nice work.', to_char((select outreach_pay_per_held from public.settings), 'FM999,990')),
          '/outreach?p=' || v.id, 'celebrate', jsonb_build_object('prospect_id', v.id));
      else
        perform public.notify(v.setter_id, 'outreach.no_show', format('%s missed the call', v.name),
          'Send the rebook note with the booking link.', '/outreach?p=' || v.id, 'warning', jsonb_build_object('prospect_id', v.id));
      end if;
    end if;

  when 'no' then
    update public.outreach_prospects
       set status = 'no', next_follow_on = null, outcome_note = coalesce(nullif(btrim(p_note), ''), outcome_note)
     where id = p_id returning * into v;
    v_kind := 'no';

  when 'no_ig' then
    if v.status <> 'not_sent' then
      raise exception '% has already been messaged', v.name;
    end if;
    update public.outreach_prospects set status = 'no_ig' where id = p_id returning * into v;
    v_kind := 'no_ig';

  when 'handle' then
    if nullif(btrim(p_note), '') is null then
      raise exception 'Type their Instagram handle';
    end if;
    update public.outreach_prospects
       set instagram = lower(regexp_replace(btrim(p_note), '^(https?://)?(www\.)?(instagram\.com/)?@?|/.*$', '', 'g')),
           ig_confirmed = true, ready = case when ready in ('search', 'facebook') then 'check' else ready end
     where id = p_id returning * into v;
    v_kind := 'handle';

  when 'reopen' then
    if not v_runs then
      raise exception 'Ask Isaiah to put them back on your list' using errcode = '42501';
    end if;
    update public.outreach_prospects
       set status = 'not_sent', follow_step = 0, next_follow_on = null, sent_at = null, replied_at = null, reply_kind = null,
           booked_at = null, call_at = null, reminded_at = null, held_at = null
     where id = p_id returning * into v;
    v_kind := 'reopen';

  else
    raise exception 'Unknown step %', p_action;
  end case;

  insert into public.outreach_events (prospect_id, actor_id, kind, note) values (p_id, auth.uid(), v_kind, nullif(btrim(p_note), ''));
  return v;
end
$$;

-- Hours without a leading zero.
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
               to_char(r.call_at at time zone 'America/New_York', 'Dy FMHH12:MI AM')),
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

-- The real grace time instead of "an hour", a link to Pay & attendance, hours without a leading zero
-- with the zone, and someone who is also an admin hears about themselves once.
create or replace function public.attendance_sweep()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_grace int;
  v_absent int;
  v_allow int;
begin
  select signout_grace_minutes, absent_alert_minutes, break_allowance_minutes
    into v_grace, v_absent, v_allow from public.settings;

  -- 1. reminders
  for r in
    select s.id as session_id, d.id as day_id, d.profile_id, d.scheduled_end
      from public.attendance_sessions s
      join public.attendance_days d on d.id = s.day_id
     where s.ended_at is null and d.signout_reminded_at is null
       and d.scheduled_end is not null and d.scheduled_end < now()
  loop
    update public.attendance_days set signout_reminded_at = now() where id = r.day_id;
    perform public.notify(r.profile_id, 'attendance.signout_reminder', 'Your shift is over — remember to sign out',
      format('If you are still signed in %s minutes from now, we will sign you out automatically.', v_grace),
      '/me/pay', 'warning');
  end loop;

  -- 2. automatic sign-out
  for r in
    select s.id as session_id, d.id as day_id, d.profile_id, p.full_name
      from public.attendance_sessions s
      join public.attendance_days d on d.id = s.day_id
      join public.profiles p on p.id = d.profile_id
     where s.ended_at is null and d.signout_reminded_at is not null
       and d.signout_reminded_at + make_interval(mins => v_grace) < now()
  loop
    update public.attendance_breaks set ended_at = now() where session_id = r.session_id and ended_at is null;
    update public.attendance_sessions set ended_at = now(), end_reason = 'auto' where id = r.session_id;
    update public.attendance_days set last_out = now(), auto_signed_out = true where id = r.day_id;
    perform public.notify(r.profile_id, 'attendance.auto_signout', 'You were signed out automatically',
      'You did not sign out after your shift, so the system did it for you. Your admin has been told.', '/me/pay', 'danger');
    perform public.notify_admins_except(array[r.profile_id], 'attendance.auto_signout', format('%s did not sign out', r.full_name),
      format('They were signed out automatically %s minutes after the reminder.', v_grace), '/admin/attendance', 'danger',
      jsonb_build_object('profile_id', r.profile_id));
  end loop;

  -- 3. no-shows, for today's and (night shifts) yesterday's work date
  for r in
    select p.id as profile_id, p.full_name, dd.d as work_date, public.shift_start_at(p.id, dd.d) as starts
      from public.profiles p
      join public.employment e on e.profile_id = p.id
      cross join lateral (values (public.local_today()), (public.local_today() - 1)) as dd (d)
     where p.is_active and p.role <> 'client' and e.tracks_attendance
       and public.is_work_day(p.id, dd.d)
       and now() > public.shift_start_at(p.id, dd.d) + make_interval(mins => v_absent)
       and now() < public.shift_start_at(p.id, dd.d) + make_interval(mins => e.shift_minutes)
       and (e.joined_on is null or e.joined_on <= dd.d)
       and dd.d >= coalesce((select attendance_starts_on from public.settings), dd.d)
       and not exists (select 1 from public.attendance_days ad
                        where ad.profile_id = p.id and ad.work_date = dd.d
                          and (ad.first_in is not null or ad.override_status is not null))
  loop
    insert into public.attendance_alerts (profile_id, work_date, kind)
    values (r.profile_id, r.work_date, 'no_show') on conflict do nothing;
    if found then
      perform public.notify(r.profile_id, 'attendance.no_show', 'You have not signed in yet',
        format('Your shift started at %s %s.', to_char(r.starts at time zone public.app_tz(), 'FMHH12:MI AM'), public.tz_short(public.app_tz())),
        '/me/pay', 'danger');
      perform public.notify_admins_except(array[r.profile_id], 'attendance.no_show', format('%s has not signed in', r.full_name),
        format('Their shift started at %s %s.', to_char(r.starts at time zone public.app_tz(), 'FMHH12:MI AM'), public.tz_short(public.app_tz())),
        '/admin/attendance', 'danger', jsonb_build_object('profile_id', r.profile_id));
    end if;
  end loop;

  -- 4. long breaks still running
  for r in
    select b.profile_id, b.day_id, d.work_date, p.full_name
      from public.attendance_breaks b
      join public.attendance_days d on d.id = b.day_id
      join public.profiles p on p.id = b.profile_id
     where b.ended_at is null
       and public.day_break_seconds(b.day_id) > v_allow * 60
  loop
    insert into public.attendance_alerts (profile_id, work_date, kind)
    values (r.profile_id, r.work_date, 'break_over') on conflict do nothing;
    if found then
      perform public.notify(r.profile_id, 'attendance.break', 'Break allowance used up',
        'Your break has gone past today''s allowance.', '/me/pay', 'warning');
      perform public.notify_admins_except(array[r.profile_id], 'attendance.break', format('%s is over their break allowance', r.full_name),
        null, '/admin/attendance', 'warning', jsonb_build_object('profile_id', r.profile_id));
    end if;
  end loop;
end
$$;

-- The over-break notice opens Pay & attendance.
create or replace function public.end_break()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_day_id bigint;
  v_over int;
  v_name text;
begin
  update public.attendance_breaks set ended_at = now()
   where profile_id = v_uid and ended_at is null
  returning day_id into v_day_id;

  if v_day_id is not null then
    v_over := public.day_break_seconds(v_day_id) / 60 - (select break_allowance_minutes from public.settings);
    if v_over > 0 then
      insert into public.attendance_alerts (profile_id, work_date, kind)
      select v_uid, work_date, 'break_over' from public.attendance_days where id = v_day_id
      on conflict do nothing;
      if found then
        select full_name into v_name from public.profiles where id = v_uid;
        perform public.notify(v_uid, 'attendance.break', 'Break allowance used up',
          format('You are %s minutes over today''s break allowance.', v_over), '/me/pay', 'warning');
        perform public.notify_admins('attendance.break', format('%s went %s min over their break', v_name, v_over),
          null, '/admin/attendance', 'warning', jsonb_build_object('profile_id', v_uid));
      end if;
    end if;
  end if;
  return public.my_attendance();
end
$$;

-- "One every 3 days" when the clips aren't daily.
create or replace function public.plan_clip_month(
  p_project bigint, p_count int default 30, p_start date default null, p_every int default 1,
  p_platforms text[] default array['instagram'], p_assignee uuid default null, p_title text default 'Clip'
) returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_start date := coalesce(p_start, ((now() at time zone 'Asia/Karachi')::date + 2));
  v_who uuid := coalesce(p_assignee, public.clip_maker());
  v_day date;
  v_task bigint;
  v_platform text;
  i int;
begin
  if not public.can_work_project(p_project) then raise exception 'Not your project' using errcode = '42501'; end if;
  if p_count < 1 or p_count > 120 then raise exception 'Between 1 and 120 clips' using errcode = '22023'; end if;
  if p_every < 1 or p_every > 14 then raise exception 'Every 1 to 14 days' using errcode = '22023'; end if;
  if v_who is not null and not exists (select 1 from public.project_members where project_id = p_project and profile_id = v_who) then
    insert into public.project_members (project_id, profile_id) values (p_project, v_who) on conflict do nothing;
  end if;
  -- One summary alert at the end, not one per task and post.
  perform set_config('nuuke.bulk', 'on', true);
  for i in 1..p_count loop
    v_day := v_start + (i - 1) * p_every;
    insert into public.tasks (project_id, title, description, status, priority, assignee_id, due_on, labels, client_visible)
    values (p_project, btrim(p_title) || ' ' || i || ' of ' || p_count,
            'Posts ' || to_char(v_day, 'Dy DD Mon') || ' on ' || array_to_string(p_platforms, ', ') || '. Upload it here and it goes to the client for review.',
            'todo', 'medium', v_who, v_day - 1, array['clip'], true)
    returning id into v_task;
    foreach v_platform in array p_platforms loop
      insert into public.content_posts (project_id, title, platform, scheduled_at, status, client_visible)
      values (p_project, btrim(p_title) || ' ' || i, v_platform, (v_day + time '18:00') at time zone 'Asia/Karachi', 'idea', true);
    end loop;
  end loop;
  perform set_config('nuuke.bulk', '', true);
  perform public.log_project(p_project, 'plan', public.actor_name() || ' planned ' || p_count || ' clips from ' || to_char(v_start, 'DD Mon'),
    '/projects/' || p_project || '/calendar', true);
  if v_who is not null then
    perform public.notify(v_who, 'task_assigned', p_count || ' clips planned: ' || public.project_name(p_project),
      case when p_every = 1 then 'One a day' else 'One every ' || p_every || ' days' end
        || ' from ' || to_char(v_start - 1, 'DD Mon') || '. They show on your Today page.', '/today', 'info', jsonb_build_object('project_id', p_project));
  end if;
  return p_count;
end
$$;

-- "1 client", not "1 clients", and only what was actually handed over.
create or replace function public.hand_over_work(p_from uuid, p_to uuid[], p_apply boolean default false)
returns jsonb
language plpgsql security definer set search_path = public set plan_cache_mode = force_custom_plan
as $$
declare
  v_from public.profiles;
  v_to uuid[];
  v_n int;
  v_back int;
  v_merged int := 0;
  v_out jsonb;
  r record;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can hand over work' using errcode = '42501';
  end if;
  select * into v_from from public.profiles where id = p_from;
  if not found then
    raise exception 'That person no longer exists';
  end if;
  select coalesce(array_agg(p.id order by p.full_name), '{}') into v_to
    from public.profiles p
   where p.id = any (coalesce(p_to, '{}')) and p.id <> p_from and p.is_active and p.role = 'sales';
  v_n := cardinality(v_to);
  if v_n = 0 then
    raise exception 'Pick at least one active salesperson to hand the work to';
  end if;

  drop table if exists _ho_leads;
  drop table if exists _ho_clients;
  drop table if exists _ho_map;
  drop table if exists _ho_merge;

  -- Everything they hold, except cold-sheet businesses they were handed but never called.
  create temporary table _ho_leads on commit drop as
  select l.id, coalesce(l.client_key, 'id:' || l.id) as k, l.stage, l.sheet_id
    from public.leads l
   where l.assigned_to = p_from
     and not (l.sheet_id is not null and l.claimed_at is not null and l.attempts = 0 and l.stage = 'queue');
  select count(*) into v_back from public.leads l
   where l.assigned_to = p_from and l.sheet_id is not null and l.claimed_at is not null and l.attempts = 0 and l.stage = 'queue';

  -- One colleague per client: whoever already has it, else shared out evenly.
  -- (One pass over the colleagues' leads, so it stays quick however many clients there are.)
  create temporary table _ho_clients on commit drop as
  with keys as (
    select k, min(id) as first_id from _ho_leads group by k
  ), held as (
    select distinct on (l.client_key) l.client_key as k, l.assigned_to as who
      from public.leads l
      join keys on keys.k = l.client_key
     where l.assigned_to = any (v_to)
     order by l.client_key, array_position(v_to, l.assigned_to)
  )
  select keys.k, held.who is not null as had,
         coalesce(held.who, v_to[((row_number() over (partition by held.who is null order by keys.first_id) - 1) % v_n)::int + 1]) as to_id
    from keys left join held on held.k = keys.k;

  create temporary table _ho_map on commit drop as
  select l.id, c.to_id, c.had, l.stage from _ho_leads l join _ho_clients c on c.k = l.k;

  select jsonb_build_object(
    'from', v_from.full_name,
    'clients', (select count(*) from _ho_clients),
    'leads', (select count(*) from _ho_map),
    'open', (select count(*) from _ho_map where stage <> 'closed'),
    'pipeline', (select count(*) from _ho_map where stage = 'pipeline'),
    'already_had', (select count(*) from _ho_clients where had),
    'deals', (select count(*) from public.deals d where d.owner_id = p_from and d.stage not in ('won', 'lost')),
    'meetings', (select count(*) from public.meetings m where m.owner_id = p_from and m.status = 'scheduled'),
    'back_to_sheet', v_back,
    'people', (select coalesce(jsonb_agg(jsonb_build_object(
                 'id', p.id, 'name', p.full_name,
                 'clients', (select count(*) from _ho_clients c where c.to_id = p.id),
                 'already_had', (select count(*) from _ho_clients c where c.to_id = p.id and c.had),
                 'open', (select count(*) from _ho_map m where m.to_id = p.id and m.stage <> 'closed'),
                 'pipeline', (select count(*) from _ho_map m where m.to_id = p.id and m.stage = 'pipeline'),
                 'deals', (select count(*) from public.deals d
                            where d.owner_id = p_from and d.stage not in ('won', 'lost')
                              and coalesce((select m.to_id from _ho_map m where m.id = d.lead_id), v_to[(d.id % v_n)::int + 1]) = p.id),
                 'meetings', (select count(*) from public.meetings x
                               where x.owner_id = p_from and x.status = 'scheduled'
                                 and coalesce((select m.to_id from _ho_map m where m.id = x.lead_id), v_to[(x.id % v_n)::int + 1]) = p.id))
                 order by p.full_name), '[]'::jsonb)
                 from public.profiles p where p.id = any (v_to)))
    into v_out;

  if not p_apply then
    return v_out || jsonb_build_object('applied', false);
  end if;

  -- Cold-sheet businesses never called: back on the sheet's pile for the others on it.
  update public.leads
     set assigned_to = null, assigned_at = null, claimed_at = null, skipped_at = null
   where assigned_to = p_from and sheet_id is not null and claimed_at is not null and attempts = 0 and stage = 'queue';

  -- Open deals and booked meetings follow their client.
  update public.deals d
     set owner_id = coalesce((select m.to_id from _ho_map m where m.id = d.lead_id), v_to[(d.id % v_n)::int + 1])
   where d.owner_id = p_from and d.stage not in ('won', 'lost');
  update public.meetings x
     set owner_id = coalesce((select m.to_id from _ho_map m where m.id = x.lead_id), v_to[(x.id % v_n)::int + 1])
   where x.owner_id = p_from and x.status = 'scheduled';

  update public.leads l
     set assigned_to = m.to_id, assigned_at = now(), skipped_at = null, claimed_at = null
    from _ho_map m
   where l.id = m.id;

  -- Cold call sheets: a colleague who took businesses from a sheet joins it; the leaver leaves.
  insert into public.lead_sheet_members (sheet_id, user_id)
  select distinct l.sheet_id, m.to_id from _ho_map m join public.leads l on l.id = m.id where l.sheet_id is not null
  on conflict do nothing;
  delete from public.lead_sheet_members where user_id = p_from;

  -- A client a colleague already had: one card, carrying everything from both.
  create temporary table _ho_merge on commit drop as
  select id as loser, keeper
    from (select l.id,
                 first_value(l.id) over (
                   partition by l.assigned_to, l.client_key, coalesce(l.sheet_id, 0)
                   order by case when l.stage = 'pipeline' or l.status = 'won' then 4
                                 when exists (select 1 from public.meetings mt where mt.lead_id = l.id) then 3
                                 when l.status = 'do_not_call' then 2
                                 when l.closed_reason = 'duplicate' then -1
                                 else 0 end desc,
                            l.attempts desc, l.id) as keeper
            from public.leads l
           where (l.assigned_to, l.client_key, coalesce(l.sheet_id, 0)) in (
                   select l2.assigned_to, l2.client_key, coalesce(l2.sheet_id, 0)
                     from public.leads l2 join _ho_map m on m.id = l2.id)) x
   where id <> keeper;
  select count(*) into v_merged from _ho_merge;

  update public.lead_attempts a set lead_id = m.keeper from _ho_merge m where a.lead_id = m.loser;
  update public.meetings x set lead_id = m.keeper from _ho_merge m where x.lead_id = m.loser;
  update public.deals x set lead_id = m.keeper from _ho_merge m where x.lead_id = m.loser;
  update public.leads k
     set attempts = greatest(k.attempts, agg.attempts),
         last_attempt_at = greatest(k.last_attempt_at, agg.last_attempt_at),
         deal_id = coalesce(k.deal_id, agg.deal_id),
         connected = k.connected or agg.connected,
         status = case when agg.dnc and k.stage = 'queue' then 'do_not_call' else k.status end,
         closed_reason = case when agg.dnc and k.stage = 'queue' then 'do_not_call' else k.closed_reason end,
         next_action_at = case when agg.dnc and k.stage = 'queue' then null else k.next_action_at end,
         stage = case when agg.dnc and k.stage = 'queue' then 'closed' else k.stage end
    from (select m.keeper, max(l.attempts) as attempts, max(l.last_attempt_at) as last_attempt_at,
                 max(l.deal_id) as deal_id, bool_or(l.connected) as connected,
                 bool_or(l.status = 'do_not_call') as dnc
            from _ho_merge m join public.leads l on l.id = m.loser
           group by m.keeper) agg
   where k.id = agg.keeper;
  delete from public.leads l using _ho_merge m where l.id = m.loser;

  for r in select p.value as person from jsonb_array_elements(v_out -> 'people') p loop
    if (r.person ->> 'clients')::int + (r.person ->> 'deals')::int + (r.person ->> 'meetings')::int > 0 then
      perform public.notify((r.person ->> 'id')::uuid, 'leads.handover',
        format('%s''s work is now yours', split_part(v_from.full_name, ' ', 1)),
        public.and_list(array[public.n_of((r.person ->> 'clients')::int, 'client', 'clients'),
                              public.n_of((r.person ->> 'deals')::int, 'open deal', 'open deals'),
                              public.n_of((r.person ->> 'meetings')::int, 'booked meeting', 'booked meetings')])
          || case when (r.person ->> 'clients')::int + (r.person ->> 'deals')::int + (r.person ->> 'meetings')::int = 1 then ' is' else ' are' end
          || ' on your dialer and pipeline now.',
        '/sales', 'info', jsonb_build_object('from', p_from));
    end if;
  end loop;

  perform public.audit('handover', 'users', p_from::text,
    format('Handed %s''s work to %s: %s clients, %s open deals, %s meetings',
           v_from.full_name, (select string_agg(full_name, ', ' order by full_name) from public.profiles where id = any (v_to)),
           v_out ->> 'clients', v_out ->> 'deals', v_out ->> 'meetings'),
    jsonb_build_object('to', to_jsonb(v_to)));

  return v_out || jsonb_build_object('applied', true, 'merged', v_merged);
end
$$;

-- One phrasing for changes: "Changes asked".
create or replace function public.review_file(p_file bigint, p_decision text, p_note text default null)
returns public.project_files
language plpgsql security definer set search_path = public
as $$
declare
  v_file public.project_files;
  v_note text := nullif(trim(p_note), '');
  v_link text;
  v_words text;
begin
  select * into v_file from public.project_files where id = p_file;
  if v_file.id is null or not public.can_see_project(v_file.project_id) then
    raise exception 'File not found' using errcode = 'P0002';
  end if;
  if not (public.is_project_client(v_file.project_id) or public.is_admin()) then
    raise exception 'Only the client can approve or ask for changes' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'changes_requested', 'rejected') then
    raise exception 'Choose approve, changes or not usable' using errcode = '22023';
  end if;
  if v_file.review_status <> 'pending' then
    raise exception 'This is not waiting for a review any more' using errcode = '22023';
  end if;
  if p_decision = 'changes_requested' and v_note is null then
    raise exception 'Tell the team what to change' using errcode = '22023';
  end if;

  perform set_config('nuuke.reviewing', '1', true);
  update public.project_files
     set review_status = p_decision, review_note = v_note, reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_file
  returning * into v_file;
  perform set_config('nuuke.reviewing', '', true);

  v_words := case p_decision when 'approved' then 'Approved: ' when 'rejected' then 'Not usable: ' else 'Changes asked: ' end;
  if v_note is not null then
    insert into public.file_comments (file_id, author_id, body) values (p_file, auth.uid(), v_words || v_note);
  end if;

  v_link := '/projects/' || v_file.project_id || '/files/' || v_file.id;
  perform public.log_project(v_file.project_id, 'review',
    public.actor_name() || case p_decision when 'approved' then ' approved “' when 'rejected' then ' marked not usable “' else ' asked for changes to “' end
    || v_file.title || '”', v_link, true);
  -- One alert per reviewing session, not one per clip; the details are on the project and the maker's Today page.
  perform public.notify_project_quiet(v_file.project_id, 'team', 'review_done',
    public.actor_name() || ' is reviewing ' || public.project_name(v_file.project_id),
    case p_decision when 'approved' then 'Approved ✓ ' when 'rejected' then 'Not usable: ' else 'Changes asked: ' end || v_file.title
      || coalesce(' — ' || left(v_note, 120), '') || '. More on the project as they go.',
    '/projects/' || v_file.project_id || '/files',
    case when p_decision = 'approved' then 'success' else 'warning' end, jsonb_build_object('file_id', v_file.id), interval '20 minutes');
  return v_file;
end
$$;

-- No full stop in the middle of a title.
create or replace function public.game_leave(p_game_id bigint)
returns public.games
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_game public.games;
  v_me public.game_players;
  v_left uuid[];
  v_next uuid;
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found';
  end if;
  select * into v_me from public.game_players where game_id = p_game_id and user_id = v_uid;
  if not found or v_me.status not in ('invited', 'joined') then
    raise exception 'You''re not in this game';
  end if;
  if v_game.status in ('finished', 'cancelled') then
    return v_game;
  end if;

  if v_game.status = 'waiting' then
    if v_uid = v_game.host_id then
      update public.games set status = 'cancelled', finished_at = now(), updated_at = now(), version = version + 1
       where id = p_game_id returning * into v_game;
      return v_game;
    end if;
    if v_me.status = 'invited' then
      return public.game_respond(p_game_id, false);
    end if;
    -- joined a Ludo lobby, then changed their mind
    update public.game_players set status = 'left', responded_at = now() where game_id = p_game_id and user_id = v_uid;
    update public.games set version = version + 1, updated_at = now() where id = p_game_id returning * into v_game;
    return v_game;
  end if;

  update public.game_players set status = 'left', responded_at = now() where game_id = p_game_id and user_id = v_uid;
  select array_agg(user_id order by seat) into v_left from public.game_players where game_id = p_game_id and status = 'joined';
  if coalesce(array_length(v_left, 1), 0) <= 1 then
    update public.games
       set status = 'finished', result = 'resigned', winner_id = v_left[1], turn_user = null, last_roll = null,
           finished_at = now(), updated_at = now(), version = version + 1
     where id = p_game_id returning * into v_game;
    if v_left[1] is not null then
      perform public.notify(v_left[1], 'game.over', format('%s resigned: you won %s!', public.first_name(v_uid), public.game_label(v_game.kind)),
        null, '/games?game=' || p_game_id, 'celebrate', jsonb_build_object('game_id', p_game_id));
    end if;
  else
    -- Ludo carries on without them; if it was their turn, it passes to the next seat
    if v_game.turn_user = v_uid then
      select user_id into v_next from public.game_players
       where game_id = p_game_id and status = 'joined'
       order by (seat - v_me.seat + 4) % 4
       limit 1;
      update public.games set turn_user = v_next, last_roll = null, version = version + 1, updated_at = now()
       where id = p_game_id returning * into v_game;
    else
      update public.games set version = version + 1, updated_at = now() where id = p_game_id returning * into v_game;
    end if;
  end if;
  return v_game;
end
$$;

-- The lead in the title, the address in the body.
create or replace function public.capture_lead_email(p_lead bigint, p_email text)
returns public.leads
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_lead public.leads;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_rep text;
  v_isaiah uuid;
begin
  if v_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$' then
    raise exception 'That email doesn''t look right' using errcode = '22023';
  end if;
  select * into v_lead from public.leads where id = p_lead for update;
  if not found then
    raise exception 'That lead no longer exists';
  end if;
  if v_lead.assigned_to is distinct from v_uid and not public.is_admin() then
    raise exception 'That lead is not assigned to you' using errcode = '42501';
  end if;

  -- Work email first; if that's already a different address, it goes in personal email.
  if v_lead.work_email is null or btrim(v_lead.work_email) = '' then
    update public.leads set work_email = v_email where id = p_lead returning * into v_lead;
  elsif lower(btrim(v_lead.work_email)) <> v_email and lower(btrim(coalesce(v_lead.personal_email, ''))) <> v_email then
    update public.leads set personal_email = v_email where id = p_lead returning * into v_lead;
  end if;

  insert into public.lead_attempts (lead_id, rep_id, action, outcome, comment, work_date)
  values (p_lead, v_uid, 'note', 'interested', 'Email captured on call: ' || v_email, public.resolve_work_date(v_uid, now()));

  select full_name into v_rep from public.profiles where id = v_uid;
  select id into v_isaiah from public.profiles where full_name = 'Isaiah Remi' and is_active order by created_at limit 1;
  if v_isaiah is not null then
    perform public.notify(v_isaiah, 'email_captured',
      format('%s got an email for %s', coalesce(v_rep, 'A rep'), coalesce(nullif(btrim(v_lead.name), ''), 'a lead')),
      v_email, null, 'success', jsonb_build_object('lead_id', p_lead, 'email', v_email, 'rep_id', v_uid));
  end if;
  return v_lead;
end $$;

-- Merging chat alerts: a mention only into a mention and a message only into a message, and the phone
-- gets the latest message again (at most once a minute) instead of keeping the first one.
create or replace function public.chat_notify(
  p_user uuid, p_conv text, p_kind text, p_title text, p_body text, p_link text, p_tone text, p_mention boolean
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id bigint;
  v_pushed timestamptz;
  v_again boolean;
begin
  -- A mention merges only into a mention row and a plain message only into a plain one, so a later
  -- message can't overwrite "mentioned you".
  select n.id, coalesce((n.data->>'pushed_at')::timestamptz, n.created_at) into v_id, v_pushed from public.notifications n
   where n.user_id = p_user and n.read_at is null and n.data->>'conv' = p_conv
     and (n.kind = 'chat_mention') = coalesce(p_mention, false)
     and n.created_at > now() - case when p_mention then interval '30 seconds' else interval '3 minutes' end
   order by n.id desc limit 1;
  if v_id is not null then
    -- The phone gets the latest message again at most once a minute; it replaces the earlier banner.
    v_again := v_pushed < now() - interval '1 minute';
    update public.notifications
       set title = p_title, body = p_body,
           data = data || jsonb_build_object('count', coalesce((data->>'count')::int, 1) + 1)
                       || case when v_again then jsonb_build_object('pushed_at', now()) else '{}'::jsonb end
     where id = v_id;
    if v_again then
      perform public.notification_repush(v_id, p_user);
    end if;
  else
    perform public.notify(p_user, p_kind, p_title, p_body, p_link, p_tone, jsonb_build_object('conv', p_conv, 'count', 1));
  end if;
end
$$;

-- A fellow client's message isn't "from NUUKE"; a reply says "replied to you".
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
  v_reply boolean;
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
    v_reply := v_mention and not r.id = any (new.mentions);
    continue when r.notify = 'none';
    continue when not v_mention and (r.notify = 'mentions' or coalesce(r.muted_until > now(), false));
    perform public.chat_notify(r.id, v_conv,
      case when v_mention then 'chat_mention' when new.channel = 'team' then 'team_chat'
           when v_author.role = 'client' then 'client_message' else 'team_message' end,
      case when r.role = 'client' and v_author.role = 'client' then v_first || ' · ' || v_project
           when r.role = 'client' then v_first || ' from NUUKE'
           when v_mention then v_first || case when v_reply then ' replied to you · ' else ' mentioned you · ' end
                || v_project || case when new.channel = 'team' then ' (team)' else '' end
           else v_project || case when new.channel = 'team' then ' · Team' else '' end end,
      case when r.role = 'client' then v_preview else v_first || ': ' || v_preview end,
      v_link,
      case when v_mention or (v_author.role = 'client' and r.role <> 'client') then 'warning' else 'info' end,
      v_mention);
  end loop;
  return new;
end
$$;

/* ------------------------------------------------------------- 7. one unlock (N27) */

create or replace function public.check_agent_unlocks()
returns text[]
language plpgsql security definer set search_path = public
as $$
declare
  r record;
begin
  if auth.uid() is null then return '{}'; end if;
  for r in
    select * from public.agent_progress(auth.uid()) ap
     where not ap.unlocked and ap.progress >= ap.threshold
  loop
    insert into public.agent_unlocks (profile_id, item_key) values (auth.uid(), r.item_key)
    on conflict do nothing;
    -- Two calls at once both see it locked; only the one whose insert went in says so.
    if found then
      perform public.notify(auth.uid(), 'agent.unlock', format('Unlocked: %s', r.label),
        format('%s. Dress your agent up in it from the wardrobe.', r.hint), '/me/agent', 'celebrate',
        jsonb_build_object('item_key', r.item_key));
    end if;
  end loop;
  return coalesce((select array_agg(item_key) from public.agent_unlocks where profile_id = auth.uid()), '{}');
end
$$;

/* ---------------------------------------------- 7. copy that promises the right thing (N28) */

-- Marketing projects have no Board, and the reminder goes to whoever has each task.
create or replace function public.import_project_plan(p_project bigint, p_plan jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_project public.projects;
  v_phases int := 0;
  v_tasks int := 0;
  v_events int := 0;
  v_skipped int := 0;
  v_total int := jsonb_array_length(coalesce(p_plan -> 'tasks', '[]'::jsonb));
  v_today date := public.local_today();
  v_rhythm text := nullif(btrim(p_plan ->> 'rhythm'), '');
begin
  select * into v_project from public.projects where id = p_project;
  if not found then
    raise exception 'That project no longer exists';
  end if;
  -- The project team, an admin, or the SQL editor (no signed-in user).
  if auth.uid() is not null and not public.can_work_project(p_project) then
    raise exception 'Only the project team can import a plan' using errcode = '42501';
  end if;
  perform set_config('nuuke.bulk', 'on', true);

  insert into public.sprints (project_id, name, goal, starts_on, ends_on, status)
  select p_project, btrim(x.name), nullif(btrim(x.goal), ''), x.starts_on, greatest(x.ends_on, x.starts_on), 'planned'
    from jsonb_to_recordset(coalesce(p_plan -> 'phases', '[]'::jsonb)) as x (name text, goal text, starts_on date, ends_on date)
   where coalesce(btrim(x.name), '') <> '' and x.starts_on is not null
     and not exists (select 1 from public.sprints s where s.project_id = p_project and lower(s.name) = lower(btrim(x.name)));
  get diagnostics v_phases = row_count;

  insert into public.tasks (project_id, sprint_id, title, description, deliverable, owner_label, side, due_on,
                            priority, status, labels, client_visible, position)
  select p_project,
         (select s.id from public.sprints s where s.project_id = p_project and lower(s.name) = lower(btrim(x.phase)) limit 1),
         left(btrim(x.title), 200), nullif(btrim(x.description), ''), left(nullif(btrim(x.deliverable), ''), 300),
         left(nullif(btrim(x.owner_label), ''), 80),
         case when x.side in ('team', 'client', 'both') then x.side else 'team' end,
         x.due_on,
         case when x.priority in ('low', 'medium', 'high', 'urgent') then x.priority else 'medium' end,
         case when x.status in ('backlog', 'todo', 'in_progress', 'review', 'done') then x.status else 'todo' end,
         coalesce(x.labels, '{}'), coalesce(x.client_visible, true),
         coalesce(extract(epoch from x.due_on::timestamp), extract(epoch from now())) + x.n
    from (select y.*, row_number() over () as n
            from jsonb_to_recordset(coalesce(p_plan -> 'tasks', '[]'::jsonb)) as y (
              title text, description text, deliverable text, owner_label text, side text, due_on date,
              phase text, priority text, status text, labels text[], client_visible boolean)) x
   where coalesce(btrim(x.title), '') <> ''
     and not exists (select 1 from public.tasks t
                      where t.project_id = p_project and lower(t.title) = lower(left(btrim(x.title), 200))
                        and t.due_on is not distinct from x.due_on);
  get diagnostics v_tasks = row_count;
  v_skipped := v_total - v_tasks;

  insert into public.project_events (project_id, title, kind, starts_at, ends_at, all_day, notes, client_visible)
  select p_project, btrim(x.title),
         case when x.kind in ('meeting', 'milestone', 'deadline', 'launch', 'other') then x.kind else 'other' end,
         (x.starts_on::timestamp + interval '12 hours') at time zone 'UTC',
         case when x.ends_on > x.starts_on then (x.ends_on::timestamp + interval '12 hours') at time zone 'UTC' end,
         true, nullif(btrim(x.notes), ''), coalesce(x.client_visible, true)
    from jsonb_to_recordset(coalesce(p_plan -> 'events', '[]'::jsonb)) as x (title text, kind text, starts_on date, ends_on date, notes text, client_visible boolean)
   where coalesce(btrim(x.title), '') <> '' and x.starts_on is not null
     and not exists (select 1 from public.project_events e
                      where e.project_id = p_project and lower(e.title) = lower(btrim(x.title))
                        and (e.starts_at at time zone 'UTC')::date = x.starts_on);
  get diagnostics v_events = row_count;

  update public.projects
     set starts_on = coalesce(starts_on, (p_plan ->> 'start')::date),
         due_on = coalesce(due_on, (p_plan ->> 'end')::date),
         description = case when v_rhythm is null or coalesce(description, '') ilike '%' || left(v_rhythm, 40) || '%' then description
                            else concat_ws(E'\n\n', nullif(description, ''), v_rhythm) end
   where id = p_project;

  -- The phase that covers today starts now.
  if not exists (select 1 from public.sprints where project_id = p_project and status = 'active') then
    update public.sprints set status = 'active'
     where id = (select id from public.sprints where project_id = p_project and status = 'planned'
                    and starts_on <= v_today and ends_on >= v_today order by starts_on limit 1);
  end if;

  perform set_config('nuuke.bulk', 'off', true);
  if v_tasks + v_events + v_phases > 0 then
    perform public.log_project(p_project, 'plan',
      public.actor_name() || ' added the plan: ' || v_tasks || ' tasks' || case when v_phases > 0 then ' in ' || v_phases || ' phases' else '' end,
      '/projects/' || p_project || '/calendar', true);
    perform public.notify_project(p_project, 'team_admins', 'project_plan', 'The plan is on the calendar: ' || v_project.name,
      case when v_tasks = 1 then '1 task is' else v_tasks || ' tasks are' end
        || ' on the calendar. Whoever has each one is reminded the day before it''s due.',
      '/projects/' || p_project || '/calendar', 'info');
    perform public.notify_project(p_project, 'clients', 'project_plan', 'Your plan is on the calendar',
      'Every step, who does it and what it delivers. You''ll get a reminder before each of yours.',
      '/projects/' || p_project || '/calendar', 'celebrate');
  end if;

  return jsonb_build_object('phases', v_phases, 'tasks', v_tasks, 'skipped', v_skipped, 'events', v_events);
end
$$;

/* --------------------------------------------------- 7. the checklist's activity link */

-- The activity line opens the checklist's first task, on the Board or (Marketing) the Calendar.
create or replace function public.add_checklist(p_project bigint, p_key text, p_start date default null)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_start date := coalesce(p_start, (now() at time zone 'Asia/Karachi')::date);
  v_items jsonb;
  v_label text;
  v_lead uuid := (select profile_id from public.project_members where project_id = p_project and is_lead order by added_at limit 1);
  r jsonb;
  n int := 0;
  v_first bigint;
  v_id bigint;
begin
  if not public.can_work_project(p_project) then raise exception 'Not your project' using errcode = '42501'; end if;
  v_label := case p_key when 'meta_ads' then 'Meta ads setup' when 'meta_profile' then 'Profile setup' when 'monthly_ads' then 'Monthly ads' else null end;
  v_items := case p_key
    when 'meta_ads' then '[
      ["Give us admin access to your Meta Business Suite (send the details in Chat)", 0, "client"],
      ["Create or connect the ad account, add a payment method", 1, "lead"],
      ["Install the Meta Pixel and Conversions API on their site", 2, "maker"],
      ["Build the audiences: lookalike, website visitors, engagers", 3, "maker"],
      ["Write 3 ad versions (hook, copy, call to action)", 3, "maker"],
      ["Make the ad creatives from the best clips", 4, "maker"],
      ["Approve your ads", 5, "client"],
      ["Launch the campaign", 6, "lead"],
      ["First check: cost per result, pause what is not working", 9, "lead"]]'::jsonb
    when 'meta_profile' then '[
      ["Give us admin access to your Facebook and Instagram (send the details in Chat)", 0, "client"],
      ["Profile picture, cover and highlight covers", 1, "maker"],
      ["Bio, links, contact buttons and category", 1, "maker"],
      ["Connect Instagram to the Facebook page and Business Suite", 2, "lead"],
      ["First 9 posts planned so the grid looks finished", 3, "maker"],
      ["Approve your new profile", 4, "client"]]'::jsonb
    when 'monthly_ads' then '[
      ["Pull last month''s ad results", 0, "lead"],
      ["Send the client a one-page report", 1, "lead"],
      ["New creatives for the next month", 3, "maker"],
      ["Refresh audiences and budget", 4, "lead"]]'::jsonb
    else null end;
  if v_items is null then raise exception 'Unknown checklist' using errcode = '22023'; end if;
  perform set_config('nuuke.bulk', 'on', true);
  for r in select * from jsonb_array_elements(v_items) loop
    insert into public.tasks (project_id, title, status, priority, assignee_id, due_on, labels, client_visible, side)
    values (p_project, r->>0, 'todo', 'medium',
            case r->>2 when 'maker' then coalesce(public.clip_maker(), v_lead) when 'lead' then coalesce(v_lead, public.clip_maker()) else null end,
            v_start + (r->>1)::int, array[lower(replace(v_label, ' ', '-'))] || case when r->>2 = 'client' then array['client'] else '{}'::text[] end, true,
            case when r->>2 = 'client' then 'client' else 'team' end)
    returning id into v_id;
    v_first := coalesce(v_first, v_id);
    n := n + 1;
  end loop;
  perform set_config('nuuke.bulk', '', true);
  perform public.log_project(p_project, 'plan', public.actor_name() || ' added the ' || v_label || ' checklist', public.project_task_link(p_project, v_first), true);
  perform public.notify(u, 'task_assigned', v_label || ': ' || public.project_name(p_project),
    'New checklist tasks for you. They show on your Today page.', '/today', 'info', jsonb_build_object('project_id', p_project))
    from (select distinct assignee_id u from public.tasks where project_id = p_project and labels && array[lower(replace(v_label, ' ', '-'))]
           and assignee_id is not null and assignee_id is distinct from auth.uid()) x;
  return n;
end
$$;
