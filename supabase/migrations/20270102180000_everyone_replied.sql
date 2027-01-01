-- Everyone who ever wrote back, in one list: where they are, who looks after them, what happens next. Nobody drops off it.
-- The server sorts; people can move anyone. Someone with nobody looking after them for 2 hours reaches the admins.

/** What the server's hourly look at every mailbox found. */
create table if not exists public.mailbox_checks (
  address text primary key, pod text not null default '', ok boolean not null default true, problem text not null default '', checked_at timestamptz not null default now()
);
alter table public.mailbox_checks enable row level security;
create policy mailbox_checks_read on public.mailbox_checks for select to authenticated using ((select public.runs_replies()));
revoke all on public.mailbox_checks from anon;
revoke insert, update, delete, truncate on public.mailbox_checks from authenticated;
grant select on public.mailbox_checks to authenticated;
grant all on public.mailbox_checks to service_role;

create index if not exists email_leads_replied on public.email_leads (last_reply_at desc) where last_reply_at is not null;

/** One row a person. place: nobody, sales, sample, sent, meeting, answered, away, auto, no. */
create or replace function public.people_who_replied()
returns table (lead_id bigint, name text, email text, department text, pod text, inbox text, stage text, said text, said_at timestamptz, ours_at timestamptz,
               place text, why text, owner_id uuid, next_on date, reply_id bigint, problem text, stopped boolean)
language sql stable security definer set search_path = public as $$
  with p as (
    select l.*, o.id as oid, o.kind as okind, o.status as ostatus, o.why as owhy, o.owner_id as oowner, o.back_on, o.follow_on, o.problem as oproblem, o.outcome,
      greatest((select max(m.at) from public.email_messages m where m.email_lead_id = l.id and m.direction = 'out' and m.kind = 'reply'), case when l.stage = 'delivered' then l.stage_at end) as ours,
      (select m.intent from public.email_messages m where m.email_lead_id = l.id and m.direction = 'in' and m.intent <> '' order by m.at desc limit 1) as intent,
      exists (select 1 from public.email_messages m where m.email_lead_id = l.id and m.direction = 'in' and m.intent in ('unsubscribe', 'opted_out')) as quit
    from public.email_leads l left join public.open_replies o on o.email_lead_id = l.id
    where l.last_reply_at is not null or l.stage <> 'sent'
  ), q as (
    select p.*, case
      when p.stage in ('meeting_requested', 'booked', 'won') then 'meeting'
      when p.quit or p.stage = 'lost' then 'no'
      when p.okind = 'care' and p.ostatus = 'new' then 'nobody'
      when p.okind = 'sales' and p.ostatus in ('new', 'mine', 'sending', 'later') then case when p.oowner is null then 'nobody' else 'sales' end
      when p.stage in ('yes_1', 'ready_to_build', 'building', 'built') then 'sample'
      when p.stage in ('delivered', 'nurture') then 'sent'
      when p.okind = 'sales' and p.oowner is not null then 'answered'
      when p.okind = 'away' then case when p.ostatus = 'waiting' then 'away' else 'auto' end
      when p.stage = 'replied_no' then 'no'
      when p.intent = 'ooo' then 'auto'
      else 'nobody' end as place
    from p
  )
  select q.id, q.name, q.email, q.department, q.pod, q.inbox, q.stage, q.last_reply, q.last_reply_at, q.ours, q.place,
    case q.place
      when 'nobody' then case when q.okind = 'care' then 'Angry or legal. Read it first.' when q.ours > q.last_reply_at then 'We answered, nobody is following up' else coalesce(nullif(q.owhy, ''), 'Not sorted to anyone') end
      when 'sales' then case when q.ostatus = 'later' then 'Coming back to them' else q.owhy end
      when 'sample' then case when q.stage = 'built' or q.send_after is not null then 'Sending now' when q.waiting_since is not null then 'Waiting for their answers' when q.taken_by is null then 'Nobody is making it' else 'Being made' end
      when 'sent' then 'Got the sample, no answer yet'
      when 'meeting' then case when q.stage = 'meeting_requested' then 'Wants a meeting, needs a closer' when q.stage = 'won' then 'Client' else 'Meeting booked' end
      when 'answered' then 'We answered, waiting for them'
      when 'away' then 'Away, emailed again that day'
      when 'auto' then 'Automatic reply, no person'
      else case when q.quit then 'Asked us to stop' else 'Said no' end end,
    case q.place when 'sales' then q.oowner when 'answered' then q.oowner when 'sample' then q.taken_by when 'sent' then q.taken_by when 'meeting' then q.closer_id end,
    case q.place when 'away' then q.back_on when 'sales' then q.follow_on when 'meeting' then (q.meeting_time at time zone 'Asia/Karachi')::date end,
    q.oid, coalesce(q.oproblem, ''), q.quit
  from q
