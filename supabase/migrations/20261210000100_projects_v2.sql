-- Projects, made simple for the people in them:
--  1. Every project has two chats: the client chat, and a team-only chat the client never sees.
--  2. A deliverable can be "not usable" as well as approved or "changes".
--  3. Uploads hang off a task: sending one for review moves the task to Review, the client's answer
--     moves it to Done or back to the maker with their note.
--  4. One tap plans a month of clips (tasks + posting calendar); ready-made checklists for Meta work.
--  5. A prospect who said yes and won becomes a project in one tap.

/* ------------------------------------------------------------------- 1. two chats per project */
alter table public.project_messages add column if not exists channel text not null default 'client';
alter table public.project_messages drop constraint if exists project_messages_channel_check;
alter table public.project_messages add constraint project_messages_channel_check check (channel in ('client', 'team'));
create index if not exists project_messages_channel on public.project_messages (project_id, channel, created_at desc);

drop policy if exists project_messages_read on public.project_messages;
create policy project_messages_read on public.project_messages for select to authenticated
  using (public.can_see_project(project_id) and (channel = 'client' or public.can_work_project(project_id)));
drop policy if exists project_messages_insert on public.project_messages;
create policy project_messages_insert on public.project_messages for insert to authenticated
  with check (author_id = auth.uid() and public.can_see_project(project_id) and (channel = 'client' or public.can_work_project(project_id)));

alter table public.project_reads add column if not exists team_seen_at timestamptz not null default now();

create or replace function public.on_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_client boolean := (select role = 'client' from public.profiles where id = new.author_id);
  v_link text := '/projects/' || new.project_id || '/messages' || case when new.channel = 'team' then '?chat=team' else '' end;
begin
  if new.channel = 'team' then
    perform public.notify_project(new.project_id, 'team', 'team_chat',
      split_part(public.actor_name(), ' ', 1) || ' · ' || public.project_name(new.project_id) || ' (team)', left(new.body, 160), v_link, 'info');
    insert into public.project_reads (profile_id, project_id, team_seen_at)
    values (new.author_id, new.project_id, new.created_at)
    on conflict (profile_id, project_id) do update set team_seen_at = excluded.team_seen_at;
    return new;
  end if;
  if v_client then
    perform public.notify_project(new.project_id, 'team_admins', 'client_message',
      public.actor_name() || ' · ' || public.project_name(new.project_id), left(new.body, 160), v_link, 'warning');
  else
    perform public.notify_project(new.project_id, 'clients', 'team_message',
      public.actor_name() || ' from NUUKE', left(new.body, 160), v_link, 'info');
  end if;
  insert into public.project_reads (profile_id, project_id, messages_seen_at)
  values (new.author_id, new.project_id, new.created_at)
  on conflict (profile_id, project_id) do update set messages_seen_at = excluded.messages_seen_at;
  return new;
end
$$;

drop function if exists public.mark_project_read(bigint);
create or replace function public.mark_project_read(p_project bigint, p_channel text default 'client')
returns void
language sql security definer set search_path = public
as $$
  insert into public.project_reads (profile_id, project_id, messages_seen_at, team_seen_at)
  select auth.uid(), p_project,
         case when p_channel = 'team' then '-infinity'::timestamptz else now() end,
         case when p_channel = 'team' then now() else '-infinity'::timestamptz end
   where public.can_see_project(p_project) and (p_channel = 'client' or public.can_work_project(p_project))
  on conflict (profile_id, project_id) do update
    set messages_seen_at = case when p_channel = 'team' then project_reads.messages_seen_at else now() end,
        team_seen_at = case when p_channel = 'team' then now() else project_reads.team_seen_at end
$$;
revoke execute on function public.mark_project_read(bigint, text) from public, anon;
grant execute on function public.mark_project_read(bigint, text) to authenticated;

-- Unread per project for the person asking: `unread` is both chats they can see, `team_unread` the team chat alone.
drop function if exists public.project_unread();
create or replace function public.project_unread()
returns table (project_id bigint, unread bigint, last_at timestamptz, team_unread bigint)
language sql stable security definer set search_path = public
as $$
  select m.project_id,
         count(*) filter (where m.author_id <> auth.uid() and m.created_at >
           case when m.channel = 'team' then coalesce(r.team_seen_at, '-infinity') else coalesce(r.messages_seen_at, '-infinity') end),
         max(m.created_at),
         count(*) filter (where m.channel = 'team' and m.author_id <> auth.uid() and m.created_at > coalesce(r.team_seen_at, '-infinity'))
    from public.project_messages m
    left join public.project_reads r on r.project_id = m.project_id and r.profile_id = auth.uid()
   where public.can_see_project(m.project_id) and (m.channel = 'client' or public.can_work_project(m.project_id))
   group by m.project_id
$$;
revoke execute on function public.project_unread() from public, anon;
grant execute on function public.project_unread() to authenticated;

/* ----------------------------------------------------- 2. "not usable", and 3. uploads on tasks */
alter table public.project_files drop constraint if exists project_files_review_status_check;
alter table public.project_files add constraint project_files_review_status_check
  check (review_status in ('none', 'pending', 'approved', 'changes_requested', 'rejected'));
