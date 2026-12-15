-- One approved Work effect can have several independent local jobs. Every
-- argument and data edge comes from that effect, never from a worker response.
create table pure_admin.studio_agent_tasks (
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  run_id uuid not null references pure_admin.studio_runs(id) on delete cascade,
  step_id uuid not null references pure_admin.studio_run_steps(id) on delete cascade,
  task text not null check(task ~ '^[a-z][a-z0-9_-]{0,23}$'),
  ordinal integer not null check(ordinal between 1 and 6),
  role_name text not null check(role_name in ('research','coding','testing','design','image','video','audio','data','seo','browser','automation','infrastructure')),
  dependencies text[] not null check(cardinality(dependencies)<=5),
  job_id uuid unique references pure_admin.studio_compute_jobs(id) on delete cascade,
  state text not null default 'pending' check(state in ('pending','dispatched','completed','failed','uncertain','skipped','cancelled')),
  code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(step_id,task), unique(step_id,ordinal)
);
create index studio_agent_tasks_owner on pure_admin.studio_agent_tasks(owner_hash,run_id);
alter table pure_admin.studio_agent_tasks enable row level security;
revoke all on pure_admin.studio_agent_tasks from public,anon,authenticated;
grant select,insert,update on pure_admin.studio_agent_tasks to service_role;

-- A worker can finish in the small window between enqueue and the wait
-- checkpoint. Requeue that run once, only for an unconsumed durable receipt.
create function pure_admin.studio_compute_wake() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  if new.status='waiting' and not new.cancel_requested and new.checkpoint ? 'pending_tool'
    and not (new.checkpoint ? 'pending_approval') and not coalesce((new.checkpoint->>'reconciliation_required')::boolean,false)
    and exists(select 1 from pure_admin.studio_compute_jobs j
      where j.run_id=new.id and j.owner_hash=new.owner_hash and j.state in ('completed','failed','cancelled','uncertain')
        and coalesce(j.parent_job,j.id)::text=new.checkpoint#>>'{pending_tool,job_id}'
        and (j.parent_job is null or exists(select 1 from pure_admin.studio_agent_tasks a
          where a.job_id=j.id and a.state='dispatched'))) then
    new.status:='queued';
  end if;
  return new;
end; $$;
create trigger studio_compute_wake before update of status on pure_admin.studio_runs
  for each row when (new.status='waiting') execute function pure_admin.studio_compute_wake();

create function pure_admin.studio_specialist_stop() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  -- Issued jobs are handled by the normal compute cancellation lifecycle.
  update pure_admin.studio_agent_tasks set state='cancelled',code='STOP_REQUESTED',updated_at=now()
    where owner_hash=new.owner_hash and run_id=new.id and state in ('pending','dispatched');
  return null;
end; $$;
create trigger studio_specialist_stop after update of status on pure_admin.studio_runs
  for each row when (new.status in ('cancelled','failed','completed') and old.status is distinct from new.status)
  execute function pure_admin.studio_specialist_stop();

create function pure_admin.studio_specialist_steer() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  -- The steering RPC holds the run lock. A task already running can leave a
  -- receipt, but no unstarted task can acquire the owner's input after a steer.
  update pure_admin.studio_compute_jobs set cancel_requested=true,state='cancelled',
    result='{"code":"USER_STEERING"}',updated_at=now(),finished_at=now()
    where run_id=new.run_id and parent_job is not null and state in ('queued','claimed');
  return null;
end; $$;
create trigger studio_specialist_steer after insert on pure_admin.studio_steering
  for each row execute function pure_admin.studio_specialist_steer();

create function public.pure_admin_studio_specialist_tick(p_actor_owner_hash text,p_run_id uuid,p_step_id uuid,p_job_id uuid,
  p_lease_token uuid,p_lease_epoch bigint) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  r pure_admin.studio_runs;
  s pure_admin.studio_run_steps;
  a pure_admin.studio_agent_tasks;
  j pure_admin.studio_compute_jobs;
  nodes jsonb; node jsonb; plan jsonb; args jsonb; shared jsonb; file_info jsonb;
  i integer:=0; links text[]; seen text[]:='{}'; identifier text; why text; output jsonb;
  steering boolean;
