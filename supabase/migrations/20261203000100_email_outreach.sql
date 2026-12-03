-- Email outreach (Sellbird): the queue of people to email, one card per person
-- in outreach with their stage, and a log of every email sent and received.
-- Additive only: no existing table changes.

create table if not exists public.email_queue (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  source text not null check (source in ('crm','research')),
  lead_id bigint references public.leads(id) on delete set null,
  pod text not null check (pod in ('expert-clips','social-growth','apps-product','ai-automation','3d-motion','partners')),
  department text not null,
  niche text not null default '',
  name text not null default '',
  business text not null default '',
  email text not null,
  website text not null default '',
  country text not null default '',
  phone text not null default '',
  hook_url text not null default '',
  hook_text text not null default '',
  start_with text not null default '',
  found_on date,
  status text not null default 'queued' check (status in ('queued','loaded','skipped')),
  skip_reason text not null default '',
  loaded_at timestamptz
);
create unique index if not exists email_queue_email_uq on public.email_queue (lower(email));
create index if not exists email_queue_status_pod on public.email_queue (status, pod, created_at);

create table if not exists public.email_leads (
  id bigserial primary key,
  email text not null,
  pod text not null,
  name text not null default '',
  business text not null default '',
  queue_id bigint references public.email_queue(id) on delete set null,
  lead_id bigint references public.leads(id) on delete set null,
  inbox text not null default '',
  stage text not null default 'sent' check (stage in
    ('sent','replied_no','question','yes_1','ready_to_build','building','built','delivered','booked','won','lost','nurture')),
  stage_at timestamptz not null default now(),
  first_sent_at timestamptz,
  last_message_at timestamptz,
  last_reply_at timestamptz,
  last_reply text not null default '',
  deliverable_url text not null default '',
  deadline date,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists email_leads_email_pod_uq on public.email_leads (lower(email), pod);
create index if not exists email_leads_stage on public.email_leads (stage, stage_at desc);

create table if not exists public.email_messages (
  id bigserial primary key,
  ext_id text not null,
  pod text not null,
  inbox text not null default '',
  direction text not null check (direction in ('out','in')),
  kind text not null default '',
  counterpart text not null,
  subject text not null default '',
  body text not null default '',
  intent text not null default '',
  at timestamptz not null,
  email_lead_id bigint references public.email_leads(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists email_messages_ext_uq on public.email_messages (pod, ext_id);
create index if not exists email_messages_counterpart on public.email_messages (lower(counterpart), at desc);
create index if not exists email_messages_at on public.email_messages (at desc);

alter table public.email_queue enable row level security;
alter table public.email_leads enable row level security;
alter table public.email_messages enable row level security;
create policy email_queue_admin_read on public.email_queue for select to authenticated using ((select public.is_admin()));
create policy email_leads_admin_read on public.email_leads for select to authenticated using ((select public.is_admin()));
create policy email_leads_admin_write on public.email_leads for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy email_messages_admin_read on public.email_messages for select to authenticated using ((select public.is_admin()));
revoke all on public.email_queue, public.email_leads, public.email_messages from anon;
