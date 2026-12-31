-- Two small additions for the phone screens of Outreach & samples. Additive: two new functions, no table changes.
--
--  1. unassign_meeting: the Undo on "Given to David" (Meetings to book). Within the few seconds the toast shows,
--     the meeting goes, the card waits for a closer again and the engine's confirmation email (still pending)
--     is withdrawn. The app sends the Google invite only after the Undo has gone, so nothing reached the prospect.
--  2. setup_won_project: the closer who just won a prospect picks the project's departments and services on the
--     "New project" screen (projects can otherwise only be edited by admins and project managers).

/* ------------------------------------------------------------- take a meeting back (Undo) */
create or replace function public.unassign_meeting(p_lead bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.email_leads;
  m public.meetings;
begin
  if not public.is_admin() then raise exception 'Only admins hand out meetings' using errcode = '42501'; end if;
  select * into l from public.email_leads where id = p_lead for update;
  if not found then raise exception 'Prospect not found'; end if;
  if l.stage <> 'booked' or l.meeting_id is null then raise exception 'Nothing to undo: it is not booked'; end if;
  select * into m from public.meetings where id = l.meeting_id for update;
  if found and m.google_event_id is not null then
    raise exception 'Too late to undo: the calendar invite has gone. Change it on Meetings.';
  end if;
  if exists (select 1 from public.email_actions a
              where a.outbox_id = 'meeting:' || l.id and a.action = 'confirm_meeting' and a.done_at is not null
                and a.created_at >= coalesce(m.created_at, l.stage_at) - interval '1 minute') then
    raise exception 'Too late to undo: the confirmation email has gone. Change it on Meetings.';
  end if;

  delete from public.email_actions where outbox_id = 'meeting:' || l.id and action = 'confirm_meeting' and done_at is null;
  if m.id is not null then
    -- The closer's "New meeting" alert goes too: the meeting it points to no longer exists.
    delete from public.notifications where user_id = m.owner_id and kind = 'meetings.assigned' and data ->> 'meeting_id' = m.id::text;
    delete from public.meetings where id = m.id;
  end if;
  update public.email_leads set stage = 'meeting_requested', stage_at = now(), closer_id = null, meeting_id = null, updated_at = now()
   where id = p_lead;
  insert into public.lead_chat (email_lead_id, kind, body)
  values (p_lead, 'event', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'An admin')
    || ' took the meeting back: waiting for a closer again');
end $$;
revoke all on function public.unassign_meeting(bigint) from public, anon;
grant execute on function public.unassign_meeting(bigint) to authenticated;

/* ---------------------------------------------------- the won project's departments (closer) */
-- Same columns the project editor saves (kinds, services, prelaunch; the service line only if it was empty).
create or replace function public.setup_won_project(p_project bigint, p_kinds text[], p_services text[], p_prelaunch boolean, p_service text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_kinds text[] := coalesce(p_kinds, '{}');
begin
  if not (public.is_admin() or public.is_project_manager() or exists (
            select 1 from public.email_leads l
             where l.closer_id = auth.uid() and l.stage = 'won' and l.notes ~ ('Project: /projects/' || p_project || '(\D|$)'))) then
    raise exception 'Only the closer who won it, a project manager or an admin can set it up' using errcode = '42501';
  end if;
  update public.projects
     set kinds = v_kinds, services = coalesce(p_services, '{}'),
         prelaunch = coalesce(p_prelaunch, false) and not ('marketing' = any (v_kinds)),
         service = coalesce(nullif(btrim(service), ''), nullif(btrim(p_service), '')),
         updated_at = now()
   where id = p_project;
  if not found then raise exception 'Project not found'; end if;
end $$;
revoke all on function public.setup_won_project(bigint, text[], text[], boolean, text) from public, anon;
grant execute on function public.setup_won_project(bigint, text[], text[], boolean, text) to authenticated;
