-- Replies that aren't a yes and aren't a plain no.
--   sales: a person wrote something a salesperson takes over ("I do my own covers", a question, a concern).
--   away : "I'm out until January 4": the first email goes to them again that morning (the server sends it).
--   care : angry or legal. Admins only; nobody answers it.
-- The server sorts new emails and files them with file_open_reply(). Everything else here is for the app.

create table if not exists public.open_replies (
  id            bigserial primary key,
  email_lead_id bigint not null unique references public.email_leads(id) on delete cascade,
  kind          text not null check (kind in ('sales', 'away', 'care')),
  why           text not null default '',
  said          text not null default '',
  said_at       timestamptz not null default now(),
  -- sales: new (nobody took it) -> mine -> sending -> answered; later = come back on follow_on; done. away: waiting, no_date, sent, skipped.
  status        text not null check (status in ('new', 'mine', 'sending', 'answered', 'later', 'done', 'waiting', 'no_date', 'sent', 'skipped')),
  owner_id      uuid references public.profiles(id) on delete set null,
  taken_at      timestamptz,
  back_on       date,
  follow_on     date,
  answer        text not null default '',
  answered_at   timestamptz,
  problem       text not null default '',
  outcome       text not null default '',
  can_send      boolean not null default true,
  nagged_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists open_replies_owner on public.open_replies (owner_id) where status in ('new', 'mine', 'sending', 'later');
create index if not exists open_replies_status on public.open_replies (kind, status);
alter table public.open_replies enable row level security;

/** Everyone who sells can see a reply nobody has taken; after that it's the owner's, the leads' and the admins'. */
create or replace function public.sells() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active and role in ('sales', 'admin'))
$$;
create or replace function public.runs_replies() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active and (role = 'admin' or (role = 'sales' and is_sales_lead)))
$$;
create policy open_replies_read on public.open_replies for select to authenticated using (
  (select public.is_admin()) or (kind <> 'care' and ((select public.runs_replies()) or owner_id = (select auth.uid()) or (kind = 'sales' and owner_id is null and (select public.sells()))))
);
revoke all on public.open_replies from anon;
revoke insert, update, delete, truncate on public.open_replies from authenticated;
grant select on public.open_replies to authenticated;
grant all on public.open_replies to service_role;

-- Whoever has an open reply (or any salesperson, while nobody has it) sees that prospect, the thread and its notes.
-- Written as "in (...)" so the list is read once per query, not once per row.
create policy email_leads_open_reply_read on public.email_leads for select to authenticated using (
  id in (select o.email_lead_id from public.open_replies o where o.kind = 'sales' and (o.owner_id = (select auth.uid()) or (o.owner_id is null and (select public.sells())))));
create policy email_messages_open_reply_read on public.email_messages for select to authenticated using (
  email_lead_id in (select o.email_lead_id from public.open_replies o where o.kind = 'sales' and (o.owner_id = (select auth.uid()) or (o.owner_id is null and (select public.sells())))));
create policy lead_chat_open_reply_read on public.lead_chat for select to authenticated using (
  email_lead_id in (select o.email_lead_id from public.open_replies o where o.kind = 'sales' and (o.owner_id = (select auth.uid()) or (o.owner_id is null and (select public.sells())))));

/** Who should take it: the salesperson whose name the email was signed with, else whoever has the fewest waiting. */
create or replace function public.reply_owner(p_inbox text) returns uuid
language sql stable security definer set search_path = public as $$
  select p.id from public.profiles p
   where p.role = 'sales' and p.is_active
     and (lower(split_part(btrim(p.full_name), ' ', 1)) = lower(split_part(coalesce(p_inbox, ''), '@', 1)) or not p.is_sales_lead)
   order by (lower(split_part(btrim(p.full_name), ' ', 1)) = lower(split_part(coalesce(p_inbox, ''), '@', 1))) desc,
            (select count(*) from public.open_replies o where o.owner_id = p.id and o.kind = 'sales' and o.status in ('new', 'mine', 'sending')), 
            (select max(o.created_at) from public.open_replies o where o.owner_id = p.id) nulls first, p.full_name
   limit 1
$$;

