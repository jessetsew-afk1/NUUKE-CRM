-- Admin "Leads & import" lists the newest leads per brand, 50 at a time. Without this index every page
-- scanned and sorted all ~27k leads and timed out on a busy database.
create index if not exists leads_brand_date on public.leads (brand, lead_date desc nulls last, id desc);
analyze public.leads;
