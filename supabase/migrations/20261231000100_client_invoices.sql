-- Clients see their own invoices in the app. payment_links stays closed to them (it holds
-- commission, PayPal fees and who made the link); this hands back only what's on the invoice.
-- An invoice is theirs when it's on a project they're the client of, or sent to their sign-in email.
-- Closed links and PayPal sandbox tests never show.
create or replace function public.my_invoices()
returns table (
  id bigint, number text, brand text, purpose text, items jsonb, currency text,
  subtotal numeric, discount numeric, tax_label text, tax_rate numeric, tax_amount numeric, total numeric,
  due_on date, status text, paid_at timestamptz, paid_amount numeric, refunded_amount numeric,
  code text, project_id bigint, project_name text, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select l.id, l.number, l.brand, l.purpose, l.items, l.currency,
         l.subtotal, l.discount, l.tax_label, l.tax_rate, l.tax_amount, l.total,
         l.due_on, l.status, l.paid_at, l.paid_amount, l.refunded_amount,
         l.code, l.project_id, p.name, l.created_at
    from public.payment_links l
    left join public.projects p on p.id = l.project_id
   where exists (select 1 from public.profiles me where me.id = auth.uid() and me.role = 'client' and me.is_active)
     and l.status <> 'closed'
     and coalesce(l.mode, '') <> 'sandbox'
     and ((l.project_id is not null and public.is_project_client(l.project_id))
          or (coalesce(l.client_email, '') <> ''
              and lower(l.client_email) = lower((select u.email from auth.users u where u.id = auth.uid()))))
   order by (l.status = 'open') desc, coalesce(l.due_on, l.created_at::date) desc, l.id desc
$$;

revoke all on function public.my_invoices() from public, anon;
grant execute on function public.my_invoices() to authenticated;
