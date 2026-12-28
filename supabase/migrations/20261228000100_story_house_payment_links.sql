-- Story&House (storyandhouse.us) as a third company a payment link can come from.
-- Its invoices are numbered SH-<year>-0001, counted separately from NUUKE (NK) and
-- NUUKE.MARKETING (NM). Everything else about a link works the same.

alter table public.payment_links drop constraint if exists payment_links_brand_check;
alter table public.payment_links add constraint payment_links_brand_check
  check (brand in ('nuuke', 'marketing', 'storyhouse'));

create or replace function public.create_payment_link(p jsonb)
returns public.payment_links
language plpgsql security definer set search_path = public
as $$
declare
  v_items jsonb := '[]'::jsonb;
  v_item jsonb;
  v_desc text;
  v_qty numeric;
  v_price numeric;
  v_sub numeric := 0;
  v_disc numeric := round(coalesce((p ->> 'discount')::numeric, 0), 2);
  v_rate numeric := round(coalesce((p ->> 'tax_rate')::numeric, 0), 3);
  v_tax numeric;
  v_total numeric;
  v_brand text := p ->> 'brand';
  v_currency text := upper(coalesce(p ->> 'currency', 'USD'));
  v_name text := nullif(btrim(p ->> 'client_name'), '');
  v_email text := nullif(lower(btrim(p ->> 'client_email')), '');
  v_purpose text := nullif(btrim(p ->> 'purpose'), '');
  v_lead bigint := nullif(p ->> 'lead_id', '')::bigint;
  v_project bigint := nullif(p ->> 'project_id', '')::bigint;
  v_prefix text;
  v_year int := extract(year from public.local_today())::int;
  v_seq int;
  v_row public.payment_links;
begin
  if not public.can_take_payments() then
    raise exception 'Only admins, salespeople and project managers can make payment links' using errcode = '42501';
  end if;
  if v_brand not in ('nuuke', 'marketing', 'storyhouse') or v_brand is null then
    raise exception 'Choose the company the invoice is from';
  end if;
  if v_currency not in ('USD', 'GBP') then
    raise exception 'Choose USD or GBP';
  end if;
  if v_name is null or length(v_name) > 200 then
    raise exception 'Type the client''s name';
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That client email doesn''t look right';
  end if;
  if v_purpose is null or length(v_purpose) > 200 then
    raise exception 'Say what the payment is for (up to 200 characters)';
  end if;
  if jsonb_typeof(p -> 'items') <> 'array' or jsonb_array_length(p -> 'items') = 0 then
    raise exception 'Add at least one line';
  end if;
  if jsonb_array_length(p -> 'items') > 30 then
    raise exception 'Up to 30 lines per invoice';
  end if;

  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    v_desc := nullif(btrim(v_item ->> 'description'), '');
    v_qty := (v_item ->> 'quantity')::numeric;
    v_price := round((v_item ->> 'unit_price')::numeric, 2);
    if v_desc is null or length(v_desc) > 127 then
      raise exception 'Every line needs a description (up to 127 characters)';
    end if;
    if v_qty is null or v_qty <> trunc(v_qty) or v_qty < 1 or v_qty > 9999 then
      raise exception 'Quantities are whole numbers from 1 to 9999';
    end if;
    if v_price is null or v_price < 0 or v_price > 999999.99 then
      raise exception 'Check the price on "%"', v_desc;
    end if;
    v_items := v_items || jsonb_build_object('description', v_desc, 'quantity', v_qty::int, 'unit_price', v_price);
    v_sub := v_sub + v_qty * v_price;
  end loop;

  if v_disc < 0 or v_disc > v_sub then
    raise exception 'The discount can''t be more than the lines add up to';
  end if;
  if v_rate < 0 or v_rate > 100 then
    raise exception 'Tax is a percentage from 0 to 100';
  end if;
  v_tax := round((v_sub - v_disc) * v_rate / 100, 2);
  v_total := v_sub - v_disc + v_tax;
  if v_total <= 0 then
    raise exception 'The total must be more than zero';
  end if;
  if v_total > 999999.99 then
    raise exception 'That total is too large for one link';
  end if;

  if v_lead is not null and not exists (
       select 1 from public.leads where id = v_lead and (assigned_to = auth.uid() or public.is_admin())) then
    v_lead := null;
  end if;
  if v_project is not null and not public.can_see_project(v_project) then
    v_project := null;
  end if;

  v_prefix := case v_brand when 'marketing' then 'NM' when 'storyhouse' then 'SH' else 'NK' end;
  insert into public.payment_counters (prefix, year, last) values (v_prefix, v_year, 1)
  on conflict (prefix, year) do update set last = public.payment_counters.last + 1
  returning last into v_seq;

  insert into public.payment_links (
    brand, number, created_by, client_name, client_email, client_company, purpose, items, currency,
    discount, tax_label, tax_rate, subtotal, tax_amount, total, note, due_on, lead_id, project_id, commission_owner)
  values (
    v_brand, format('%s-%s-%s', v_prefix, v_year, lpad(v_seq::text, 4, '0')), auth.uid(), v_name, v_email,
    nullif(btrim(p ->> 'client_company'), ''), v_purpose, v_items, v_currency,
    v_disc, coalesce(nullif(btrim(p ->> 'tax_label'), ''), 'Tax'), v_rate, v_sub, v_tax, v_total,
    nullif(btrim(p ->> 'note'), ''), nullif(p ->> 'due_on', '')::date, v_lead, v_project, auth.uid())
  returning * into v_row;
  return v_row;
end
$$;

