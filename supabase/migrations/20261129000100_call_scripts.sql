-- Call scripts in the dialer: a script per sheet, platform, service or a default, with tokens filled
-- from the lead and the rep; the rep's callback number; saving an email caught on a call; and the
-- Practitioner Call List sheet with its script.

/* ------------------------------------------------------------------ the rep's callback number */
alter table public.profiles add column if not exists callback_number text;

/* ----------------------------------------------------------------------------- call_scripts */
create table if not exists public.call_scripts (
  id          bigint generated always as identity primary key,
  scope       text not null check (scope in ('sheet', 'platform', 'service', 'default')),
  scope_value text,
  brand       text not null default 'nuuke',
  title       text not null default '',
  sections    jsonb not null default '[]'::jsonb check (jsonb_typeof(sections) = 'array'),
  active      boolean not null default true,
  updated_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at  timestamptz not null default now(),
  constraint call_scripts_scope_value check ((scope = 'default') = (scope_value is null))
);
create index if not exists call_scripts_lookup on public.call_scripts (scope, scope_value) where active;

alter table public.call_scripts enable row level security;
drop policy if exists call_scripts_read on public.call_scripts;
create policy call_scripts_read on public.call_scripts for select to authenticated using (true);
drop policy if exists call_scripts_admin on public.call_scripts;
create policy call_scripts_admin on public.call_scripts for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Who changed it and when, every time.
create or replace function public.call_scripts_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;
drop trigger if exists call_scripts_stamp on public.call_scripts;
create trigger call_scripts_stamp before insert or update on public.call_scripts
  for each row execute function public.call_scripts_stamp();

-- Logged in the Activity log like every other admin edit.
drop trigger if exists call_scripts_audit on public.call_scripts;
create trigger call_scripts_audit after insert or update or delete on public.call_scripts
  for each row execute function public.audit_row();

/* ------------------------------------------------------------- "Got the email" on a call */
create or replace function public.capture_lead_email(p_lead bigint, p_email text)
returns public.leads
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_lead public.leads;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_rep text;
  v_isaiah uuid;
begin
  if v_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$' then
    raise exception 'That email doesn''t look right' using errcode = '22023';
  end if;
  select * into v_lead from public.leads where id = p_lead for update;
  if not found then
    raise exception 'That lead no longer exists';
  end if;
  if v_lead.assigned_to is distinct from v_uid and not public.is_admin() then
    raise exception 'That lead is not assigned to you' using errcode = '42501';
  end if;

  -- Work email first; if that's already a different address, it goes in personal email.
  if v_lead.work_email is null or btrim(v_lead.work_email) = '' then
    update public.leads set work_email = v_email where id = p_lead returning * into v_lead;
  elsif lower(btrim(v_lead.work_email)) <> v_email and lower(btrim(coalesce(v_lead.personal_email, ''))) <> v_email then
    update public.leads set personal_email = v_email where id = p_lead returning * into v_lead;
  end if;

  insert into public.lead_attempts (lead_id, rep_id, action, outcome, comment, work_date)
  values (p_lead, v_uid, 'note', 'interested', 'Email captured on call: ' || v_email, public.resolve_work_date(v_uid, now()));

  select full_name into v_rep from public.profiles where id = v_uid;
  select id into v_isaiah from public.profiles where full_name = 'Isaiah Remi' and is_active order by created_at limit 1;
  if v_isaiah is not null then
    perform public.notify(v_isaiah, 'email_captured',
      format('%s got an email: %s %s', coalesce(v_rep, 'A rep'), coalesce(nullif(v_lead.name, ''), 'a lead'), v_email),
      null, null, 'success', jsonb_build_object('lead_id', p_lead, 'email', v_email, 'rep_id', v_uid));
  end if;
  return v_lead;
end $$;
revoke all on function public.capture_lead_email(bigint, text) from public, anon;
grant execute on function public.capture_lead_email(bigint, text) to authenticated;

/* ------------------------------------------------- the Practitioner Call List and its scripts */
do $$
declare
  v_sheet bigint;
  v_members uuid[];