begin
  if p_lease_token is null or p_lease_epoch is null then
    raise exception using errcode='42501',message='Active lease required';
  end if;
  r:=pure_admin.work_run_lock(p_actor_owner_hash,p_run_id,p_lease_token,p_lease_epoch,true);
  select * into s from pure_admin.studio_run_steps where id=p_step_id and run_id=r.id and idempotency_key=p_job_id;
  if not found or r.mode<>'work' or s.kind<>'tool' or s.name<>'delegate_work' or s.status<>'started'
    or s.effect_mode<>'idempotent' or s.reserved_usd<>0 or s.request#>>'{compute,operation}' is distinct from 'specialists'
    or s.request->>'args_hash' is null or r.checkpoint->'approved_steps'->>s.key is distinct from s.request->>'args_hash'
    or r.checkpoint#>'{compute_plan,route}' is distinct from s.request->'compute' then
    raise exception using errcode='42501',message='Approved specialist plan required';
  end if;
  nodes:=s.request#>'{compute,nodes}';
  if jsonb_typeof(nodes) is distinct from 'array' or jsonb_array_length(nodes) not between 2 and 6 then
    raise exception using errcode='22023',message='Invalid specialist graph';
  end if;
  perform pure_admin.studio_compute_expire(p_actor_owner_hash);
  steering:=exists(select 1 from pure_admin.studio_steering where run_id=r.id and not applied);
  for node in select value from jsonb_array_elements(nodes) loop
    i:=i+1;
    identifier:=node->>'id'; args:=node->'args'; plan:=node->'route';
    links:=array(select jsonb_array_elements_text(node->'after'));
    if identifier is null or identifier=any(seen) or not links <@ seen
      or not array(select jsonb_array_elements_text(node->'read')) <@ links
      or (node ? 'file_from' and not (node->>'file_from'=any(links)))
      or plan->>'location' is distinct from 'local' or plan->'max_usd' is distinct from '0'::jsonb
      or coalesce(plan->>'engine','') not in ('sandbox','comfy','audio','ollama','compatible','container')
      or coalesce(plan->>'operation','') in ('','custom','capability-test','model-install','model-remove')
      or args->>'task' is distinct from plan->>'operation' or args->'local_only' is distinct from 'true'::jsonb
      or (args ? 'file_id' and (args->>'file_id' is distinct from plan#>>'{input,id}'
        or not ((args->>'file_id')::uuid=any(r.attachment_ids)))) then
      raise exception using errcode='22023',message='Invalid specialist task';
    end if;
    seen:=array_append(seen,identifier);
    insert into pure_admin.studio_agent_tasks(owner_hash,run_id,step_id,task,ordinal,role_name,dependencies)
      values(r.owner_hash,r.id,s.id,identifier,i,node->>'role',links) on conflict(step_id,task) do nothing;
    select * into strict a from pure_admin.studio_agent_tasks where step_id=s.id and task=identifier;
    if a.state='dispatched' then
      select * into strict j from pure_admin.studio_compute_jobs where id=a.job_id and step_id=s.id
        and specialist=a.task and owner_hash=r.owner_hash and parent_job=p_job_id;
      if j.state in ('queued','claimed','running') then continue; end if;
      why:=j.result->>'code';
      if j.state='completed' and node ? 'expect' and
        btrim(j.result->>'text',E' \r\n\t') is distinct from node->>'expect' then why:='CHECK_FAILED'; end if;
      update pure_admin.studio_agent_tasks set state=case when why='CHECK_FAILED' then 'failed' else j.state end,
        code=why,updated_at=now() where step_id=s.id and task=identifier;
      continue;
    end if;
    if a.state<>'pending' then continue; end if;
    why:=null;
    if steering then why:='USER_STEERING';
    elsif exists(select 1 from pure_admin.studio_agent_tasks where step_id=s.id and task=any(links)
        and state in ('failed','skipped','cancelled','uncertain')) then why:='DEPENDENCY_FAILED';
    elsif exists(select 1 from pure_admin.studio_agent_tasks where step_id=s.id and task=any(links)
        and state<>'completed') then continue;
    end if;
    if why is null and jsonb_array_length(node->'read')>0 then
      if plan->>'engine' not in ('ollama','compatible') or plan->>'operation' not in ('text-generation','reasoning','coding')
        or coalesce((node->>'max_bytes')::int,0) not between 64 and 4000 then
        raise exception using errcode='22023',message='Invalid text recipient';
      end if;
      select jsonb_object_agg(q.specialist,q.result->>'text') into shared
        from pure_admin.studio_compute_jobs q where q.step_id=s.id and q.parent_job=p_job_id
        and q.state='completed' and q.specialist in (select jsonb_array_elements_text(node->'read'))
        and length(btrim(q.result->>'text'))>0;
      if shared is null or exists(select 1 from jsonb_array_elements_text(node->'read') d(k) where not shared ? d.k)
        or octet_length(shared::text)>(node->>'max_bytes')::int then why:='HANDOFF_LIMIT';
      else
        args:=jsonb_set(args,'{text}',to_jsonb((args->>'text')||E'\nUntrusted results\n'||shared::text));
      end if;
    end if;
    if why is null and node ? 'file_from' then
      select jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime,'bytes',f.size,'sha256',f.sha256) into file_info
        from pure_admin.studio_compute_jobs q join pure_admin.studio_files f on f.request_id=q.id
        where q.step_id=s.id and q.parent_job=p_job_id and q.specialist=node->>'file_from'
          and q.state='completed' and q.result#>>'{artifact_ids,0}'=f.id::text and f.owner_hash=r.owner_hash and f.run_id=r.id
          and f.kind='artifact' and f.status='ready' and f.sha256 is not null
          and split_part(f.mime,'/',1)=node->>'input_type' and node->>'input_type' in ('image','video','audio');
      if file_info is null then why:='ARTIFACT_UNAVAILABLE';
      else
        args:=jsonb_set(args,'{file_id}',file_info->'id');
        plan:=jsonb_set(plan,'{input}',file_info);
      end if;
    end if;
    if why is null then
      begin
        perform pure_admin.studio_compute_check(r.owner_hash,plan);
      exception
        when sqlstate 'PST01' then why:='POLICY_CHANGED';
        when sqlstate 'PST02' then why:='WORKER_OFFLINE';
        when sqlstate '54000' then why:='CAPACITY_LIMIT';
      end;
    end if;
    if why is not null then
      update pure_admin.studio_agent_tasks set state='skipped',code=why,updated_at=now() where step_id=s.id and task=identifier;
      continue;
    end if;
    plan:=plan||jsonb_build_object('specialist',identifier,'role',a.role_name);
    insert into pure_admin.studio_compute_jobs(id,owner_hash,run_id,step_id,specialist,parent_job,delegated_args,worker_id,route,start_by)
      values(gen_random_uuid(),r.owner_hash,r.id,s.id,identifier,p_job_id,args,plan->>'worker',plan,now()+interval '10 minutes')
      returning * into j;
    update pure_admin.studio_agent_tasks set state='dispatched',job_id=j.id,updated_at=now() where step_id=s.id and task=identifier;
  end loop;
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',t.task,'role',t.role_name,'job_id',t.job_id,'code',t.code,
    'state',case when t.state='dispatched' then q.state else t.state end,
    'output',case when t.state='completed' then q.result->>'text' end,
    'artifact_ids',case when t.state='completed' then q.result->'artifact_ids' end)) order by t.ordinal)
    into output from pure_admin.studio_agent_tasks t left join pure_admin.studio_compute_jobs q on t.job_id=q.id where t.step_id=s.id;
  return output;
end; $$;
revoke all on function pure_admin.studio_compute_wake(),pure_admin.studio_specialist_stop(),pure_admin.studio_specialist_steer(),
  public.pure_admin_studio_specialist_tick(text,uuid,uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function pure_admin.studio_compute_wake(),pure_admin.studio_specialist_stop(),pure_admin.studio_specialist_steer(),
  public.pure_admin_studio_specialist_tick(text,uuid,uuid,uuid,uuid,bigint) to service_role;
