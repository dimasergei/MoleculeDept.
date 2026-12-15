-- Preserve the original private file shape. The display role comes from a
-- completed receipt for this exact file. It grants no execution permissions.
create or replace function pure_admin.work_file_json(p_id uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select (to_jsonb(f)-'owner_hash'-'request_id'-'sha256'-'extraction_status'-'extraction_characters'-'extraction_truncated')
    ||jsonb_build_object('extraction',jsonb_build_object('status',f.extraction_status,
      'characters',f.extraction_characters,'truncated',f.extraction_truncated))
    ||jsonb_strip_nulls(jsonb_build_object('result_type',case
      when j.route->>'model'='studio-tabular' and f.mime='application/json' then
        case j.route->>'workflow'
          when 'ridge-v1' then 'ridge'
          when 'logistic-v1' then 'logistic'
          when 'predict-v1' then 'predictions'
          when 'numeric-summary-v1' then 'statistics'
        end
      when j.route->>'model'='studio-rows' and j.route->>'workflow'='rows-v1' then 'table'
      when j.route->>'model'='studio-browser' and j.route->>'workflow'='saved-html-v1' then 'observations'
    end))
  from pure_admin.studio_files f left join pure_admin.studio_compute_jobs j on
    f.status='ready' and f.kind='artifact' and j.owner_hash=f.owner_hash and j.run_id=f.run_id
    and j.id=f.request_id and j.state='completed' and j.result->'artifact_ids'=jsonb_build_array(f.id)
  where f.id=p_id;
$$;

-- The existing delete RPC already protects an active run's attachments. A
-- specialist output can be handed to subsequent workers without being one
-- of the original attachments. Protect these until their owner run settles.
create function pure_admin.studio_guard_handoff_delete() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  if exists (
    select 1 from pure_admin.studio_compute_jobs j
      join pure_admin.studio_runs r on r.id=j.run_id and r.owner_hash=j.owner_hash
      where j.owner_hash=old.owner_hash and j.run_id=old.run_id and j.id=old.request_id
        and j.specialist<>'' and j.result->'artifact_ids'=jsonb_build_array(old.id)
        and r.status in ('queued','running','waiting')
  ) then
    raise exception using errcode='PST03',message='Active specialist handoff';
  end if;
  return new;
end;
$$;
revoke all on function pure_admin.studio_guard_handoff_delete() from public,anon,authenticated;
grant execute on function pure_admin.studio_guard_handoff_delete() to service_role;
create trigger studio_guard_handoff_delete before update of status on pure_admin.studio_files
  for each row when (old.kind='artifact' and old.status='ready' and new.status='deleting')
  execute function pure_admin.studio_guard_handoff_delete();
