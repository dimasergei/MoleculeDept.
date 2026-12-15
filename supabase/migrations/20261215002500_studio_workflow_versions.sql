-- A recipe references a completed Work step. Do not copy prompts, outputs,
-- file grants, signed URLs, prior handoffs or approval tokens into the library.
create table pure_admin.studio_workflow_versions(
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  id uuid not null,
  version integer not null check(version between 1 and 100),
  request_id uuid not null,
  job_id uuid references pure_admin.studio_compute_jobs(id) on delete set null,
  title text check(char_length(btrim(title)) between 1 and 80),
  digest text check(digest ~ '^[a-f0-9]{64}$'),
  keep_instructions boolean not null,
  created_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  primary key(owner_hash,id,version),
  unique(owner_hash,request_id),
  check((deleted_at is null and title is not null and digest is not null) or
    (deleted_at is not null and title is null and digest is null and job_id is null and not keep_instructions))
);
create index studio_workflow_job on pure_admin.studio_workflow_versions(job_id) where job_id is not null;
create index studio_workflow_catalog on pure_admin.studio_workflow_versions(owner_hash,created_at desc) where deleted_at is null;
alter table pure_admin.studio_workflow_versions enable row level security;
revoke all on pure_admin.studio_workflow_versions from public,anon,authenticated;
grant select,insert,update on pure_admin.studio_workflow_versions to service_role;

create function public.pure_admin_studio_workflow_catalog(p_actor_owner_hash text) returns jsonb
language plpgsql security invoker stable set search_path=pg_catalog,pg_temp as $$
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'version',version,'title',title,
    'keep_instructions',keep_instructions,'available',job_id is not null,'created_at',created_at)
    order by created_at desc) from pure_admin.studio_workflow_versions
    where owner_hash=p_actor_owner_hash and deleted_at is null),'[]'::jsonb);
end; $$;