begin
  select id into v_sheet from public.lead_sheets where name = 'Practitioner Call List';
  if v_sheet is null then
    insert into public.lead_sheets (name, kind, instructions, fill_fields, columns, created_by)
    values (
      'Practitioner Call List', 'cold',
      E'Practitioners who post long videos (YouTube) about their specialty. Added daily by the research run.\n\n'
      || E'The offer\nWe cut 3 short captioned clips from one of their videos, free, so they can see them. The goal of the call is the best email to send the clips to.\n\n'
      || E'How to call\nThe script panel under the number has the opener, what to say to the front desk, objections, the voicemail and the close. '
      || E'The topic and video come from the Topic and Video title columns. Call in their time zone (the Time zone column), 9am to 5pm.\n\n'
      || E'Got the email? Type it in "Got the email" on the card and Save, then log the call as usual.',
      '[{"label":"Status","options":["Not contacted","Emailed","Called / voicemail","Texted","Replied","Call booked","Proposal sent","Won","Lost","Not a fit"]},{"label":"Touch 1","number":false},{"label":"Touch 2","number":false},{"label":"Touch 3","number":false}]'::jsonb,
      '[{"role":"ref","label":"#"},{"role":"priority","label":"Tier"},{"role":"name","label":"Name"},{"role":"show","label":"Credential"},{"role":"show","label":"Practice"},{"role":"show","label":"Location"},{"role":"show","label":"Time zone"},{"role":"show","label":"Video title"},{"role":"show","label":"Video URL"},{"role":"show","label":"Topic"},{"role":"phone","label":"Phone"},{"role":"email","label":"Email"},{"role":"fill","label":"Status"},{"role":"fill","label":"Touch 1"},{"role":"fill","label":"Touch 2"},{"role":"fill","label":"Touch 3"},{"role":"logged","label":"Next step"},{"role":"logged","label":"Notes"}]'::jsonb,
      (select id from public.profiles where full_name = 'Isaiah Remi' and is_active order by created_at limit 1)
    )
    returning id into v_sheet;
  end if;

  -- The three reps and Isaiah work the sheet: each claims businesses from it as they dial.
  select array_agg(id) into v_members from public.profiles
   where is_active and full_name in ('Tom Vance', 'Ian Reed', 'Sienna Scott', 'Isaiah Remi');
  insert into public.lead_sheet_members (sheet_id, user_id)
  select v_sheet, u from unnest(coalesce(v_members, '{}')) u
  on conflict do nothing;

  if not exists (select 1 from public.call_scripts where scope = 'sheet' and scope_value = v_sheet::text) then
    insert into public.call_scripts (scope, scope_value, title, sections) values ('sheet', v_sheet::text, 'Practitioner free clips', jsonb_build_array(
      jsonb_build_object('key', 'opener', 'label', 'Opener — practitioner answers', 'body',
        'Hi Dr. {last name}, this is {my name} with NUUKE. I''ll be quick. I watched your video on {topic}. We turn long videos into short captioned clips that bring in new patients, and I''d like to make you 3 from that video, free, so you can see what it looks like. What''s the best email to send them to?'),
      jsonb_build_object('key', 'front_desk', 'label', 'Front desk', 'body',
        E'Hi, this is {my name} with NUUKE. Quick one for Dr. {last name}. We watched Dr. {last name}''s video on {topic}, and we''d like to cut 3 short captioned clips from it, free, ready to post. What''s the best email to send them to?\n'
        || E'If they ask "Is this sales?": No cost and nothing to sign. We make the clips first so the doctor can see if they like them. If not, they just delete the email.\n'
        || 'If they give a general inbox: Perfect. Whose attention should I put it to?'),
      jsonb_build_object('key', 'objections', 'label', 'Objections', 'body',
        E'"What''s the catch?" → No catch. If you like them, we can talk about doing it every month. If not, keep them.\n'
        || E'"We already have someone for social." → Great, then these are free extras for them to post. Same email?\n'
        || E'"How much is it?" → The 3 clips are free. Isaiah, who runs our team, can walk you through monthly options on a 15-minute call after you''ve seen them.\n'
        || E'"Just send me some info." → Will do. What''s the best email?\n'
        || E'"How did you get this number?" → It''s on your practice website. I found you through your YouTube video.\n'
        || '"Not interested." → No problem, thanks for your time. (Mark Not interested. Don''t push.)'),
      jsonb_build_object('key', 'voicemail', 'label', 'Voicemail — under 20 seconds', 'body',
        'Hi Dr. {last name}, this is {my name} with NUUKE. I watched your video on {topic}, and we''d like to make you 3 short clips from it, free. Call or text me at {my number} with the best email and I''ll send them over. Thanks!'),
      jsonb_build_object('key', 'close', 'label', 'Close', 'body',
        'Read the email back letter by letter. Then: "You''ll get them from Isaiah Remi at nuuke.us. Thanks, Dr. {last name}!" Save it in "Got the email" before pressing Done.')
    ));
  end if;

  -- Every other lead: the Call opener the dialer already writes from the lead's own query.
  if not exists (select 1 from public.call_scripts where scope = 'default') then
    insert into public.call_scripts (scope, scope_value, title, sections) values ('default', null, 'Default call opener',
      jsonb_build_array(jsonb_build_object('key', 'opener', 'label', 'Opener', 'body', '{call opener}')));
  end if;
end $$;
