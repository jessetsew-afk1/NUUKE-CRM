-- Someone said yes but hasn't answered our questions. The maker decides: make it with what we have, wait for the
-- answers (the clock stops), or ask again (the server emails them in the same thread). Old yeses are pinged daily.

alter table public.email_leads add column if not exists waiting_since timestamptz;

create table if not exists public.sample_nudges (
  id            bigserial primary key,
  email_lead_id bigint not null references public.email_leads(id) on delete cascade,
  body          text not null,
  asked_by      uuid references public.profiles(id) on delete set null,
  status        text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  problem       text not null default '',
  sent_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists sample_nudges_lead on public.sample_nudges (email_lead_id, created_at desc);
alter table public.sample_nudges enable row level security;
create policy sample_nudges_read on public.sample_nudges for select to authenticated using ((select public.works_samples()));
revoke all on public.sample_nudges from anon;
revoke insert, update, delete, truncate on public.sample_nudges from authenticated;
grant select on public.sample_nudges to authenticated;
grant all on public.sample_nudges to service_role;
grant usage on sequence public.sample_nudges_id_seq to service_role;

create or replace function public.sample_event(p_lead bigint, p_words text) returns void
language sql security definer set search_path = public as $$
  insert into public.lead_chat (email_lead_id, author_id, kind, body)
  values (p_lead, auth.uid(), 'event', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'The server') || ' ' || p_words)
$$;

/** true: wait for their answers, the clock stops. false: there's enough, make it now (at least 6 hours to do it). */
create or replace function public.wait_for_answers(p_lead bigint, p_wait boolean) returns void
language plpgsql security definer set search_path = public as $$
declare l public.email_leads;
begin
  if not public.works_samples() then raise exception 'Only the team can change samples'; end if;
  select * into l from public.email_leads where id = p_lead for update;
  if not found then raise exception 'Sample not found'; end if;
  if l.stage not in ('yes_1', 'ready_to_build', 'building') then raise exception 'This sample is past that step'; end if;
  if p_wait then
    update public.email_leads set waiting_since = coalesce(waiting_since, now()), taken_by = coalesce(taken_by, auth.uid()), taken_at = coalesce(taken_at, now()), updated_at = now() where id = p_lead;
    perform public.sample_event(p_lead, 'is waiting for their answers');
  else
    update public.email_leads set waiting_since = null, taken_by = coalesce(taken_by, auth.uid()), taken_at = coalesce(taken_at, now()),
      stage = 'building', stage_at = case when stage = 'building' then stage_at else now() end, due_at = greatest(due_at, now() + interval '6 hours'), updated_at = now() where id = p_lead;
    delete from public.sample_alerts where lead_id = p_lead;
    perform public.sample_event(p_lead, 'has enough and is making it');
  end if;
end $$;

