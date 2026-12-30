-- House rules for free samples, and what a closer can see of their prospect.
--
--  sample_rules: the project managers' own edits to the style rules (talking-head clips, niche
--  add-ons, covers, prototypes, and the Claude prompt templates). The app ships the first version;
--  a row here replaces that section. Everyone who works samples can read and edit them.
--
--  Closers: a salesperson given a meeting (email_leads.closer_id) can read that prospect's card,
--  the email thread, the sample files and the card's notes, and add notes. Nothing else.

create table if not exists public.sample_rules (
  key        text primary key,
  title      text not null default '',
  body       text not null,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.sample_rules enable row level security;
drop policy if exists sample_rules_team on public.sample_rules;
create policy sample_rules_team on public.sample_rules for all to authenticated
  using ((select public.works_samples())) with check ((select public.works_samples()));

create or replace function public.sample_rules_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists sample_rules_touch on public.sample_rules;
create trigger sample_rules_touch before insert or update on public.sample_rules
  for each row execute function public.sample_rules_touch();

-- True when the signed-in person is the closer on this prospect.
create or replace function public.closes_lead(p_lead bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.email_leads where id = p_lead and closer_id = auth.uid())
$$;
revoke all on function public.closes_lead(bigint) from public, anon;
grant execute on function public.closes_lead(bigint) to authenticated;

drop policy if exists email_leads_closer_read on public.email_leads;
create policy email_leads_closer_read on public.email_leads for select to authenticated
  using (closer_id = (select auth.uid()));
drop policy if exists email_messages_closer_read on public.email_messages;
create policy email_messages_closer_read on public.email_messages for select to authenticated
  using (email_lead_id is not null and public.closes_lead(email_lead_id));
drop policy if exists clips_closer_read on public.clips;
create policy clips_closer_read on public.clips for select to authenticated
  using (public.closes_lead(email_lead_id));
drop policy if exists lead_chat_closer_read on public.lead_chat;
create policy lead_chat_closer_read on public.lead_chat for select to authenticated
  using (public.closes_lead(email_lead_id));
drop policy if exists lead_chat_closer_note on public.lead_chat;
create policy lead_chat_closer_note on public.lead_chat for insert to authenticated
  with check (kind = 'message' and author_id = (select auth.uid()) and public.closes_lead(email_lead_id));
-- Sample files live at clips/<lead id>/<file>.
drop policy if exists clips_closer_files on storage.objects;
create policy clips_closer_files on storage.objects for select to authenticated
  using (bucket_id = 'clips' and (storage.foldername(name))[1] ~ '^\d+$'
         and public.closes_lead(((storage.foldername(name))[1])::bigint));
