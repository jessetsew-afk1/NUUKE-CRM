-- Payment & merchant fees get their own kind in the finance vault. What PayPal, card
-- processors and the merchant take out of a client payment is not a cost of delivering
-- the work, so it no longer sits under "Cost of delivery" (freelancers, ads run for
-- clients, client hosting). Both stay in cost of sales, so gross and net profit are unchanged.

alter table public.vault_entries drop constraint vault_entries_kind_check;
alter table public.vault_entries add constraint vault_entries_kind_check check (kind in (
  'revenue', 'refund', 'other_income', 'fees', 'direct_cost', 'commission', 'salary', 'rent', 'marketing', 'software',
  'expense', 'depreciation', 'interest', 'tax', 'capital_in', 'capital_out', 'payout', 'capex'));

update public.vault_categories set kind = 'fees'
 where kind = 'direct_cost' and name in ('Payment processing fees (PayPal)', 'Merchant & gateway fees');
insert into public.vault_categories (kind, name) values ('fees', 'Transfer & payout fees') on conflict do nothing;

-- Lines follow their type.
update public.vault_entries e set kind = 'fees'
  from public.vault_categories c
 where c.id = e.category_id and c.kind = 'fees' and e.kind <> 'fees';

-- Saved payment forms too, so editing an old payment keeps each deduction under its type's kind.
update public.vault_payments p
   set details = jsonb_set(p.details, '{deductions}', (
     select coalesce(jsonb_agg(case when c.id is not null then d || jsonb_build_object('kind', c.kind) else d end order by t.ord), '[]'::jsonb)
       from jsonb_array_elements(p.details -> 'deductions') with ordinality as t(d, ord)
       left join public.vault_categories c
         on c.id = nullif(d ->> 'category_id', '')::bigint and c.kind in ('fees', 'direct_cost', 'commission', 'tax', 'expense')))
 where jsonb_typeof(p.details -> 'deductions') = 'array';
