-- What the iPhone widgets show, for whoever is signed in: their next sample and its clock, how
-- many are open, the next meeting from outreach, and today's yeses. One call, small answer.
create or replace function public.my_widget() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  p public.profiles;
  v_next public.email_leads;
  v_meet public.email_leads;
  v_open int := 0;
  v_mine int := 0;
  v_late int := 0;
  v_yes int := 0;
  v_book int := 0;
begin
  select * into p from public.profiles where id = me and is_active;
  if p.id is null then return null; end if;
  if public.works_samples() then
    select count(*), count(*) filter (where taken_by = me), count(*) filter (where due_at < now())
      into v_open, v_mine, v_late
      from public.email_leads
     where stage in ('yes_1', 'ready_to_build', 'building') and send_after is null
       and coalesce(yes_at, stage_at) > now() - interval '48 hours';
    select * into v_next from public.email_leads
     where stage in ('yes_1', 'ready_to_build', 'building') and send_after is null
       and coalesce(yes_at, stage_at) > now() - interval '48 hours' and (taken_by is null or taken_by = me)
     order by (taken_by = me) desc nulls last, due_at limit 1;
    select count(*) into v_yes from public.email_leads
     where (yes_at at time zone 'Asia/Karachi')::date = (now() at time zone 'Asia/Karachi')::date;
    select count(*) into v_book from public.email_leads where stage = 'meeting_requested';
  end if;
  select * into v_meet from public.email_leads
   where closer_id = me and stage = 'booked' and meeting_time > now() - interval '30 minutes'
   order by meeting_time limit 1;
  return jsonb_build_object(
    'name', split_part(p.full_name, ' ', 1), 'role', p.role,
    'open', v_open, 'mine', v_mine, 'late', v_late, 'yes_today', v_yes, 'to_book', v_book,
    'next', case when v_next.id is null then null else jsonb_build_object(
      'id', v_next.id, 'who', public.lead_label(v_next), 'what', public.sample_what(v_next), 'due_at', v_next.due_at,
      'yes_at', coalesce(v_next.yes_at, v_next.stage_at), 'mine', v_next.taken_by = me,
      'priority', case when v_next.stage = 'ready_to_build' or btrim(v_next.answers) <> '' then 1 else 2 end) end,
    'meeting', case when v_meet.id is null then null else jsonb_build_object(
      'id', v_meet.id, 'who', public.lead_label(v_meet), 'starts_at', v_meet.meeting_time, 'tz', v_meet.meeting_tz) end);
end $$;
revoke all on function public.my_widget() from public, anon;
grant execute on function public.my_widget() to authenticated;
