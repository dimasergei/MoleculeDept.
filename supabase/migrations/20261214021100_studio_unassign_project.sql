-- A chat with no project has a null project_id. Keep "move" restricted to
-- owned, active projects. Detaching is explicit, versioned and owner-scoped.
create or replace function public.pure_admin_studio_organize_thread(
  p_actor_owner_hash text, p_thread_id uuid, p_version integer, p_action text, p_project uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_action is null or p_action not in ('pin','unpin','archive','unarchive','move','unassign')
     or (p_action='unassign' and p_project is not null) then
    raise exception using errcode='22023';
  end if;
  if p_action='move' then
    perform 1 from pure_admin.studio_projects
      where id=p_project and owner_hash=p_actor_owner_hash and not archived for share;
    if not found then raise exception using errcode='22023'; end if;
  end if;
  update pure_admin.studio_threads
    set pinned=case when p_action in ('pin','unpin') then p_action='pin' else pinned end,
        archived=case when p_action in ('archive','unarchive') then p_action='archive' else archived end,
        project_id=case when p_action='move' then p_project when p_action='unassign' then null else project_id end,
        version=version+1, updated_at=now()
    where id=p_thread_id and owner_hash=p_actor_owner_hash and version=p_version
      and active_request is null and active_run_id is null;
  if not found then raise exception using errcode='PT409'; end if;
  return pure_admin.studio_thread_json(p_thread_id);
end;
$$;
revoke all on function public.pure_admin_studio_organize_thread(text,uuid,integer,text,uuid) from public, anon, authenticated;
grant execute on function public.pure_admin_studio_organize_thread(text,uuid,integer,text,uuid) to service_role;
