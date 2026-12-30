-- What a project is: the departments it uses (build, marketing, books, mixed freely), the services
-- inside them, and whether a build project also gets pre-launch marketing. The project page shows
-- the tools those need. A project with none ticked shows everything, as before.
alter table public.projects
  add column if not exists kinds     text[]  not null default '{}',
  add column if not exists services  text[]  not null default '{}',
  add column if not exists prelaunch boolean not null default false;

alter table public.projects drop constraint if exists projects_kinds_check;
alter table public.projects add constraint projects_kinds_check check (kinds <@ array['build', 'marketing', 'books']::text[]);

-- New projects made without ticking anything (for example a prospect won from outreach) get
-- their department from the service name.
create or replace function public.projects_default_kinds() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(array_length(new.kinds, 1), 0) = 0 and new.service is not null then
    -- Every department the name mentions: "Mobile app and marketing" is both.
    new.kinds := array_remove(array[
      case when new.service ~* '(\mapp|web|software|develop|\mai\M|automation|animation|\m3d\M|motion)' then 'build' end,
      case when new.service ~* '(clip|social|\mads?\M|ugc|marketing|growth|reel|podcast)' then 'marketing' end,
      case when new.service ~* '(book|ghost|editing|publish|cover|audiobook|manuscript)' then 'books' end], null);
  end if;
  return new;
end $$;
drop trigger if exists projects_default_kinds on public.projects;
create trigger projects_default_kinds before insert on public.projects
  for each row execute function public.projects_default_kinds();
