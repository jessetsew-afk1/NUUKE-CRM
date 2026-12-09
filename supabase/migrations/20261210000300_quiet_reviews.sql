-- Reviews in batches, alerts in ones: when Ashar uploads 10 clips the client gets one alert, when the
-- client swipes through 10 the team gets one, and the client's alert opens their home (the swipe review).

-- Like notify_project, but skips anyone who already got this kind of alert for this project recently.
create or replace function public.notify_project_quiet(
  p_project bigint, p_who text, p_kind text, p_title text, p_body text, p_link text, p_tone text, p_data jsonb, p_quiet interval
) returns void
language sql security definer set search_path = public
as $$
  insert into public.notifications (user_id, kind, title, body, link, tone, data)
  select id, p_kind, p_title, p_body, p_link, p_tone, coalesce(p_data, '{}'::jsonb) || jsonb_build_object('project_id', p_project)
    from (
      select pr.id
        from public.project_members pm
        join public.profiles pr on pr.id = pm.profile_id
       where pm.project_id = p_project and pr.is_active
         and ((p_who = 'clients' and pr.role = 'client') or (p_who in ('team', 'team_admins') and pr.role <> 'client'))
      union
      select pr.id from public.profiles pr where p_who = 'team_admins' and pr.role = 'admin' and pr.is_active
    ) people
   where id is distinct from auth.uid()
     and not exists (select 1 from public.notifications n where n.user_id = people.id and n.kind = p_kind
                       and n.data->>'project_id' = p_project::text and n.created_at > now() - p_quiet)
$$;
revoke all on function public.notify_project_quiet(bigint, text, text, text, text, text, text, jsonb, interval) from public, anon, authenticated;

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
        '/projects/' || new.project_id, 'danger', jsonb_build_object('file_id', new.id), interval '30 minutes');
    else
      perform public.notify_project(new.project_id, 'clients', 'review_requested', 'Review now: ' || v_label,
        public.actor_name() || ' shared this for your review on ' || public.project_name(new.project_id) || '.',
        v_link, 'danger', jsonb_build_object('file_id', new.id, 'project_id', new.project_id));
    end if;
  elsif tg_op = 'UPDATE' and new.client_visible and not old.client_visible and new.review_status = 'none' then
    perform public.log_project(new.project_id, 'file', public.actor_name() || ' shared “' || v_label || '”', v_link, true);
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
  -- One alert per reviewing session, not one per clip; the details are on the project and the maker's Today page.
  perform public.notify_project_quiet(v_file.project_id, 'team', 'review_done',
    public.actor_name() || ' is reviewing ' || public.project_name(v_file.project_id),
    case p_decision when 'approved' then 'Approved ✓ ' when 'rejected' then 'Not usable: ' else 'Changes: ' end || v_file.title
      || coalesce(' — ' || left(v_note, 120), '') || '. More on the project as they go.',
    '/projects/' || v_file.project_id || '/files',
    case when p_decision = 'approved' then 'success' else 'warning' end, jsonb_build_object('file_id', v_file.id), interval '20 minutes');
  return v_file;
end
$$;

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
    select count(*) into v_open from public.project_files f
     where f.task_id = v_task.id and f.id <> new.id and f.review_status in ('pending', 'changes_requested')
       and f.version = (select max(version) from public.project_files g where g.group_id = f.group_id);
    if v_open = 0 and v_task.status <> 'done' then
      update public.tasks set status = 'done', completed_at = now(), updated_at = now() where id = v_task.id;
    end if;
  elsif new.review_status in ('changes_requested', 'rejected') then
    update public.tasks set status = 'in_progress', completed_at = null, updated_at = now() where id = v_task.id;
    -- One alert to the maker per batch of notes; every note is on their Today page.
    if v_task.assignee_id is not null and not exists (
         select 1 from public.notifications n where n.user_id = v_task.assignee_id and n.kind = 'task_changes'
            and n.data->>'project_id' = v_task.project_id::text and n.created_at > now() - interval '15 minutes') then
      perform public.notify(v_task.assignee_id, 'task_changes',
        'Changes asked: ' || public.project_name(v_task.project_id),
        v_task.title || ': ' || coalesce(new.review_note, case when new.review_status = 'rejected' then 'not usable' else 'see the note' end)
          || '. Any others are on your Today page.',
        '/today', 'warning', jsonb_build_object('task_id', v_task.id, 'file_id', new.id, 'project_id', v_task.project_id));
    end if;
  end if;
  return new;
end
$$;
