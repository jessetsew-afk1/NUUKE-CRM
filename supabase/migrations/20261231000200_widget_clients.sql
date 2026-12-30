-- The iPhone widget for everyone, not only the people who make samples. Clients get the clips
-- waiting for their review, what the team needs from them and their project's name; the rest
-- of the numbers stay as they were.
create or replace function public.widget_numbers(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p public.profiles;
  v_works boolean;
  v_next public.email_leads;
  v_meet public.email_leads;
  v_open int := 0;
  v_mine int := 0;
  v_late int := 0;
  v_yes int := 0;
  v_book int := 0;
  v_reviews int := 0;
  v_todo int := 0;
  v_project text;
begin
  select * into p from public.profiles where id = p_user and is_active;
  if p.id is null then return null; end if;
  v_works := p.role in ('admin', 'production') or p.is_sales_lead or p.is_project_manager;
  if v_works then
    select count(*), count(*) filter (where taken_by = p_user), count(*) filter (where due_at < now())
      into v_open, v_mine, v_late
      from public.email_leads
     where stage in ('yes_1', 'ready_to_build', 'building') and send_after is null
       and coalesce(yes_at, stage_at) > now() - interval '48 hours';
    select * into v_next from public.email_leads
     where stage in ('yes_1', 'ready_to_build', 'building') and send_after is null
       and coalesce(yes_at, stage_at) > now() - interval '48 hours' and (taken_by is null or taken_by = p_user)
     order by (taken_by = p_user) desc nulls last, due_at limit 1;
    select count(*) into v_yes from public.email_leads
     where (yes_at at time zone 'Asia/Karachi')::date = (now() at time zone 'Asia/Karachi')::date;
    select count(*) into v_book from public.email_leads where stage = 'meeting_requested';
  end if;
  if p.role = 'client' then
    -- The newest version of each piece that is waiting on them.
    select count(*) into v_reviews
      from public.project_files f
      join public.project_members m on m.project_id = f.project_id and m.profile_id = p_user
      join public.projects pr on pr.id = f.project_id and pr.archived_at is null
     where f.review_status = 'pending' and f.client_visible and not coalesce(f.from_client, false)
       and not exists (select 1 from public.project_files n
                        where coalesce(n.group_id, n.id) = coalesce(f.group_id, f.id) and n.version > f.version);
    select count(*) into v_todo
      from public.tasks t
      join public.project_members m on m.project_id = t.project_id and m.profile_id = p_user
      join public.projects pr on pr.id = t.project_id and pr.archived_at is null
     where t.client_visible and t.status <> 'done' and t.side in ('client', 'both');
    select pr.name into v_project
      from public.projects pr join public.project_members m on m.project_id = pr.id and m.profile_id = p_user
     where pr.archived_at is null order by pr.created_at desc limit 1;
  end if;
  select * into v_meet from public.email_leads
   where closer_id = p_user and stage = 'booked' and meeting_time > now() - interval '30 minutes'
   order by meeting_time limit 1;
  return jsonb_build_object(
    'name', split_part(p.full_name, ' ', 1), 'role', p.role, 'works_samples', v_works,
    'open', v_open, 'mine', v_mine, 'late', v_late, 'yes_today', v_yes, 'to_book', v_book,
    'reviews', v_reviews, 'todo', v_todo, 'project', v_project,
    'next', case when v_next.id is null then null else jsonb_build_object(
      'id', v_next.id, 'who', public.lead_label(v_next), 'what', public.sample_what(v_next), 'due_at', v_next.due_at,
      'yes_at', coalesce(v_next.yes_at, v_next.stage_at), 'mine', coalesce(v_next.taken_by = p_user, false),
      'priority', case when v_next.stage = 'ready_to_build' or btrim(v_next.answers) <> '' then 1 else 2 end) end,
    'meeting', case when v_meet.id is null then null else jsonb_build_object(
      'id', v_meet.id, 'who', public.lead_label(v_meet), 'starts_at', v_meet.meeting_time, 'tz', v_meet.meeting_tz) end);
end $$;
revoke all on function public.widget_numbers(uuid) from public, anon, authenticated;