/** The server files a sorted reply. Returns what it did. */
create or replace function public.file_open_reply(p_lead bigint, p_kind text, p_why text, p_said text, p_at timestamptz, p_back date default null, p_can_send boolean default true)
returns text language plpgsql security definer set search_path = public as $$
declare l public.email_leads; o public.open_replies; v_owner uuid; v_status text; v_name text; v_again boolean := false;
begin
  select * into l from public.email_leads where id = p_lead;
  if not found then return 'no lead'; end if;
  select * into o from public.open_replies where email_lead_id = p_lead for update;
  if found and o.said_at >= p_at then return 'already filed'; end if;
  v_again := found and o.kind = 'sales' and p_kind = 'sales';
  if p_kind = 'sales' then
    v_owner := coalesce((select id from public.profiles where id = o.owner_id and is_active), public.reply_owner(l.inbox));
    v_status := case when v_again and o.taken_at is not null and v_owner = o.owner_id then 'mine' else 'new' end;
  elsif p_kind = 'away' then v_status := case when p_back is null then 'no_date' else 'waiting' end;
  else v_status := 'new'; end if;

  insert into public.open_replies as t (email_lead_id, kind, why, said, said_at, status, owner_id, back_on, can_send)
  values (p_lead, p_kind, coalesce(p_why, ''), left(coalesce(p_said, ''), 4000), p_at, v_status, v_owner, p_back, p_can_send)
  on conflict (email_lead_id) do update set kind = excluded.kind, why = excluded.why, said = excluded.said, said_at = excluded.said_at,
    status = excluded.status, owner_id = excluded.owner_id, back_on = excluded.back_on, can_send = excluded.can_send, follow_on = null, answer = '',
    problem = '', outcome = '', nagged_at = null, taken_at = case when excluded.status = 'mine' then t.taken_at end, created_at = now(), updated_at = now()
  returning * into o;

  v_name := public.lead_label(l);
  if p_kind = 'sales' then
    perform public.notify(v_owner, 'replies.new', case when v_again then v_name || ' wrote again' else 'Take over: ' || v_name end,
      initcap(left(p_why, 1)) || substr(p_why, 2) || '. “' || left(regexp_replace(btrim(coalesce(p_said, '')), '\s+', ' ', 'g'), 140) || '”',
      '/samples/reply/' || o.id, 'danger', jsonb_build_object('lead_id', l.id, 'reply_id', o.id));
    if v_owner is null then
      perform public.notify_admins('replies.new', 'Nobody to take over: ' || v_name, 'Give this reply to a salesperson.', '/samples/reply/' || o.id, 'danger', jsonb_build_object('lead_id', l.id, 'reply_id', o.id));
    end if;
  elsif p_kind = 'care' then
    perform public.notify_admins('replies.care', 'Careful: ' || v_name || ' is angry', 'Read it before anyone writes back. No more emails go to them.', '/samples/reply/' || o.id, 'danger', jsonb_build_object('lead_id', l.id, 'reply_id', o.id));
  end if;
  return v_status;
end $$;

create or replace function public.open_reply_for(p_id bigint, p_take boolean default false) returns public.open_replies
language plpgsql security definer set search_path = public as $$
declare o public.open_replies;
begin
  select * into o from public.open_replies where id = p_id for update;
  if not found then raise exception 'This reply was removed'; end if;
  if public.runs_replies() and (o.kind <> 'care' or public.is_admin()) then return o; end if;
  if o.kind = 'sales' and public.sells() and (o.owner_id = auth.uid() or (p_take and o.owner_id is null)) then return o; end if;
  raise exception 'This one is with someone else';
end $$;

create or replace function public.reply_event(p_lead bigint, p_words text) returns void
language sql security definer set search_path = public as $$
  insert into public.lead_chat (email_lead_id, author_id, kind, body)
  values (p_lead, auth.uid(), 'event', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'The server') || ' ' || p_words)
$$;

