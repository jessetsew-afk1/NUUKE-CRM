-- Launch switch, take two: one call turns on the reminder ladder and the prospect's page link, and
-- once the engine sends finished samples itself Isaiah stops getting "send it" pings, so a prospect
-- can never get the same sample twice.

-- A new yes reaches every maker straight away (replaces the old Ashar + Isaiah ping).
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

-- Launch, once the new screens and the prospect's page are deployed: turns on the ladder and the
-- share link. Yeses over 2 days old never ping anyone (the sweep skips them); admins get one line instead.
create or replace function public.samples_go_live() returns int
language plpgsql security definer set search_path = public as $$
declare v_old int;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'Only admins can do that'; end if;
  update public.app_flags set on_ = true, updated_at = now() where key in ('sample_alerts', 'sample_page');
  select count(*) into v_old from public.email_leads
   where stage in ('yes_1', 'ready_to_build', 'building') and coalesce(yes_at, stage_at) <= now() - interval '48 hours';
  if v_old > 0 then
    perform public.notify_admins('samples.backlog', v_old || case when v_old = 1 then ' old yes was' else ' old yeses were' end || ' never made',
      'They are at the top of Samples, marked late. Take them or mark them lost.', '/samples', 'warning', '{}'::jsonb);
  end if;
  return v_old;
end $$;
revoke all on function public.samples_go_live() from public, anon;
grant execute on function public.samples_go_live() to authenticated;

