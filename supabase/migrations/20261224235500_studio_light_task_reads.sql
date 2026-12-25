-- Looking at a task took the same row lock as saving it, and most looks
-- returned the whole conversation. In a long conversation that is several
-- megabytes, so readers and the worker queued behind each other until
-- PostgreSQL stopped a statement at its time limit and the task ended half way.
--
-- run_state answers "how is this task doing?" without the conversation and
-- without a lock, and run_events no longer takes one. Everything that changes a
-- task still does, and run_get still waits for a save in progress: the worker
-- uses it to find out whether its own interrupted save went through.

-- The columns that may leave the database, listed once.
create function pure_admin.work_run_view(r pure_admin.studio_runs) returns jsonb
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select to_jsonb(r)-'owner_hash'-'checkpoint'-'worker_id'-'lease_token'-'lease_epoch'-'lease_expires_at'
$$;
create or replace function pure_admin.work_run_json(p_id uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select pure_admin.work_run_view(r) from pure_admin.studio_runs r where id=p_id
$$;

create function pure_admin.work_run_read(p_actor text,p_id uuid) returns pure_admin.studio_runs
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare r pure_admin.studio_runs;
begin
  perform pure_admin.studio_assert_admin(p_actor);
  select * into r from pure_admin.studio_runs where id=p_id and owner_hash=p_actor;
  if not found then raise exception using errcode='P0002',message='Run unavailable'; end if;
  return r;
end; $$;

create function public.pure_admin_studio_run_state(p_actor_owner_hash text,p_run_id uuid) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare r pure_admin.studio_runs;
begin
  r:=pure_admin.work_run_read(p_actor_owner_hash,p_run_id);
  return jsonb_build_object('run',pure_admin.work_run_view(r),'checkpoint',r.checkpoint-'context');
end; $$;

-- Events are only ever added. Reading up to the position the task row had at
-- that moment gives one consistent picture without a lock: a finished status
-- never arrives before the events that explain it.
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
  r:=pure_admin.work_run_read(p_actor_owner_hash,p_run_id);
  select coalesce(jsonb_agg(to_jsonb(e) order by seq),'[]'),coalesce(max(seq),p_after_seq) into page,cursor_seq
  from (select * from pure_admin.studio_run_events where run_id=r.id and seq>greatest(p_after_seq,0) and seq<=r.last_event_seq
        order by seq limit greatest(1,least(p_limit,100))) e;
  snapshot:=pure_admin.work_run_view(r);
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

revoke all on function pure_admin.work_run_view(pure_admin.studio_runs),pure_admin.work_run_json(uuid),pure_admin.work_run_read(text,uuid),
  public.pure_admin_studio_run_state(text,uuid),public.pure_admin_studio_run_events(text,uuid,bigint,int) from public,anon,authenticated;
grant execute on function pure_admin.work_run_view(pure_admin.studio_runs),pure_admin.work_run_json(uuid),pure_admin.work_run_read(text,uuid),
  public.pure_admin_studio_run_state(text,uuid),public.pure_admin_studio_run_events(text,uuid,bigint,int) to service_role;