alter table public.project_files add column if not exists task_id bigint references public.tasks (id) on delete set null;
create index if not exists project_files_task on public.project_files (task_id) where task_id is not null;

-- The guard that stops the team approving their own work: 'rejected' is the client's call too.
create or replace function public.files_guard()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_root public.project_files;
begin
  if tg_op = 'INSERT' then
    if new.group_id is null or new.group_id = new.id then
      new.group_id := new.id;
      new.version := 1;
    else
      select * into v_root from public.project_files where id = new.group_id;
      if v_root.id is null or v_root.project_id <> new.project_id then
        raise exception 'That file belongs to another project' using errcode = '22023';
      end if;
      select coalesce(max(version), 0) + 1 into new.version from public.project_files where group_id = new.group_id;
      new.task_id := coalesce(new.task_id, v_root.task_id);
      update public.project_files set review_status = 'none'
       where group_id = new.group_id and review_status = 'pending';
    end if;
    if new.task_id is not null and not exists (select 1 from public.tasks where id = new.task_id and project_id = new.project_id) then
      raise exception 'That task belongs to another project' using errcode = '22023';
    end if;
  else
    new.project_id := old.project_id;
    new.group_id := old.group_id;
    new.version := old.version;
    if new.review_status in ('approved', 'changes_requested', 'rejected')
       and new.review_status is distinct from old.review_status
       and coalesce(current_setting('nuuke.reviewing', true), '') <> '1'
       and auth.uid() is not null and not public.is_admin() then
      raise exception 'Only the client can approve or ask for changes' using errcode = '42501';
    end if;
  end if;
  if new.review_status = 'pending' then
    new.client_visible := true;
    if tg_op = 'INSERT' or old.review_status <> 'pending' then
      new.review_requested_at := now();
      new.review_reminded_at := null;
      new.reviewed_by := null;
      new.reviewed_at := null;
      new.review_note := null;
    end if;
  end if;
  return new;
end
$$;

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

  v_words := case p_decision when 'approved' then 'Approved: ' when 'rejected' then 'Not usable: ' else 'Changes requested: ' end;
  if v_note is not null then
    insert into public.file_comments (file_id, author_id, body) values (p_file, auth.uid(), v_words || v_note);
  end if;

  v_link := '/projects/' || v_file.project_id || '/files/' || v_file.id;
  perform public.log_project(v_file.project_id, 'review',
    public.actor_name() || case p_decision when 'approved' then ' approved “' when 'rejected' then ' marked not usable “' else ' asked for changes to “' end
    || v_file.title || '”', v_link, true);
  perform public.notify_project(v_file.project_id, 'team_admins', 'review_done',
    case p_decision when 'approved' then 'Approved ✓ ' when 'rejected' then 'Not usable: ' else 'Changes requested: ' end || v_file.title,
    public.actor_name() || coalesce(' — ' || left(v_note, 140), ''), v_link,
    case when p_decision = 'approved' then 'celebrate' else 'warning' end);
  return v_file;
end
$$;

-- The task follows its deliverable: sent for review → Review; approved → Done; changes/not usable → back to the maker.
create or replace function public.project_files_task_sync()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_task public.tasks;
  v_open int;
begin
  if new.task_id is null or new.review_status is not distinct from old.review_status then return new; end if;
  select * into v_task from public.tasks where id = new.task_id;
  if v_task.id is null then return new; end if;
  if new.review_status = 'pending' and v_task.status <> 'review' then
    update public.tasks set status = 'review', updated_at = now() where id = v_task.id;
  elsif new.review_status = 'approved' then
    -- Done once nothing else on the task is still waiting or needs work.
    select count(*) into v_open from public.project_files f
     where f.task_id = v_task.id and f.id <> new.id and f.review_status in ('pending', 'changes_requested')
       and f.version = (select max(version) from public.project_files g where g.group_id = f.group_id);
    if v_open = 0 and v_task.status <> 'done' then
      update public.tasks set status = 'done', completed_at = now(), updated_at = now() where id = v_task.id;
    end if;
  elsif new.review_status in ('changes_requested', 'rejected') then
    update public.tasks set status = 'in_progress', completed_at = null, updated_at = now() where id = v_task.id;
    if v_task.assignee_id is not null then
      perform public.notify(v_task.assignee_id, 'task_changes',
        case new.review_status when 'rejected' then 'Not usable: ' else 'Changes: ' end || v_task.title,
        coalesce(new.review_note, 'The client left a note.'), '/today?task=' || v_task.id, 'warning',
        jsonb_build_object('task_id', v_task.id, 'file_id', new.id));
    end if;
  end if;
  return new;
end
$$;
drop trigger if exists project_files_task_sync on public.project_files;
create trigger project_files_task_sync after update of review_status on public.project_files
  for each row execute function public.project_files_task_sync();

