-- Call history outlives its lead: deleting a lead keeps its calls (stats, Call log, dial counts).
-- Applied live on Dec 1, 2026 before the queue leads were wiped for a new sheet; the wiped leads
-- and their calls were copied to backup.leads_queue_20261201 / backup.lead_attempts_queue_20261201.
alter table public.lead_attempts alter column lead_id drop not null;
alter table public.lead_attempts drop constraint if exists lead_attempts_lead_id_fkey;
alter table public.lead_attempts add constraint lead_attempts_lead_id_fkey
  foreign key (lead_id) references public.leads(id) on delete set null;
