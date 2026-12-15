-- Worker input stays in the existing owner-scoped step. Jobs keep only a
-- frozen, nonsecret route and a reference to the one authorized effect.
create table pure_admin.studio_compute_workers(
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  worker_id text not null check(worker_id ~ '^[a-z][a-z0-9_-]{0,47}$'),
  health jsonb not null check(jsonb_typeof(health)='object' and octet_length(health::text)<=65536),
  seen_at timestamptz not null default now(),
  primary key(owner_hash,worker_id)
);
create table pure_admin.studio_compute_nonces(
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  nonce uuid not null, used_at timestamptz not null default now(),
  primary key(owner_hash,nonce)
);
create index studio_compute_nonce_expiry on pure_admin.studio_compute_nonces(owner_hash,used_at);
create table pure_admin.studio_compute_jobs(
  id uuid primary key,
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  run_id uuid not null references pure_admin.studio_runs(id) on delete cascade,
  step_id uuid not null references pure_admin.studio_run_steps(id) on delete cascade,
  -- A reviewed specialist group shares one Work effect. Paid jobs are always
  -- standalone and retain the step's unique billing identity.
  specialist text not null default '',
  parent_job uuid,
  delegated_args jsonb,
  unique(step_id,specialist),
  check ((specialist='' and parent_job is null and delegated_args is null) or
    (specialist ~ '^[a-z][a-z0-9_-]{0,23}$' and parent_job is not null and delegated_args is not null and
     jsonb_typeof(delegated_args)='object' and octet_length(delegated_args::text)<=65536 and
     route->'max_usd'='0'::jsonb and route->>'location'='local')),
  worker_id text not null,
  route jsonb not null check(jsonb_typeof(route)='object' and octet_length(route::text)<=16384),
  state text not null default 'queued' check(state in ('queued','claimed','running','completed','failed','cancelled','uncertain')),
  claim_hash text check(claim_hash ~ '^[a-f0-9]{64}$'),
  attempts int not null default 0 check(attempts between 0 and 3),
  cancel_requested boolean not null default false,
  progress jsonb not null default '{}' check(octet_length(progress::text)<=2048),
  result jsonb check(octet_length(result::text)<=65536),
  remote jsonb not null default '{}' check(octet_length(remote::text)<=2048),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  start_by timestamptz not null,
  lease_until timestamptz,
  started_at timestamptz,
  deadline timestamptz,
  finished_at timestamptz,
  foreign key(owner_hash,worker_id) references pure_admin.studio_compute_workers(owner_hash,worker_id)
);
create index studio_compute_dispatch on pure_admin.studio_compute_jobs(owner_hash,worker_id,created_at) where state='queued';
create index studio_compute_active on pure_admin.studio_compute_jobs(owner_hash,lease_until) where state in ('running','claimed');
create index studio_compute_owner_jobs on pure_admin.studio_compute_jobs(owner_hash,created_at desc);
create index studio_compute_run on pure_admin.studio_compute_jobs(run_id);
create table pure_admin.studio_compute_events(
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  job_id uuid not null, state text not null, worker_id text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index studio_compute_audit on pure_admin.studio_compute_events(owner_hash,created_at desc);

alter table pure_admin.studio_compute_workers enable row level security;
alter table pure_admin.studio_compute_nonces enable row level security;
alter table pure_admin.studio_compute_jobs enable row level security;
alter table pure_admin.studio_compute_events enable row level security;
revoke all on pure_admin.studio_compute_workers,pure_admin.studio_compute_nonces,
  pure_admin.studio_compute_jobs,pure_admin.studio_compute_events from public,anon,authenticated;
grant select,insert,update on pure_admin.studio_compute_workers,pure_admin.studio_compute_jobs to service_role;
grant select,insert,delete on pure_admin.studio_compute_nonces to service_role;
grant select,insert on pure_admin.studio_compute_events to service_role;

create function pure_admin.studio_compute_transition() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='INSERT' or new.state is distinct from old.state then
    insert into pure_admin.studio_compute_events(owner_hash,job_id,state,worker_id)
      values(new.owner_hash,new.id,new.state,new.worker_id);
    if new.state in ('completed','failed','cancelled','uncertain') then
      update pure_admin.studio_runs set status='queued',version=version+1,updated_at=now()
        where id=new.run_id and owner_hash=new.owner_hash and status='waiting' and not cancel_requested
          and checkpoint#>>'{pending_tool,job_id}'=coalesce(new.parent_job,new.id)::text
          and not (checkpoint ? 'pending_approval') and not coalesce((checkpoint->>'reconciliation_required')::boolean,false);
    end if;
  end if;
  return null;
end; $$;
create trigger studio_compute_transition after insert or update of state on pure_admin.studio_compute_jobs
  for each row execute function pure_admin.studio_compute_transition();

create function pure_admin.studio_compute_stop() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  -- A submitted job is only confirmed cancelled by a worker receipt.
  update pure_admin.studio_compute_jobs set cancel_requested=true,updated_at=now(),
    state=case when state='running' then state else 'cancelled' end,
    finished_at=case when state='running' then null else now() end
    where run_id=new.id and state in ('queued','claimed','running');
  update pure_admin.studio_usage u set booked_usd=0,basis='free',finished_at=now()
    from pure_admin.studio_compute_jobs j where j.run_id=new.id and j.step_id=u.step_id
      and j.state='cancelled' and j.started_at is null and u.basis in ('reserved','unresolved');
  return null;
end; $$;
create trigger studio_compute_stop after update of status on pure_admin.studio_runs
  for each row when (new.status in ('cancelled','failed','completed') and old.status is distinct from new.status)
  execute function pure_admin.studio_compute_stop();

-- Polling can recover an expired claim only before execution was acknowledged.
-- A lost running lease must never cause another dispatch.
create function pure_admin.studio_compute_expire(p_owner text) returns void
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare job pure_admin.studio_compute_jobs; next_state text;
begin
  for job in
    select j.* from pure_admin.studio_compute_jobs j join pure_admin.studio_runs r on r.id=j.run_id
    where j.owner_hash=p_owner and ((j.state='queued' and j.start_by<=now()) or
      (j.state in ('claimed','running') and (j.lease_until<=now() or j.deadline<=now())))
    order by j.created_at limit 100 for update of r,j skip locked
  loop
    next_state:=case when job.state='running' then 'uncertain'
      when job.cancel_requested then 'cancelled'
      when job.start_by<=now() or job.attempts>=3 then 'failed' else 'queued' end;
    update pure_admin.studio_compute_jobs set state=next_state,updated_at=now(),lease_until=null,
      claim_hash=case when next_state='uncertain' then claim_hash else null end,
      finished_at=case when next_state='queued' then null else now() end,
      result=case when next_state='queued' then null else jsonb_build_object('code',case
        when next_state='uncertain' then 'WORKER_LOST' else 'QUEUE_EXPIRED' end) end
      where id=job.id;
  end loop;
end; $$;

create function public.pure_admin_studio_compute_overview(p_actor_owner_hash text) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare workers jsonb; jobs jsonb; events jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select coalesce(jsonb_agg(jsonb_build_object('id',worker_id,'seen_at',seen_at,'health',health,
    'online',seen_at>now()-interval '60 seconds')),'[]'::jsonb)
    into workers from pure_admin.studio_compute_workers where owner_hash=p_actor_owner_hash;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into jobs from (
    select id,run_id,worker_id,state,route,attempts,cancel_requested,progress,created_at,updated_at,started_at,deadline,finished_at,
      remote,result->'cost_usd' as cost_usd,result->>'basis' as basis,result->'metrics' as metrics,result->>'code' as code,result->'artifact_ids' as artifact_ids
    from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash order by created_at desc limit 100
  ) x;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into events from (
    select job_id,state,worker_id,created_at from pure_admin.studio_compute_events
    where owner_hash=p_actor_owner_hash order by created_at desc limit 100
  ) x;
  return jsonb_build_object('workers',workers,'jobs',jobs,'events',events);
end; $$;

create function pure_admin.studio_compute_check(p_actor_owner_hash text,plan jsonb) returns void
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare limits pure_admin.studio_resource_policy;
begin
  perform pg_advisory_xact_lock(hashtextextended('studio-resource:'||p_actor_owner_hash,0));
  select * into limits from pure_admin.studio_resource_policy where owner_hash=p_actor_owner_hash;
  if ((plan->>'max_usd')::numeric>0 and not coalesce(limits.gpu_enabled,false)) or
     coalesce((plan->>'seconds')::integer,0) not between 1 and coalesce(limits.runtime_seconds,600) or
     coalesce((plan->>'download_bytes')::bigint,0)>coalesce(limits.download_bytes,0) or
     coalesce((plan->>'storage_bytes')::bigint,0)>coalesce(limits.storage_bytes,0) or
     coalesce((plan->>'policy_version')::int,-1)<>coalesce(limits.version,0) then
    raise exception using errcode='PST01',message='Policy changed';
  end if;
  if not exists(select 1 from pure_admin.studio_compute_workers where owner_hash=p_actor_owner_hash
    and worker_id=plan->>'worker' and seen_at>now()-interval '60 seconds'
    and health->'ready'->>(plan->>'profile')=plan->>'fingerprint') then
    raise exception using errcode='PST02',message='Compute worker offline';
  end if;
  if (select count(*) from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash and state='queued')>=50 then
    raise exception using errcode='54000',message='Compute queue full';
  end if;
end; $$;

create function public.pure_admin_studio_compute_enqueue(p_actor_owner_hash text,p_run_id uuid,p_step_id uuid,p_job_id uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  r pure_admin.studio_runs; s pure_admin.studio_run_steps; job pure_admin.studio_compute_jobs;
  plan jsonb;
begin
  r:=pure_admin.work_run_lock(p_actor_owner_hash,p_run_id);
  if r.mode<>'work' or r.status<>'running' or r.cancel_requested or r.lease_expires_at<=now() then
    raise exception using errcode='57014',message='Inactive Work run';
  end if;
  select * into s from pure_admin.studio_run_steps where id=p_step_id and run_id=r.id and idempotency_key=p_job_id;
  if not found or s.kind<>'tool' or s.name not in ('compute_run','compute_run_paid') or s.status<>'started'
    or s.request->>'args_hash' is null or r.checkpoint->'approved_steps'->>s.key is distinct from s.request->>'args_hash' then
    raise exception using errcode='42501',message='Approved compute step required';
  end if;
  select * into job from pure_admin.studio_compute_jobs where id=p_job_id and owner_hash=p_actor_owner_hash and step_id=s.id;
  if found then
    if (job.state='queued' and job.start_by<=now()) or (job.state in ('claimed','running') and (job.lease_until<=now() or job.deadline<=now())) then
      perform pure_admin.studio_compute_expire(p_actor_owner_hash);
      select * into job from pure_admin.studio_compute_jobs where id=p_job_id;
    end if;
  else
    plan:=s.request->'compute';
    if jsonb_typeof(plan) is distinct from 'object' or plan->>'worker' is null or plan->>'profile' is null
       or coalesce(plan->>'fingerprint','') !~ '^[a-f0-9]{64}$' or (plan->>'max_usd')::numeric is distinct from s.reserved_usd
       or (s.name='compute_run_paid') is distinct from (s.reserved_usd>0) or s.reserved_usd>100
       or (s.reserved_usd>0 and r.routing->'allow_paid' is distinct from 'true'::jsonb) then
      raise exception using errcode='22023',message='Invalid compute route';
    end if;
    perform pure_admin.studio_compute_check(p_actor_owner_hash,plan);
    insert into pure_admin.studio_compute_jobs(id,owner_hash,run_id,step_id,worker_id,route,start_by)
      values(p_job_id,p_actor_owner_hash,r.id,s.id,plan->>'worker',plan,now()+interval '10 minutes') returning * into job;
  end if;
  return jsonb_build_object('id',job.id,'state',job.state,'progress',job.progress,'result',job.result,'route',job.route);
end; $$;

-- Credentials are verified at the HTTP boundary. Only digests are persisted.
-- The server records each signed envelope before issuing any file capability.
create function public.pure_admin_studio_compute_nonce(p_actor_owner_hash text,p_nonce uuid)
returns boolean language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  delete from pure_admin.studio_compute_nonces where owner_hash=p_actor_owner_hash and used_at<now()-interval '5 minutes';
  insert into pure_admin.studio_compute_nonces(owner_hash,nonce) values(p_actor_owner_hash,p_nonce);
  return true;
end; $$;

create function public.pure_admin_studio_compute_poll(p_actor_owner_hash text,p_worker text,p_health jsonb,p_claim_hash text default null)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  job pure_admin.studio_compute_jobs;
  limits pure_admin.studio_resource_policy;
  active integer;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_worker is null or jsonb_typeof(p_health->'ready') is distinct from 'object' then
    raise exception using errcode='22023',message='Worker readiness required';
  end if;
  insert into pure_admin.studio_compute_workers(owner_hash,worker_id,health)
    values(p_actor_owner_hash,p_worker,p_health)
    on conflict(owner_hash,worker_id) do update set health=excluded.health,seen_at=now();
  perform pure_admin.studio_compute_expire(p_actor_owner_hash);
  if p_claim_hash is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-resource:'||p_actor_owner_hash,0));
  select * into limits from pure_admin.studio_resource_policy where owner_hash=p_actor_owner_hash;
  select count(*) into active from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash
    and state in ('claimed','running');
  if active>=coalesce(limits.concurrency,1) then return null; end if;
  select j.* into job from pure_admin.studio_compute_jobs j join pure_admin.studio_runs r on j.run_id=r.id
    where j.owner_hash=p_actor_owner_hash and j.worker_id=p_worker and j.state='queued'
      and not j.cancel_requested and not r.cancel_requested and r.status in ('running','waiting','queued')
      and j.attempts<3 and j.start_by>now() and p_health->'ready'->>(j.route->>'profile')=j.route->>'fingerprint'
      and (j.route->>'policy_version')::int=coalesce(limits.version,0)
    order by j.created_at limit 1 for update of r,j skip locked;
  if not found then return null; end if;
  update pure_admin.studio_compute_jobs set state='claimed',attempts=attempts+1,
    lease_until=now()+interval '45 seconds',updated_at=now(),claim_hash=p_claim_hash where id=job.id;
  return jsonb_build_object('id',job.id,'route',job.route);
end; $$;

create function public.pure_admin_studio_compute_update(p_actor_owner_hash text,p_worker text,p_job_id uuid,
  p_claim_hash text,p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  job pure_admin.studio_compute_jobs;
  r pure_admin.studio_runs;
  s pure_admin.studio_run_steps;
  run_key uuid;
  stopped boolean;
  limits pure_admin.studio_resource_policy;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select run_id into run_key from pure_admin.studio_compute_jobs
    where id=p_job_id and owner_hash=p_actor_owner_hash and worker_id=p_worker and claim_hash=p_claim_hash;
  if not found then raise exception using errcode='42501',message='Invalid job lease'; end if;
  r:=pure_admin.work_run_lock(p_actor_owner_hash,run_key);
  select * into job from pure_admin.studio_compute_jobs j where j.id=p_job_id
    and j.worker_id=p_worker and j.claim_hash=p_claim_hash and j.owner_hash=p_actor_owner_hash for update;
  if not found then raise exception using errcode='42501',message='Invalid job lease'; end if;
  if job.state in ('completed','cancelled','failed','uncertain') then
    if p_action='finish' and job.result is distinct from p_payload then
      raise exception using errcode='PT409',message='Receipt changed';
    end if;
    return jsonb_build_object('state',job.state,'stop',true);
  end if;
  if job.lease_until<=now() then raise exception using errcode='PT409',message='Lease expired'; end if;
  select * into strict s from pure_admin.studio_run_steps where id=job.step_id and run_id=r.id;
  select * into limits from pure_admin.studio_resource_policy where owner_hash=p_actor_owner_hash;
  stopped:=r.cancel_requested or job.cancel_requested or r.status in ('completed','cancelled','failed') or
    s.status<>'started' or (job.route->>'policy_version')::int<>coalesce(limits.version,0) or
    coalesce(job.deadline<=now(),false);
  if p_action='finish' then
    if job.state<>'running' or coalesce(p_payload->>'state','') not in ('completed','failed','cancelled','uncertain')
        or (p_payload->>'basis'='not_started' and (job.remote<>'{}'::jsonb or p_payload->>'state'<>'failed'
          or p_payload->'cost_usd' is distinct from '0'::jsonb))
        or (stopped and p_payload->>'state'='completed') then
      raise exception using errcode='PT409',message='Invalid worker receipt';
    end if;
    update pure_admin.studio_compute_jobs set state=p_payload->>'state',result=p_payload,
      updated_at=now(),finished_at=now(),lease_until=null where id=job.id returning * into job;
    if r.status in ('cancelled','failed') and p_payload->>'basis'='not_started' then
      update pure_admin.studio_usage set booked_usd=0,basis='free',finished_at=now()
        where step_id=s.id and basis in ('reserved','unresolved');
    elsif r.status='cancelled' and p_payload->>'basis'='provider' and jsonb_typeof(p_payload->'cost_usd')='number' then
      update pure_admin.studio_usage set booked_usd=(p_payload->>'cost_usd')::numeric,basis='provider',finished_at=now()
        where step_id=s.id and basis='unresolved';
    end if;
    return jsonb_build_object('state',job.state,'stop',true);
  end if;
  if stopped then return jsonb_build_object('state',job.state,'stop',true,'route',job.route); end if;
  if p_action='start' and job.state='claimed' then
    update pure_admin.studio_compute_jobs set state='running',started_at=now(),updated_at=now(),
      lease_until=now()+interval '60 seconds',deadline=now()+make_interval(secs=>(job.route->>'seconds')::int)
      where id=job.id returning * into job;
  elsif p_action='beat' and job.state='running' then
    if p_payload ? 'remote' and (jsonb_typeof(p_payload->'remote')<>'object'
        or not (job.remote||(p_payload->'remote')) @> job.remote) then
      raise exception using errcode='PT409',message='Resource identity changed';
    end if;
    update pure_admin.studio_compute_workers set seen_at=now() where owner_hash=p_actor_owner_hash and worker_id=p_worker;
    update pure_admin.studio_compute_jobs set lease_until=now()+interval '60 seconds',updated_at=now(),
      progress=coalesce(p_payload->'progress',progress),remote=remote||coalesce(p_payload->'remote','{}'::jsonb)
      where id=job.id returning * into job;
  elsif p_action is distinct from 'inspect' or job.state<>'running' then
    raise exception using errcode='PT409',message='Invalid compute transition';
  end if;
  return jsonb_build_object('state',job.state,'stop',job.state<>'running','deadline',job.deadline,'route',job.route,
    'args',coalesce(job.delegated_args,s.request->'args'),'run_id',r.id,'thread_id',r.thread_id,'project_id',r.project_id,
    'attachment_ids',r.attachment_ids);
end; $$;

revoke all on function pure_admin.studio_compute_transition(),pure_admin.studio_compute_stop(),
  pure_admin.studio_compute_check(text,jsonb),pure_admin.studio_compute_expire(text),public.pure_admin_studio_compute_overview(text),
  public.pure_admin_studio_compute_enqueue(text,uuid,uuid,uuid),public.pure_admin_studio_compute_nonce(text,uuid),
  public.pure_admin_studio_compute_poll(text,text,jsonb,text),public.pure_admin_studio_compute_update(text,text,uuid,text,text,jsonb)
  from public,anon,authenticated;
grant execute on function pure_admin.studio_compute_transition(),pure_admin.studio_compute_stop(),
  pure_admin.studio_compute_check(text,jsonb),pure_admin.studio_compute_expire(text),public.pure_admin_studio_compute_overview(text),
  public.pure_admin_studio_compute_enqueue(text,uuid,uuid,uuid),public.pure_admin_studio_compute_nonce(text,uuid),
  public.pure_admin_studio_compute_poll(text,text,jsonb,text),public.pure_admin_studio_compute_update(text,text,uuid,text,text,jsonb)
  to service_role;

-- Keep hashes out of public projections. Restrict verification to a specific
-- run's own inputs and generated files.
create function public.pure_admin_studio_compute_file(p_actor_owner_hash text,p_run_id uuid,p_file_id uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare info jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select jsonb_build_object('id',f.id,'name',f.name,'size',f.size,'mime',f.mime,'status',f.status,
    'kind',f.kind,'run_id',f.run_id,'sha256',f.sha256,
    'trained_on',case when trained.id is not null then trained.route->>'sha256' end) into info
    from pure_admin.studio_files f join pure_admin.studio_runs r on r.owner_hash=f.owner_hash
    left join pure_admin.studio_compute_jobs trained
      on f.kind='artifact' and f.mime='application/x-safetensors' and trained.id=f.request_id
      and trained.owner_hash=f.owner_hash and trained.run_id=f.run_id and trained.state='completed'
      and trained.route->>'operation'='lora-training' and trained.route->>'workflow'='train-sd-v1'
      and trained.route->>'requires_training_rights'='true'
      and trained.result->'artifact_ids' @> jsonb_build_array(f.id)
    where r.owner_hash=p_actor_owner_hash and r.id=p_run_id and f.id=p_file_id
      and f.status='ready' and (f.id=any(r.attachment_ids) or (f.kind='artifact' and f.run_id=r.id));
  if info is null then raise exception using errcode='P0002',message='File unavailable'; end if;
  return info;
end; $$;
revoke all on function public.pure_admin_studio_compute_file(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_compute_file(text,uuid,uuid) to service_role;
