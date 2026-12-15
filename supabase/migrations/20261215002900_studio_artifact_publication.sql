-- A private upload can precede verification. Publishing the file and the
-- matching completion receipt must have a single commit point. Keep the
-- original Work lease, owner, version, model, stop and billing checks.
create function public.pure_admin_studio_compute_publish(p_actor_owner_hash text,p_worker text,
  p_job_id uuid,p_claim_hash text,p_payload jsonb,p_file_id uuid,p_size bigint,p_mime text,
  p_sha256 text,p_text text,p_extraction_status text,p_truncated boolean)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare receipt jsonb; f pure_admin.studio_files;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_file_id is null or p_payload->>'state' is distinct from 'completed' or
    p_payload->'artifact_ids' is distinct from jsonb_build_array(p_file_id) or
    p_size is null or p_size<=0 or p_size>20971520 or p_truncated is null or
    coalesce(p_sha256,'') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='Invalid worker publication';
  end if;

  -- Acquire locks in Work order. Revocation can turn completion into a
  -- cancellation while this statement is waiting. Never undo that decision.
  receipt:=public.pure_admin_studio_compute_update(p_actor_owner_hash,p_worker,p_job_id,
    p_claim_hash,'finish',p_payload);
  if receipt->>'state' is distinct from 'completed' then return receipt; end if;
  select item.* into f from pure_admin.studio_files item
    join pure_admin.studio_compute_jobs j on j.owner_hash=item.owner_hash and j.run_id=item.run_id and j.id=item.request_id
    join pure_admin.studio_runs r on r.id=j.run_id and r.owner_hash=j.owner_hash
    where item.owner_hash=p_actor_owner_hash and item.id=p_file_id and item.kind='artifact'
      and item.name like 'studio-'||p_job_id::text||'.%' and item.size=p_size and item.mime=p_mime
      and item.thread_id=r.thread_id and item.status in ('pending','ready')
      and j.id=p_job_id and j.worker_id=p_worker and j.state='completed' and j.result=p_payload
    for update of item;
  if not found then raise exception using errcode='PT409',message='Review the reserved worker file'; end if;
  perform public.pure_admin_studio_file_complete(p_actor_owner_hash,f.id,p_size,p_mime,p_sha256,
    p_text,p_extraction_status,p_truncated);
  return receipt;
end;$$;

-- Ordinary upload completion, including a late client retry, cannot publish
-- a worker file. Keep failed files private until their owner reviews them.
create function pure_admin.studio_worker_file_gate() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare j pure_admin.studio_compute_jobs;
begin
  select * into j from pure_admin.studio_compute_jobs
    where id=new.request_id and owner_hash=new.owner_hash for share;
  if not found then return new; end if;
  if new.run_id is distinct from j.run_id or new.name not like 'studio-'||j.id::text||'.%' or
    (tg_op='INSERT' and (new.status<>'pending' or j.state<>'running' or j.cancel_requested)) or
    (new.status='ready' and (j.state<>'completed' or j.result->'artifact_ids' is distinct from jsonb_build_array(new.id))) then
    raise exception using errcode='PT409',message='Worker receipt required';
  end if;
  return new;
end;$$;
create trigger studio_worker_file_gate before insert or update of status on pure_admin.studio_files
  for each row when (new.kind='artifact' and new.status in ('ready','pending'))
  execute function pure_admin.studio_worker_file_gate();

create function pure_admin.studio_worker_file_state() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  if new.state='completed' then
    if not (new.result ? 'artifact_ids') and not exists (
      select 1 from pure_admin.studio_files f where f.owner_hash=new.owner_hash
        and f.request_id=new.id and f.run_id=new.run_id and f.kind='artifact'
    ) then return null; end if;
    if not exists(select 1 from pure_admin.studio_files f where f.owner_hash=new.owner_hash and
      f.request_id=new.id and f.run_id=new.run_id and f.kind='artifact' and f.status='ready'
      and f.sha256 is not null and new.result->'artifact_ids'=jsonb_build_array(f.id)) then
      raise exception using errcode='PT409',message='Verified output required';
    end if;
  else
    update pure_admin.studio_files set status='failed',version=version+1,updated_at=now()
      where owner_hash=new.owner_hash and request_id=new.id and run_id=new.run_id
        and status='pending' and kind='artifact' and name like 'studio-'||new.id::text||'.%';
  end if;
  return null;
end;$$;
create constraint trigger studio_worker_file_state after update of state on pure_admin.studio_compute_jobs
  deferrable initially deferred for each row
  when (new.state in ('completed','failed','uncertain','cancelled') and old.state<>new.state)
  execute function pure_admin.studio_worker_file_state();

revoke all on function pure_admin.studio_worker_file_gate(),pure_admin.studio_worker_file_state(),
  public.pure_admin_studio_compute_publish(text,text,uuid,text,jsonb,uuid,bigint,text,text,text,text,boolean)
  from public,anon,authenticated;
grant execute on function pure_admin.studio_worker_file_gate(),pure_admin.studio_worker_file_state(),
  public.pure_admin_studio_compute_publish(text,text,uuid,text,jsonb,uuid,bigint,text,text,text,text,boolean)
  to service_role;
