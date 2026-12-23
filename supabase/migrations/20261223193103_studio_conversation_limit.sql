-- Studio stopped at 100 saved conversations: no new chat could be created and
-- scheduled tasks could not start. Raise the limit to 1000 in both functions
-- that enforce it. Everything else in them, and their grants, stays the same.
do $$
declare fn regprocedure; source text; changed text;
begin
  foreach fn in array array[
    'public.pure_admin_studio_save_thread(text,uuid,integer,text,text,text,text)'::regprocedure,
    'public.pure_admin_studio_schedule_thread(text,uuid,text)'::regprocedure
  ] loop
    source:=pg_get_functiondef(fn);
    changed:=replace(source,'where owner_hash=p_actor_owner_hash)>=100 then','where owner_hash=p_actor_owner_hash)>=1000 then');
    if length(changed)<>length(source)+1 then raise exception 'Unexpected conversation limit in %',fn; end if;
    execute changed;
  end loop;
end;$$;
