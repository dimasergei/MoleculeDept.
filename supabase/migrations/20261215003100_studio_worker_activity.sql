-- The existing Work event cursor stays append-only. A heartbeat can advance
-- a worker without advancing that cursor. Return a bounded snapshot alongside
-- the same page, under the same owner check, with no extra browser request.
create or replace function public.pure_admin_studio_run_events(
  p_actor_owner_hash text,p_run_id uuid,p_after_seq bigint default 0,p_limit int default 100
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  r pure_admin.studio_runs;
  page jsonb;
  cursor_seq bigint;
  activity jsonb;
  snapshot jsonb;
begin
  r:=pure_admin.work_run_lock(p_actor_owner_hash,p_run_id);
  select coalesce(jsonb_agg(to_jsonb(e) order by seq),'[]'),coalesce(max(seq),p_after_seq) into page,cursor_seq
  from (select * from pure_admin.studio_run_events where run_id=r.id and seq>greatest(p_after_seq,0)
        order by seq limit greatest(1,least(p_limit,100))) e;
  snapshot:=pure_admin.work_run_json(r.id);
  if r.status='waiting' and not r.cancel_requested and r.checkpoint ? 'compute_plan'
    and r.checkpoint ? 'pending_tool' and not r.checkpoint ? 'pending_approval' then
    -- Bind both the effect key and job identity. A completed child still
    -- awaits its expectation and dependency checks in the parent Work run.
    select jsonb_build_object('step_id',s.id,'items',
      jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'state',case
          when t.state is not null and t.state<>'dispatched' then t.state
          when j.state in ('running','claimed') and j.lease_until<=now() then 'unresponsive'
          when j.state='completed' then 'verifying'
          else j.state end,
        'stage',case when j.state='running' and j.lease_until>now() and j.progress->>'stage' in
          ('starting','validating','downloading','loading','running','rendering','encoding','checking','uploading','cleanup','stopping')
          then j.progress->>'stage' end,
        'percent',case when j.state='running' and j.lease_until>now() and jsonb_typeof(j.progress->'percent')='number'
          and j.progress->>'percent' ~ '^([0-9]|[1-9][0-9]|100)$' then j.progress->'percent' end
      )) order by t.ordinal)) into activity
    from pure_admin.studio_run_steps s
    left join pure_admin.studio_agent_tasks t on t.step_id=s.id and t.owner_hash=r.owner_hash and t.run_id=r.id
    left join pure_admin.studio_compute_jobs j on j.step_id=s.id and j.owner_hash=r.owner_hash and j.run_id=r.id
      and ((t.step_id is null and j.id=s.idempotency_key and j.parent_job is null)
        or (j.id=t.job_id and j.parent_job=s.idempotency_key and j.specialist=t.task))
    where s.run_id=r.id and s.status='started' and s.name in ('compute_run','compute_run_paid','delegate_work')
      and s.key=r.checkpoint#>>'{pending_tool,step_key}' and s.key=r.checkpoint#>>'{compute_plan,step_key}'
      and s.idempotency_key::text=r.checkpoint#>>'{pending_tool,job_id}'
      and (j.id is not null or t.state is not null)
    group by s.id having count(*) between 1 and 6;
    if activity is not null then snapshot:=snapshot||jsonb_build_object('worker_activity',activity); end if;
  end if;
  return jsonb_build_object('run',snapshot,'events',page,'next_seq',cursor_seq);
end;
$$;
revoke all on function public.pure_admin_studio_run_events(text,uuid,bigint,int) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_run_events(text,uuid,bigint,int) to service_role;