-- A brand-new upload that goes straight to review moves its task too (the update trigger doesn't see inserts).
create or replace function public.project_files_task_on_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.task_id is not null and new.review_status = 'pending' then
    update public.tasks set status = 'review', updated_at = now() where id = new.task_id and status <> 'review';
  end if;
  return new;
end
$$;
drop trigger if exists project_files_task_on_insert on public.project_files;
create trigger project_files_task_on_insert after insert on public.project_files
  for each row execute function public.project_files_task_on_insert();

/* ---------------------------------------------------------------- 4. plan a month in one tap */
-- p_count clips, one every p_every days from p_start; each is a task due the day before it posts,
-- and a post on each platform on its day. Assigned to the clip maker unless someone else is given.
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
      'One a day from ' || to_char(v_start - 1, 'DD Mon') || '. They show on your Today page.', '/today', 'info', jsonb_build_object('project_id', p_project));
  end if;
  return p_count;
end
$$;
revoke all on function public.plan_clip_month(bigint, int, date, int, text[], uuid, text) from public, anon;
grant execute on function public.plan_clip_month(bigint, int, date, int, text[], uuid, text) to authenticated;

-- Ready-made checklists (title, days from start, who: maker/lead/client).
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
            case when r->>2 = 'client' then 'client' else 'team' end);
    n := n + 1;
  end loop;
  perform set_config('nuuke.bulk', '', true);
  perform public.log_project(p_project, 'plan', public.actor_name() || ' added the ' || v_label || ' checklist', '/projects/' || p_project || '/board', true);
  perform public.notify(u, 'task_assigned', v_label || ': ' || public.project_name(p_project),
    'New checklist tasks for you. They show on your Today page.', '/today', 'info', jsonb_build_object('project_id', p_project))
    from (select distinct assignee_id u from public.tasks where project_id = p_project and labels && array[lower(replace(v_label, ' ', '-'))]
           and assignee_id is not null and assignee_id is distinct from auth.uid()) x;
  return n;
end
$$;
revoke all on function public.add_checklist(bigint, text, date) from public, anon;
grant execute on function public.add_checklist(bigint, text, date) to authenticated;

/* ---------------------------------------------------------- 5. a won prospect becomes a project */
create or replace function public.start_client_project(p_lead bigint, p_name text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  l public.email_leads;
  v_project bigint;
  v_maker uuid := public.clip_maker();
  v_reviewer uuid := public.clip_reviewer();
  v_clips int;
begin
  if not public.sees_team() then raise exception 'Only admins and sales leads can do this' using errcode = '42501'; end if;
  select * into l from public.email_leads where id = p_lead;
  if l.id is null then raise exception 'Prospect not found' using errcode = 'P0002'; end if;
  -- Once only: a second tap opens the same project.
  if l.notes ~ 'Project: /projects/\d+' then
    return substring(l.notes from 'Project: /projects/(\d+)')::bigint;
  end if;
  insert into public.projects (name, client_name, service, description, status, starts_on)
  values (coalesce(nullif(btrim(p_name), ''), nullif(btrim(l.business), ''), nullif(btrim(l.name), ''), l.email),
          coalesce(nullif(btrim(l.business), ''), nullif(btrim(l.name), '')),
          case l.pod when 'expert-clips' then 'Expert clips' when 'social-growth' then 'Social growth' else initcap(replace(l.pod, '-', ' ')) end,
          'From the cold email (' || l.email || '). Said yes to the free clips, then signed.',
          'active', (now() at time zone 'Asia/Karachi')::date)
  returning id into v_project;
  insert into public.project_members (project_id, profile_id, is_lead)
  select v_project, u, u = v_maker from unnest(array[v_maker, v_reviewer, auth.uid()]) u where u is not null
  on conflict do nothing;
  select count(*) into v_clips from public.clips where email_lead_id = l.id and status = 'approved';
  insert into public.project_messages (project_id, author_id, body, channel)
  values (v_project, coalesce(auth.uid(), v_reviewer),
          'New client 🎉 ' || coalesce(nullif(l.name, ''), l.email) || ' (' || l.email || ') signed after the free clips'
          || case when v_clips > 0 then ' (' || v_clips || ' approved trial clips on their prospect card)' else '' end
          || '. Next: plan the month on the Overview, then invite the client from Team & access.', 'team');
  update public.email_leads
     set stage = 'won', stage_at = now(), updated_at = now(),
         notes = btrim(coalesce(notes, '') || E'\nProject: /projects/' || v_project)
   where id = l.id;
  return v_project;
end
$$;
revoke all on function public.start_client_project(bigint, text) from public, anon;
grant execute on function public.start_client_project(bigint, text) to authenticated;

-- Planning a month adds dozens of posts at once: the bulk switch keeps the activity feed to one line.
create or replace function public.on_post_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(current_setting('nuuke.bulk', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    perform public.log_project(new.project_id, 'post', public.actor_name() || ' planned a ' || new.platform || ' post: “' || new.title || '”',
      '/projects/' || new.project_id || '/content', new.client_visible);
  elsif new.status = 'posted' and old.status <> 'posted' then
    perform public.log_project(new.project_id, 'post_live', '“' || new.title || '” went live on ' || new.platform,
      '/projects/' || new.project_id || '/content', new.client_visible);
  end if;
  return new;
end
$$;