-- Server-only projection of the original approved inputs. A specialist recipe
-- uses its initial graph, never the delegated arguments populated by earlier jobs.
create function public.pure_admin_studio_workflow_source(p_actor_owner_hash text,p_job uuid,p_id uuid,p_version integer) returns jsonb
language plpgsql security invoker stable set search_path=pg_catalog,pg_temp as $$
declare v pure_admin.studio_workflow_versions; s pure_admin.studio_run_steps; j pure_admin.studio_compute_jobs;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_job is null then
    select * into v from pure_admin.studio_workflow_versions where owner_hash=p_actor_owner_hash
      and id=p_id and version=p_version and deleted_at is null;
    if not found or v.job_id is null then raise exception using errcode='P0002'; end if;
    p_job:=v.job_id;
  elsif p_id is not null or p_version is not null then raise exception using errcode='22023';
  end if;
  select * into j from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash and id=p_job and state='completed';
  if not found or not exists(select 1 from pure_admin.studio_runs where id=j.run_id and owner_hash=p_actor_owner_hash
      and mode='work' and status='completed') then raise exception using errcode='P0002';end if;
  select * into s from pure_admin.studio_run_steps where id=j.step_id and run_id=j.run_id and kind='tool'
    and effect_mode='idempotent' and name in ('compute_run','compute_run_paid','delegate_work') and status='completed'
    and result#>>'{receipt,state}'='completed' and result#>>'{receipt,job_id}'=idempotency_key::text;
  if not found or s.idempotency_key is distinct from coalesce(j.parent_job,j.id)
    or exists(select 1 from pure_admin.studio_compute_jobs where step_id=j.step_id and state<>'completed')
    or (s.name='delegate_work' and (select count(*) from pure_admin.studio_compute_jobs where step_id=j.step_id)
        is distinct from jsonb_array_length(s.request#>'{compute,nodes}')) then
    raise exception using errcode='PT409',message='A completed workflow is required';
  end if;
  return jsonb_build_object('job_id',j.id,'step_id',s.id,'name',s.name,'args',s.request->'args',
    'route',s.request->'compute','direct',exists(select 1 from pure_admin.studio_runs r where r.id=s.run_id and
     r.routing->>'model_id' like 'studio-compute/%'),'saved',case when v.id is null then null else
      jsonb_build_object('id',v.id,'version',v.version,'title',v.title,'digest',v.digest,'keep_instructions',v.keep_instructions) end);
end; $$;

create function public.pure_admin_studio_workflow_save(p_actor_owner_hash text,p_job uuid,p_id uuid,p_previous integer,
  p_request uuid,p_title text,p_digest text,p_keep boolean) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare v pure_admin.studio_workflow_versions; current_version integer;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_id is null or p_job is null or p_request is null or p_keep is null or p_previous is null or p_previous not between 0 and 99
    or p_title is null or char_length(btrim(p_title)) not between 1 and 80 or p_title ~ '[[:cntrl:]]'
    or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' then raise exception using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-workflow:'||p_actor_owner_hash,0));
  select * into v from pure_admin.studio_workflow_versions where owner_hash=p_actor_owner_hash and request_id=p_request;
  if found then
    if v.job_id is distinct from p_job or v.id<>p_id or v.version<>p_previous+1 or v.title is distinct from p_title
      or v.digest is distinct from p_digest or v.keep_instructions<>p_keep then
      raise exception using errcode='PT409',message='Request changed';end if;
  else
    perform 1 from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash and id=p_job for key share;
    if not found then raise exception using errcode='P0002';end if;
    perform public.pure_admin_studio_workflow_source(p_actor_owner_hash,p_job,null,null);
    select coalesce(max(version),0) into current_version from pure_admin.studio_workflow_versions
      where owner_hash=p_actor_owner_hash and id=p_id;
    if current_version<>p_previous or exists(select 1 from pure_admin.studio_workflow_versions
      where owner_hash=p_actor_owner_hash and id=p_id and deleted_at is not null) then
      raise exception using errcode='PT409',message='Review the latest workflow';end if;
    if (select count(*) from pure_admin.studio_workflow_versions where owner_hash=p_actor_owner_hash and deleted_at is null)>=500
      then raise exception using errcode='54000',message='Workflow limit';end if;
    insert into pure_admin.studio_workflow_versions(owner_hash,id,version,request_id,job_id,title,digest,keep_instructions)
      values(p_actor_owner_hash,p_id,p_previous+1,p_request,p_job,p_title,p_digest,p_keep) returning * into v;
  end if;
  return jsonb_build_object('id',v.id,'version',v.version,'title',v.title,'created_at',v.created_at);
end; $$;
create function public.pure_admin_studio_workflow_delete(p_actor_owner_hash text,p_id uuid,p_version integer) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-workflow:'||p_actor_owner_hash,0));
  if p_version is null or p_version is distinct from (select max(version) from pure_admin.studio_workflow_versions
      where owner_hash=p_actor_owner_hash and id=p_id) then raise exception using errcode='PT409'; end if;
  update pure_admin.studio_workflow_versions set title=null,digest=null,job_id=null,keep_instructions=false,deleted_at=now()
    where owner_hash=p_actor_owner_hash and id=p_id and deleted_at is null;
  return jsonb_build_object('id',p_id,'deleted',true);
end; $$;
revoke all on function public.pure_admin_studio_workflow_catalog(text),
  public.pure_admin_studio_workflow_source(text,uuid,uuid,integer),
  public.pure_admin_studio_workflow_save(text,uuid,uuid,integer,uuid,text,text,boolean),
  public.pure_admin_studio_workflow_delete(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_workflow_catalog(text),
  public.pure_admin_studio_workflow_source(text,uuid,uuid,integer),
  public.pure_admin_studio_workflow_save(text,uuid,uuid,integer,uuid,text,text,boolean),
  public.pure_admin_studio_workflow_delete(text,uuid,integer) to service_role;
