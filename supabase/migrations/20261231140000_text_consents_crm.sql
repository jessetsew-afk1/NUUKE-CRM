-- Signed forms count for everyone in the CRM, not only people already on a texting list.

/**
 * Admin: load who agreed to texts. Only phone and date per person; the form's name and its exact
 * words are given once for the whole list. Keeps only people in the CRM for that brand, whether or not they're on a texting list yet.
 */
create or replace function public.text_consents_load(p_brand text, p_how text, p_wording text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_rows int; v_saved int; v_bad int; v_unknown int;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_array_length(p_rows) > 1000 then raise exception 'Too many rows at once' using errcode = '22023'; end if;
  create temp table if not exists _consent (phone text, given date) on commit drop;
  truncate _consent;
  insert into _consent
    select case when length(d) = 10 then '+1' || d when length(d) between 11 and 15 then '+' || d end,
           case when r ->> 'date' ~ '^\d{4}-\d\d-\d\d$' then (r ->> 'date')::date end
    from (select e as r, regexp_replace(coalesce(e ->> 'phone', ''), '\D', '', 'g') as d from jsonb_array_elements(p_rows) e) q;
  select count(*), count(*) filter (where phone is null or given is null or given > current_date + 1) into v_rows, v_bad from _consent;
  delete from _consent where phone is null or given is null or given > current_date + 1;
  select count(*) into v_unknown from _consent;
  delete from _consent c
   where not exists (select 1 from public.text_kit k where k.phone = c.phone and (k.kit = 'Publishing') = (p_brand = 'story_house'))
     and not exists (select 1 from public.leads l where l.phone_key = right(c.phone, 10) and l.brand = p_brand);
  v_unknown := v_unknown - (select count(*) from _consent);
  insert into public.text_consents (phone, brand, given_at, how, wording)
    select c.phone, p_brand, min(c.given), p_how, p_wording from _consent c group by c.phone
  on conflict (phone, brand) do update set given_at = excluded.given_at, how = excluded.how, wording = excluded.wording, added_by = auth.uid(), created_at = now();
  get diagnostics v_saved = row_count;
  return jsonb_build_object('rows', v_rows, 'saved', v_saved, 'no_date_or_phone', v_bad, 'not_on_a_list', v_unknown);
end $$;
