-- A Pod can be created successfully before the launcher's first progress
-- report arrives. Resolve the missing ID only when a signed worker supplies
-- evidence derived from that exact claim and a provider bill in one request.
-- No client or model can set a remote ID or release the original reservation.
create function public.pure_admin_studio_compute_recovered_bill(
  p_actor_owner_hash text,p_job_id uuid,p_worker text,p_fingerprint text,
  p_pod text,p_proof text,p_report jsonb) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  j pure_admin.studio_compute_jobs;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if coalesce(p_proof,'') !~ '^[a-f0-9]{64}$' or coalesce(p_pod,'') !~ '^[A-Za-z0-9_-]{1,96}$' then
    raise exception using errcode='22023',message='Invalid Pod evidence';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-resource:'||p_actor_owner_hash,0));
  select * into j from pure_admin.studio_compute_jobs
    where owner_hash=p_actor_owner_hash and id=p_job_id and worker_id=p_worker
      and route->>'fingerprint'=p_fingerprint and route->>'engine'='runpod'
      and route#>>'{quote,mode}'='pod' and claim_hash is not null
      and started_at is not null and finished_at is not null
      and state in ('uncertain','failed','cancelled','completed')
      and result->>'basis' is distinct from 'not_started'
      and encode(sha256(convert_to('pure-studio-pod-v1'||chr(10)||id::text||chr(10)||claim_hash,'UTF8')),'hex')=p_proof
    for update;
  if not found then raise exception using errcode='42501',message='No matching job';end if;
  if j.remote='{}'::jsonb and j.state in ('uncertain','failed','cancelled') then
    update pure_admin.studio_compute_jobs set remote=jsonb_build_object('pod',p_pod),updated_at=now()
      where owner_hash=p_actor_owner_hash and id=j.id;
    insert into pure_admin.studio_compute_events(owner_hash,job_id,worker_id,state)
      values(p_actor_owner_hash,j.id,p_worker,'pod_recovered');
  elsif j.remote->>'pod' is distinct from p_pod then
    raise exception using errcode='42501',message='No matching job';
  end if;
  -- Enforce prior usage, the unique bill per Pod, unchanged receipts,
  -- owner and account checks and the overrun freeze. A rejection also
  -- rolls back the association and audit event above.
  return public.pure_admin_studio_compute_bill(p_actor_owner_hash,p_job_id,p_worker,p_fingerprint,p_pod,p_report);
end; $$;

revoke all on function public.pure_admin_studio_compute_recovered_bill(text,uuid,text,text,text,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.pure_admin_studio_compute_recovered_bill(text,uuid,text,text,text,text,jsonb)
  to service_role;