$$;
revoke all on function public.people_who_replied() from public, anon, authenticated;

create or replace function public.everyone_replied()
returns setof json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.runs_replies() then raise exception 'Only admins and sales leads see everyone'; end if;
  return query select row_to_json(x) from public.people_who_replied() x order by x.said_at desc nulls last;
end $$;
revoke all on function public.everyone_replied() from public, anon;
grant execute on function public.everyone_replied() to authenticated;

/** Put somebody where they belong: sales (with a person), sample, meeting, no, away (with a day). */
create or replace function public.place_person(p_lead bigint, p_to text, p_user uuid default null, p_day date default null) returns void
language plpgsql security definer set search_path = public as $$
declare l public.email_leads; v_id bigint; v_to text; v_why text := 'put here by ' || coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'an admin');
begin
  if not public.runs_replies() then raise exception 'Only admins and sales leads move people'; end if;
  if p_to not in ('sales', 'sample', 'meeting', 'no', 'away') then raise exception 'Unknown place'; end if;
  select * into l from public.email_leads where id = p_lead for update;
  if not found then raise exception 'This person was removed'; end if;
  if p_to <> 'no' and exists (select 1 from public.email_messages where email_lead_id = p_lead and direction = 'in' and intent in ('unsubscribe', 'opted_out')) then
    raise exception 'They asked us to stop, so nobody can write to them';
  end if;
  if p_to = 'no' and l.stage in ('booked', 'won') then raise exception 'They have a meeting. Change it on the meeting.'; end if;
  if p_to = 'away' and (p_day is null or p_day < current_date or p_day > current_date + 365) then raise exception 'Pick today or a later day'; end if;
  if p_to = 'sales' then
    p_user := coalesce(p_user, public.reply_owner(l.inbox));
    select full_name into v_to from public.profiles where id = p_user and is_active and role in ('sales', 'admin');
    if v_to is null then raise exception 'Pick someone in sales'; end if;
    if l.stage in ('booked', 'won') then raise exception 'They already have a closer'; end if;
  end if;
  insert into public.open_replies as t (email_lead_id, kind, why, said, said_at, status, owner_id, back_on)
  values (p_lead, case when p_to = 'away' then 'away' else 'sales' end, v_why, left(coalesce(l.last_reply, ''), 4000), coalesce(l.last_reply_at, now()),
          case when p_to = 'away' then 'waiting' else 'new' end, case when p_to = 'sales' then p_user end, case when p_to = 'away' then p_day end)
  on conflict (email_lead_id) do update set kind = excluded.kind, why = excluded.why, status = excluded.status, owner_id = case when p_to = 'sales' then excluded.owner_id else t.owner_id end,
    back_on = excluded.back_on, follow_on = null, problem = '', outcome = '', taken_at = null, nagged_at = null, updated_at = now()
  returning id into v_id;
  if p_to = 'sales' then
    update public.email_leads set stage = 'question', stage_at = now(), waiting_since = null, send_after = null, updated_at = now() where id = p_lead and stage in ('yes_1', 'ready_to_build', 'building', 'lost', 'replied_no');
    perform public.notify(p_user, 'replies.new', 'Take over: ' || public.lead_label(l), '“' || left(regexp_replace(btrim(coalesce(l.last_reply, '')), '\s+', ' ', 'g'), 160) || '”', '/samples/reply/' || v_id, 'danger', jsonb_build_object('lead_id', p_lead, 'reply_id', v_id));
    perform public.reply_event(p_lead, 'gave them to ' || split_part(v_to, ' ', 1));
  elsif p_to = 'away' then perform public.reply_event(p_lead, 'set the day we write again: ' || to_char(p_day, 'FMMonth FMDD'));
  elsif p_to = 'no' then
    update public.open_replies set status = 'done', outcome = 'no', updated_at = now() where id = v_id;
    update public.email_leads set stage = 'lost', stage_at = now(), waiting_since = null, send_after = null, updated_at = now() where id = p_lead;
    perform public.reply_event(p_lead, 'closed it: a no');
  else
    update public.email_leads set stage = 'question' where id = p_lead and stage in ('delivered', 'nurture') and p_to = 'sample';
    perform public.finish_open_reply(v_id, p_to);
  end if;
end $$;
revoke all on function public.place_person(bigint, text, uuid, date) from public, anon;
grant execute on function public.place_person(bigint, text, uuid, date) to authenticated;

