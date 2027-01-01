-- An answer that just left isn't in the thread until the next sync: count it from the moment it was sent.
do $$
declare v text := pg_get_functiondef('public.people_who_replied()'::regprocedure); a text := 'case when l.stage = ''delivered'' then l.stage_at end) as ours';
begin
  if position('o.answered_at' in v) > 0 then return; end if;
  if position(a in v) = 0 then raise exception 'people_who_replied has changed'; end if;
  execute replace(v, a, 'case when l.stage = ''delivered'' then l.stage_at end, o.answered_at) as ours');
end $$;