/** "I've got it". */
create or replace function public.take_open_reply(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare o public.open_replies := public.open_reply_for(p_id, true);
begin
  if o.kind <> 'sales' then raise exception 'Only sales replies can be taken'; end if;
  if o.status not in ('new', 'mine', 'later', 'answered', 'done') then raise exception 'It is being sent'; end if;
  update public.open_replies set owner_id = auth.uid(), status = 'mine', taken_at = now(), follow_on = null, updated_at = now() where id = p_id;
  perform public.reply_event(o.email_lead_id, 'took over this reply');
end $$;

/** Admins and sales leads hand it to somebody else. */
create or replace function public.give_open_reply(p_id bigint, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.open_replies := public.open_reply_for(p_id); v_to text; v_name text;
begin
  if not public.runs_replies() then raise exception 'Only admins and sales leads hand out replies'; end if;
  if o.kind <> 'sales' then raise exception 'Only sales replies can be handed out'; end if;
  select full_name into v_to from public.profiles where id = p_user and is_active and role in ('sales', 'admin');
  if v_to is null then raise exception 'Pick someone in sales'; end if;
  update public.open_replies set owner_id = p_user, status = case when status in ('answered', 'sending') then status else 'new' end, taken_at = null, nagged_at = null, updated_at = now() where id = p_id;
  select public.lead_label(l) into v_name from public.email_leads l where id = o.email_lead_id;
  perform public.reply_event(o.email_lead_id, 'gave this reply to ' || split_part(v_to, ' ', 1));
  perform public.notify(p_user, 'replies.new', 'Take over: ' || v_name, '“' || left(regexp_replace(btrim(o.said), '\s+', ' ', 'g'), 160) || '”', '/samples/reply/' || p_id, 'danger', jsonb_build_object('lead_id', o.email_lead_id, 'reply_id', p_id));
end $$;

/** Write back: the server sends it from the same inbox, in the same thread. */
create or replace function public.answer_open_reply(p_id bigint, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.open_replies := public.open_reply_for(p_id, true); v_body text := btrim(coalesce(p_body, ''));
begin
  if o.kind <> 'sales' then raise exception 'Nobody writes back to this one'; end if;
  if o.status = 'sending' then raise exception 'Your answer is already on its way'; end if;
  if not o.can_send then raise exception 'That inbox is off. Answer from Gmail, then press “I answered it in Gmail”.'; end if;
  if length(v_body) < 10 then raise exception 'Write a few words first'; end if;
  if length(v_body) > 4000 then raise exception 'That is too long for an email'; end if;
  if exists (select 1 from public.email_leads l join public.email_messages m on m.email_lead_id = l.id and m.direction = 'in' where l.id = o.email_lead_id and m.intent in ('unsubscribe', 'opted_out')) then
    raise exception 'They asked us to stop, so nobody can write to them';
  end if;
  update public.open_replies set answer = v_body, status = 'sending', problem = '', owner_id = auth.uid(), taken_at = coalesce(taken_at, now()), answered_at = now(), updated_at = now() where id = p_id;
  perform public.reply_event(o.email_lead_id, 'wrote back');
end $$;

/** What happens next: sample, meeting, no, later (with a day), by_hand (answered in Gmail). */
create or replace function public.finish_open_reply(p_id bigint, p_outcome text, p_day date default null) returns void
language plpgsql security definer set search_path = public as $$
declare o public.open_replies := public.open_reply_for(p_id, true);
begin
  if o.status = 'sending' then raise exception 'Your answer is still going out'; end if;
  if o.kind = 'care' and p_outcome <> 'no' then raise exception 'This one can only be closed'; end if;
  if p_outcome = 'later' then
    if p_day is null or p_day <= current_date or p_day > current_date + 365 then raise exception 'Pick a day after today'; end if;
    update public.open_replies set status = 'later', follow_on = p_day, owner_id = coalesce(owner_id, auth.uid()), updated_at = now() where id = p_id;
    perform public.reply_event(o.email_lead_id, 'will come back to it on ' || to_char(p_day, 'FMMonth FMDD')); return;
  end if;
  if p_outcome not in ('sample', 'meeting', 'no', 'by_hand') then raise exception 'Unknown choice'; end if;
  update public.open_replies set status = case when p_outcome = 'by_hand' then 'answered' else 'done' end, outcome = p_outcome,
    owner_id = coalesce(owner_id, auth.uid()), answered_at = case when p_outcome = 'by_hand' then now() else answered_at end, updated_at = now() where id = p_id;
  if p_outcome = 'sample' then
    update public.email_leads set stage = 'building', stage_at = now(), yes_at = now(), due_at = null, updated_at = now() where id = o.email_lead_id and stage in ('sent', 'question', 'replied_no', 'nurture', 'lost');
  elsif p_outcome = 'meeting' then
    update public.email_leads set stage = 'meeting_requested', stage_at = now(), updated_at = now() where id = o.email_lead_id and stage not in ('booked', 'won');
  elsif p_outcome = 'no' then
    update public.email_leads set stage = 'lost', stage_at = now(), updated_at = now() where id = o.email_lead_id and stage in ('sent', 'question', 'replied_no', 'nurture');
  end if;
  perform public.reply_event(o.email_lead_id, case p_outcome when 'sample' then 'sent it to the sample makers' when 'meeting' then 'says they want a meeting' when 'no' then 'closed it: a no' else 'answered it in Gmail' end);
end $$;

/** Away: set or change the day we write again, or never (null). */
create or replace function public.set_back_on(p_id bigint, p_day date) returns void
language plpgsql security definer set search_path = public as $$
declare o public.open_replies;
begin
  if not public.runs_replies() then raise exception 'Only admins and sales leads change this'; end if;
  select * into o from public.open_replies where id = p_id and kind = 'away' for update;
  if not found then raise exception 'This reply was removed'; end if;
  if o.status = 'sent' then raise exception 'It already went out'; end if;
  if p_day is not null and (p_day < current_date or p_day > current_date + 365) then raise exception 'Pick today or a later day'; end if;
  update public.open_replies set back_on = coalesce(p_day, back_on), status = case when p_day is null then 'skipped' else 'waiting' end, problem = '', updated_at = now() where id = p_id;
end $$;

/** Every 5 minutes: an hour with nobody on it tells the owner again and the admins; "later" comes back on its day. */
create or replace function public.open_reply_sweep() returns void
language plpgsql security definer set search_path = public as $$
declare r record; v_who text;
begin
  for r in select o.*, public.lead_label(l) as name from public.open_replies o join public.email_leads l on l.id = o.email_lead_id
            where o.kind = 'sales' and o.status = 'new' and o.nagged_at is null and o.updated_at < now() - interval '1 hour'
              and extract(hour from now() at time zone 'UTC') between 11 and 22 limit 30
  loop
    select split_part(full_name, ' ', 1) into v_who from public.profiles where id = r.owner_id;
    update public.open_replies set nagged_at = now() where id = r.id;
    perform public.notify(r.owner_id, 'replies.late', 'Still waiting for you: ' || r.name, 'They wrote over an hour ago. Open it and write back.', '/samples/reply/' || r.id, 'danger', jsonb_build_object('reply_id', r.id));
    perform public.notify_admins('replies.late', 'Nobody answered ' || r.name, coalesce(v_who || ' has not opened it.', 'Nobody has it.') || ' Give it to someone else if you need to.', '/samples/reply/' || r.id, 'warning', jsonb_build_object('reply_id', r.id));
  end loop;
  for r in select o.*, public.lead_label(l) as name from public.open_replies o join public.email_leads l on l.id = o.email_lead_id
            where o.status = 'later' and o.follow_on <= (now() at time zone 'Asia/Karachi')::date and extract(hour from now() at time zone 'UTC') between 11 and 22
  loop
    update public.open_replies set status = 'mine', follow_on = null, updated_at = now() where id = r.id;
    perform public.notify(r.owner_id, 'replies.new', 'Today: write to ' || r.name, 'You asked to come back to them today.', '/samples/reply/' || r.id, 'danger', jsonb_build_object('reply_id', r.id));
  end loop;
end $$;

revoke all on function public.file_open_reply(bigint, text, text, text, timestamptz, date, boolean), public.open_reply_for(bigint, boolean), public.reply_event(bigint, text),
  public.open_reply_sweep(), public.reply_owner(text) from public, anon, authenticated;
grant execute on function public.file_open_reply(bigint, text, text, text, timestamptz, date, boolean) to service_role;
revoke all on function public.take_open_reply(bigint), public.give_open_reply(bigint, uuid), public.answer_open_reply(bigint, text), public.finish_open_reply(bigint, text, date),
  public.set_back_on(bigint, date), public.sells(), public.runs_replies() from public, anon;
grant execute on function public.take_open_reply(bigint), public.give_open_reply(bigint, uuid), public.answer_open_reply(bigint, text), public.finish_open_reply(bigint, text, date),
  public.set_back_on(bigint, date), public.sells(), public.runs_replies() to authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'nuuke-open-replies';
  perform cron.schedule('nuuke-open-replies', '*/5 * * * *', 'select public.open_reply_sweep()');
exception when others then raise notice 'No timer here: %', sqlerrm;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.open_replies;
exception when others then raise notice 'No live updates here: %', sqlerrm;
end $$;
