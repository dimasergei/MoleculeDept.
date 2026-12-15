-- Extend the existing owner-scoped dispatch transaction. Retain its lease,
-- policy, approval, dependency, cancellation and result checks.
create or replace function public.pure_admin_studio_specialist_tick(p_actor_owner_hash text,p_run_id uuid,p_step_id uuid,p_job_id uuid,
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
    -- The original approval hash binds all nodes, data sources and models.
    -- Require the distinct training-rights confirmation on that same review.
    if plan->>'operation' in ('training','lora-training') and (
      (plan->>'operation'='training' and plan->>'engine'='container' and plan->>'model'='studio-tabular'
        and plan->>'workflow' in ('ridge-v1','logistic-v1') and plan->>'version'='torch-2.15.0-cpu') is not true
      or plan->'requires_training_rights' is distinct from 'true'::jsonb
      or s.request#>'{compute,requires_training_rights}' is distinct from 'true'::jsonb
      or not exists(select 1 from pure_admin.studio_run_events e where e.run_id=r.id and e.type='tool_approval'
        and e.payload->>'step_key'=s.key||':'||left(s.request->>'args_hash',32)
        and e.payload->>'decision'='approve' and e.payload->>'name'='delegate_work'
        and e.payload->'training_rights'='true'::jsonb)
    ) then
      raise exception using errcode='42501',message='Training rights approval required';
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
          and (
            (split_part(f.mime,'/',1)=node->>'input_type' and node->>'input_type' in ('image','video','audio'))
            or (
              -- Never hand off arbitrary JSON to an interpreter. Restrict
              -- each edge to a typed producer, verified file and recipient.
              f.mime=node->>'input_mime' and f.mime in ('text/csv','application/json')
              and f.size between 1 and 2097152 and not (args ? 'file_id')
              and q.route->>'engine'='container' and q.route->>'location'='local'
              and plan->>'engine'='container' and (
                (node->>'input_type'='table' and (
                  (q.route->>'model'='studio-rows' and q.route->>'operation'='data-processing'
                    and q.route->>'workflow'='rows-v1') or
                  (q.route->>'model'='studio-browser' and q.route->>'operation'='browser-automation'
                    and q.route->>'workflow'='saved-html-v1' and f.mime='application/json')
                ) and (
                  (plan->>'operation'='data-processing' and plan->>'model'='studio-rows' and plan->>'workflow'='rows-v1') or
                  (f.mime='text/csv' and plan->>'model'='studio-tabular' and
                    (plan->>'operation'='training' or (plan->>'operation'='data-processing' and plan->>'workflow'='numeric-summary-v1')))
                )) or
                (node->>'input_type'='fitted' and f.mime='application/json'
                  and q.route->>'operation'='training' and q.route->>'model'='studio-tabular'
                  and q.route->>'workflow' in ('ridge-v1','logistic-v1') and q.route->'requires_training_rights'='true'::jsonb
                  and plan->>'operation'='batch-inference' and plan->>'model'='studio-tabular'
                  and plan->>'workflow'='predict-v1' and plan->>'version'=q.route->>'version')
              )
            )
          );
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

revoke all on function public.pure_admin_studio_specialist_tick(text,uuid,uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_specialist_tick(text,uuid,uuid,uuid,uuid,bigint) to service_role;
