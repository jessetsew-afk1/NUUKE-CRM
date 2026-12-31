-- A finished sample leaves in minutes, not a quarter of an hour: 2 minutes to undo (was 10), then the
-- hand-over runs every minute (it waited for the 5-minute sweep, which still does the reminders).

create or replace function public.finish_sample(p_lead bigint, p_note text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare l public.email_leads; v_at timestamptz := now() + interval '2 minutes';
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
    || ' sent it · goes out from ' || coalesce(nullif(l.inbox, ''), 'the same inbox') || ' in 2 minutes');
  return v_at;
end $$;

/** The undo window closed: hand it to the server with the link. Same as the first step of the 5-minute sweep. */
create or replace function public.hand_over_samples() returns void
language sql security definer set search_path = public as $$
  update public.email_leads set stage = 'built', stage_at = now(), sent_at = now(), send_after = null,
    deliverable_url = case when deliverable_url = '' and public.app_flag('sample_page') then 'https://nuuke.space/s/' || share_token else deliverable_url end
   where send_after is not null and send_after <= now() and stage in ('yes_1', 'ready_to_build', 'building')
$$;
revoke all on function public.hand_over_samples() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'nuuke-sample-send';
  perform cron.schedule('nuuke-sample-send', '* * * * *', 'select public.hand_over_samples()');
exception when others then raise notice 'No timer here: %', sqlerrm;
end $$;