/** Ask again: the server sends this from the same inbox, in the same thread. At most one every 20 hours and three in all. */
create or replace function public.ask_again(p_lead bigint, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare l public.email_leads; v_body text := btrim(coalesce(p_body, '')); n int; v_last timestamptz;
begin
  if not public.works_samples() then raise exception 'Only the team can write to them'; end if;
  select * into l from public.email_leads where id = p_lead for update;
  if not found then raise exception 'Sample not found'; end if;
  if l.stage not in ('yes_1', 'ready_to_build', 'building') then raise exception 'This sample is past that step'; end if;
  if length(v_body) < 10 then raise exception 'Write a few words first'; end if;
  if length(v_body) > 3000 then raise exception 'That is too long for an email'; end if;
  select count(*), max(created_at) into n, v_last from public.sample_nudges where email_lead_id = p_lead and status <> 'failed';
  if n >= 3 then raise exception 'They have been asked three times already. Make it with what you have, or mark it lost.'; end if;
  if v_last > now() - interval '20 hours' then raise exception 'They were asked less than a day ago. Give them until tomorrow.'; end if;
  if exists (select 1 from public.email_messages where email_lead_id = p_lead and direction = 'in' and intent in ('unsubscribe', 'opted_out')) then raise exception 'They asked us to stop, so nobody can write to them'; end if;
  insert into public.sample_nudges (email_lead_id, body, asked_by) values (p_lead, v_body, auth.uid());
  update public.email_leads set waiting_since = now(), taken_by = coalesce(taken_by, auth.uid()), taken_at = coalesce(taken_at, now()), updated_at = now() where id = p_lead;
  perform public.sample_event(p_lead, 'asked them again');
end $$;

/** Their answers came while someone was waiting for them: the clock starts again, and the maker hears it. */
create or replace function public.sample_answers_in() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.waiting_since is not null and btrim(coalesce(new.answers, '')) <> '' and btrim(coalesce(new.answers, '')) is distinct from btrim(coalesce(old.answers, '')) then
    new.waiting_since := null;
    new.due_at := now() + interval '6 hours';
    delete from public.sample_alerts where lead_id = new.id;
    perform public.notify(u, 'samples.reply', public.lead_label(new) || ' answered', 'You can make it now. It''s due in 6 hours.', '/samples/card/' || new.id, 'danger', jsonb_build_object('lead_id', new.id))
       from (select new.taken_by u where new.taken_by is not null union select m from public.sample_makers() m where new.taken_by is null) x;
  end if;
  return new;
end $$;
drop trigger if exists email_leads_zz_answers_in on public.email_leads;
create trigger email_leads_zz_answers_in before update of answers on public.email_leads for each row execute function public.sample_answers_in();

/** Every 5 minutes, next to the sample reminders: no answer for a day, and yeses nobody is making. */
create or replace function public.sample_waiting_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare l public.email_leads; v_since timestamptz;
begin
  if not public.app_flag('sample_alerts') or extract(hour from now() at time zone 'UTC') not between 11 and 22 then return; end if;
  for l in select * from public.email_leads where stage in ('yes_1', 'ready_to_build', 'building') and waiting_since is not null loop
    select greatest(l.waiting_since, max(created_at)) into v_since from public.sample_nudges where email_lead_id = l.id;
    v_since := coalesce(v_since, l.waiting_since);
    if v_since < now() - interval '24 hours' and public.sample_alert_once(l.id, 'quiet:' || to_char(v_since, 'YYYYMMDDHH24MI')) then
      perform public.sample_ping(l, 'samples.quiet', public.lead_label(l) || ' still hasn''t answered', 'Ask them again, or make it with what you have.', 'warning', false);
    end if;
  end loop;
  -- Old yeses nobody took: once a day until someone takes them, waits on purpose, or marks them lost.
  for l in select * from public.email_leads where stage in ('yes_1', 'ready_to_build', 'building') and taken_by is null and waiting_since is null and send_after is null
              and coalesce(yes_at, stage_at) <= now() - interval '48 hours' order by yes_at desc loop
    if public.sample_alert_once(l.id, 'day:' || to_char(now() at time zone 'Asia/Karachi', 'YYYYMMDD')) then
      perform public.sample_new_ping(l, 'Nobody is making it: ' || public.lead_label(l),
        'They said yes ' || greatest(2, round(extract(epoch from now() - coalesce(l.yes_at, l.stage_at)) / 86400)) || ' days ago. Make it, wait or ask them again.');
    end if;
  end loop;
end $$;

-- The reminder ladder leaves waiting cards alone.
do $$
declare v text := pg_get_functiondef('public.sample_sweep()'::regprocedure); a text := 'and due_at is not null and send_after is null';
begin
  if position('waiting_since' in v) > 0 then return; end if;
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'sample_sweep has changed: update this by hand'; end if;
  execute replace(v, a, a || ' and waiting_since is null');
end $$;

revoke all on function public.sample_event(bigint, text), public.sample_waiting_sweep(), public.sample_answers_in() from public, anon, authenticated;
revoke all on function public.wait_for_answers(bigint, boolean), public.ask_again(bigint, text) from public, anon;
grant execute on function public.wait_for_answers(bigint, boolean), public.ask_again(bigint, text) to authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'nuuke-sample-waiting';
  perform cron.schedule('nuuke-sample-waiting', '*/5 * * * *', 'select public.sample_waiting_sweep()');
exception when others then raise notice 'No timer here: %', sqlerrm;
end $$;
