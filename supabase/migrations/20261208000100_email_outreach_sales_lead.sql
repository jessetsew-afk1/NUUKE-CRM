-- The Outreach department (cold email) page: sales leads see and work it too, not just admins.
-- public.sees_team() is "an admin, or an active salesperson marked as a sales lead".
do $$
declare t text;
begin
  foreach t in array array['email_queue', 'email_leads', 'email_messages', 'email_actions'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || '_admin_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_team_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.sees_team()))', t || '_team_read', t);
  end loop;

  drop policy if exists email_leads_admin_write on public.email_leads;
  drop policy if exists email_leads_team_write on public.email_leads;
  create policy email_leads_team_write on public.email_leads for update to authenticated
    using ((select public.sees_team())) with check ((select public.sees_team()));

  if to_regclass('public.email_actions') is not null then
    drop policy if exists email_actions_admin_insert on public.email_actions;
    drop policy if exists email_actions_team_insert on public.email_actions;
    create policy email_actions_team_insert on public.email_actions for insert to authenticated
      with check ((select public.sees_team()));
  end if;
end $$;
