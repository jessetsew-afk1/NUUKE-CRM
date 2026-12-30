-- A prospect who signs becomes a project with the same people as the WhatsApp groups had: the
-- project manager who made their sample (as lead), the closer who won it, and whoever pressed the
-- button. Admins see every project anyway. The closer can start it too, and the project gets its
-- department from the sample (books, build or marketing).
create or replace function public.start_client_project(p_lead bigint, p_name text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  l public.email_leads;
  v_project bigint;
  v_lead uuid;
  v_files int;
  v_kind text;
begin
  if not (public.works_samples() or public.closes_lead(p_lead)) then
    raise exception 'Only the team or the closer can do this' using errcode = '42501';
  end if;
  select * into l from public.email_leads where id = p_lead;
  if l.id is null then raise exception 'Prospect not found' using errcode = 'P0002'; end if;
  -- Once only: a second tap opens the same project.
  if l.notes ~ 'Project: /projects/\d+' then
    return substring(l.notes from 'Project: /projects/(\d+)')::bigint;
  end if;
  v_lead := coalesce(l.taken_by, public.clip_maker());
  v_kind := nullif(l.department, '');
  insert into public.projects (name, client_name, service, description, status, starts_on, kinds)
  values (coalesce(nullif(btrim(p_name), ''), nullif(btrim(l.business), ''), nullif(btrim(l.name), ''), l.email),
          coalesce(nullif(btrim(l.business), ''), nullif(btrim(l.name), '')),
          case l.pod when 'expert-clips' then 'Expert clips' when 'social-growth' then 'Social growth' when 'ebooks' then 'Books'
            else initcap(replace(l.pod, '-', ' ')) end,
          'From the cold email (' || l.email || '). Said yes to the free sample, then signed.',
          'active', (now() at time zone 'Asia/Karachi')::date,
          case when v_kind in ('build', 'marketing', 'books') then array[v_kind] else '{}'::text[] end)
  returning id into v_project;
  insert into public.project_members (project_id, profile_id, is_lead)
  select v_project, u, u = v_lead
    from unnest(array[v_lead, l.closer_id, public.clip_reviewer(), auth.uid()]) u
   where u is not null
  on conflict do nothing;
  select count(*) into v_files from public.clips where email_lead_id = l.id and status = 'approved';
  insert into public.project_messages (project_id, author_id, body, channel)
  values (v_project, coalesce(auth.uid(), v_lead),
          'New client 🎉 ' || coalesce(nullif(l.name, ''), l.email) || ' (' || l.email || ') signed after the free sample'
          || case when v_files > 0 then ' (' || v_files || ' approved sample files on their prospect card)' else '' end
          || '. Next: plan the first month on the Overview, then invite the client from Team & access.', 'team');
  update public.email_leads
     set stage = 'won', stage_at = now(), updated_at = now(),
         notes = btrim(coalesce(notes, '') || E'\nProject: /projects/' || v_project)
   where id = l.id;
  return v_project;
end
$$;
revoke all on function public.start_client_project(bigint, text) from public, anon;
grant execute on function public.start_client_project(bigint, text) to authenticated;