/** Every 5 minutes in working hours: 2 hours with nobody, and 3 days of silence after a sample or an answer. */
create or replace function public.nobody_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare r record; v_owner uuid; v_id bigint; v_day text := to_char(now() at time zone 'Asia/Karachi', 'YYYYMMDD'); n int; v_names text;
begin
  if extract(hour from now() at time zone 'UTC') not between 11 and 22 then return; end if;
  for r in select * from public.people_who_replied() where place = 'nobody' and said_at < now() - interval '2 hours' order by said_at desc limit 20 loop
    if public.sample_alert_once(r.lead_id, 'nobody:' || v_day) then
      perform public.notify_admins('replies.late', 'Nobody has ' || coalesce(nullif(r.name, ''), r.email), 'They wrote ' || to_char(r.said_at, 'FMMon FMDD') || ' and nobody is looking after them. Give them to someone.', '/samples/replies', 'danger', jsonb_build_object('lead_id', r.lead_id));
    end if;
  end loop;
  -- Yeses nobody is making: the makers hear about each one, the admins get one line a day.
  select count(*), string_agg(coalesce(nullif(name, ''), email), ', ' order by said_at desc) into n, v_names from public.people_who_replied() p
   where place = 'sample' and owner_id is null and why = 'Nobody is making it' and said_at < now() - interval '1 day';
  if n > 0 and not exists (select 1 from public.notifications where kind = 'samples.unmade' and created_at > now() - interval '20 hours') then
    perform public.notify_admins('samples.unmade', n || case when n = 1 then ' yes nobody is making' else ' yeses nobody is making' end, left(v_names, 160) || '. Give them to someone.', '/samples', 'danger', '{}'::jsonb);
  end if;
  -- Silence for 3 days: back to a salesperson, once.
  for r in select p.* from public.people_who_replied() p
            where p.place in ('sent', 'answered') and not p.stopped and greatest(p.ours_at, p.said_at) < now() - interval '3 days' and greatest(p.ours_at, p.said_at) > now() - interval '30 days' order by p.ours_at limit 10 loop
    if public.sample_alert_once(r.lead_id, 'silent:' || r.place) then
      v_owner := coalesce((select id from public.profiles where id = r.owner_id and is_active and role = 'sales'), public.reply_owner(r.inbox));
      insert into public.open_replies as t (email_lead_id, kind, why, said, said_at, status, owner_id)
      values (r.lead_id, 'sales', case r.place when 'sent' then 'got the sample, no answer yet' else 'no answer yet' end, left(coalesce(r.said, ''), 4000), coalesce(r.said_at, now()), 'new', v_owner)
      on conflict (email_lead_id) do update set kind = 'sales', why = excluded.why, status = 'new', owner_id = excluded.owner_id, answer = '', problem = '', outcome = '', taken_at = null, nagged_at = null, follow_on = null, back_on = null, updated_at = now()
      returning id into v_id;
      perform public.notify(v_owner, 'replies.new', 'No answer yet: ' || coalesce(nullif(r.name, ''), r.email), case r.place when 'sent' then 'They got their sample 3 days ago. Write one friendly line.' else 'We wrote 3 days ago. Write one friendly line, or close it.' end,
        '/samples/reply/' || v_id, 'warning', jsonb_build_object('lead_id', r.lead_id, 'reply_id', v_id));
    end if;
  end loop;
end $$;
revoke all on function public.nobody_sweep() from public, anon, authenticated;

-- "Older than 2 days" no longer hides a yes anywhere: the phone widget counts them, and admins hear after 2 hours.
do $$
declare f record; v text; s text := 'and coalesce(yes_at, stage_at) > now() - interval ''48 hours'''; n int := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace x on x.oid = p.pronamespace
            where x.nspname = 'public' and p.prokind = 'f' and p.prosrc like '%' || s || '%' and p.proname not in ('sample_sweep', 'sample_waiting_sweep') loop
    v := pg_get_functiondef(f.oid); execute replace(v, s, 'and waiting_since is null'); n := n + 1;
  end loop;
  v := pg_get_functiondef('public.sample_sweep()'::regprocedure);
  if position('2 hours 30 minutes' in v) > 0 then execute replace(replace(v, '2 hours 30 minutes', '2 hours'), '2½ hours', '2 hours'); end if;
  raise notice 'widget functions changed: %', n;
end $$;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'nuuke-nobody';
  perform cron.schedule('nuuke-nobody', '*/5 * * * *', 'select public.nobody_sweep()');
exception when others then raise notice 'No timer here: %', sqlerrm;
end $$;
