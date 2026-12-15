-- A bill is separate from the execution receipt. Never mutate the evidence
-- used by a completed Work call, and never treat shared endpoint charges as a job.
create table pure_admin.studio_compute_bills (
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  job_id uuid primary key,
  step_id uuid not null unique references pure_admin.studio_usage(step_id),
  pod_id text not null check(pod_id ~ '^[A-Za-z0-9_-]{1,96}$'),
  account text not null,
  worker_id text not null,
  report jsonb not null check(octet_length(report::text)<2048),
  created_at timestamptz not null default now(),
  unique(owner_hash,account,pod_id)
);
alter table pure_admin.studio_compute_bills enable row level security;
revoke all on pure_admin.studio_compute_bills from public,anon,authenticated;
grant select,insert on pure_admin.studio_compute_bills to service_role;

create function public.pure_admin_studio_compute_bill(p_actor_owner_hash text,p_job_id uuid,p_worker text,
  p_fingerprint text,p_pod text,p_report jsonb) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  j pure_admin.studio_compute_jobs;
  u pure_admin.studio_usage;
  prior pure_admin.studio_compute_bills;
  amount numeric;
  overrun boolean;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-resource:'||p_actor_owner_hash,0));
  select * into j from pure_admin.studio_compute_jobs
    where owner_hash=p_actor_owner_hash and id=p_job_id and worker_id=p_worker
      and route->>'fingerprint'=p_fingerprint and route#>>'{quote,mode}'='pod'
      and remote->>'pod'=p_pod and state in ('completed','failed','cancelled','uncertain')
      and started_at is not null and finished_at is not null for update;
  if not found then raise exception using errcode='42501',message='No matching job';end if;
  select * into strict u from pure_admin.studio_usage where owner_hash=p_actor_owner_hash and step_id=j.step_id and category='compute' for update;
  if u.basis not in ('estimate','unresolved','reconciled') or u.reserved_usd<=0 then
    raise exception using errcode='PT409',message='Job settlement not ready';
  end if;
  if jsonb_typeof(p_report) is distinct from 'object' or coalesce(p_report->>'source_hash','') !~ '^[0-9a-f]{64}$'
     or exists(select from unnest(array['billed_ms','gpu_usd','disk_usd','total_usd']) k
       where jsonb_typeof(p_report->k) is distinct from 'number' or (p_report->>k)::numeric<0) then
    raise exception using errcode='22023',message='Invalid bill';
  end if;
  amount:=(p_report->>'total_usd')::numeric;
  if amount>1000000 or amount<=0 or abs(amount-(p_report->>'gpu_usd')::numeric-(p_report->>'disk_usd')::numeric)>0.000002
    or (p_report->>'billed_ms')::bigint<=0 then
    raise exception using errcode='22023',message='Inconsistent bill';
  end if;
  overrun:=amount>u.reserved_usd;
  select * into prior from pure_admin.studio_compute_bills where owner_hash=p_actor_owner_hash and job_id=j.id;
  if found then
    if prior.report is distinct from p_report then raise exception using errcode='PT409',message='Bill changed'; end if;
  else
    insert into pure_admin.studio_compute_bills(owner_hash,job_id,step_id,pod_id,account,worker_id,report)
      values(p_actor_owner_hash,j.id,j.step_id,p_pod,j.route->>'account',p_worker,p_report);
    update pure_admin.studio_usage set booked_usd=amount,basis='reconciled',finished_at=coalesce(finished_at,now()) where step_id=u.step_id;
    insert into pure_admin.studio_compute_events(owner_hash,job_id,worker_id,state)
       values(p_actor_owner_hash,j.id,p_worker,case when overrun then 'billing_overrun' else 'reconciled' end);
    if overrun then
      update pure_admin.studio_resource_policy set gpu_enabled=false,version=version+1,updated_at=now()
        where owner_hash=p_actor_owner_hash and gpu_enabled;
      if found then
        insert into pure_admin.studio_resource_audit(owner_hash,version,limits)
          select owner_hash,version,to_jsonb(p)-'owner_hash' from pure_admin.studio_resource_policy p where owner_hash=p_actor_owner_hash;
      end if;
    end if;
  end if;
  return jsonb_build_object('accepted',true,'overrun',overrun);
end; $$;
revoke all on function public.pure_admin_studio_compute_bill(text,uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_compute_bill(text,uuid,text,text,text,jsonb) to service_role;

create function public.pure_admin_studio_compute_bills(p_actor_owner_hash text) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select coalesce(jsonb_object_agg(job_id::text,report),'{}'::jsonb) into result from (
    select job_id,report from pure_admin.studio_compute_bills where owner_hash=p_actor_owner_hash order by created_at desc limit 100
  ) b;
  return result;
end; $$;
revoke all on function public.pure_admin_studio_compute_bills(text) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_compute_bills(text) to service_role;
