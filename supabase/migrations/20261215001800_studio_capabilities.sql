-- Package metadata is inert. Activation is an owner decision made after an
-- approved Work job on the exact worker has produced a verified test receipt.
create table pure_admin.studio_capability_versions (
  id uuid primary key default gen_random_uuid(),
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  worker_id text not null check(worker_id ~ '^[a-z][a-z0-9_-]{0,47}$'),
  digest text not null check(digest ~ '^[a-f0-9]{64}$'),
  plan jsonb not null check(jsonb_typeof(plan)='object' and octet_length(plan::text)<=8192),
  version int not null default 1 check(version>0),
  state text not null default 'candidate' check(state in ('candidate','testing','failed','verified','enabled','disabled')),
  test_job_id uuid, tested_at timestamptz, test_evidence jsonb,
  updated_at timestamptz not null default now(), created_at timestamptz not null default now(),
  unique(owner_hash,worker_id,digest),
  check(state not in ('verified','enabled') or (test_job_id is not null and tested_at is not null and test_evidence is not null))
);
create unique index studio_one_enabled_version on pure_admin.studio_capability_versions(owner_hash,(plan->>'key')) where state='enabled';
create index studio_capability_list on pure_admin.studio_capability_versions(owner_hash,updated_at desc);
create table pure_admin.studio_capability_events(
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  capability_id uuid not null references pure_admin.studio_capability_versions(id) on delete cascade,
  version int not null, state text not null, job_id uuid, created_at timestamptz not null default clock_timestamp(),
  primary key(capability_id,version)
);
create index studio_capability_event_list on pure_admin.studio_capability_events(owner_hash,created_at desc);
alter table pure_admin.studio_capability_versions enable row level security;
alter table pure_admin.studio_capability_events enable row level security;
revoke all on pure_admin.studio_capability_versions,pure_admin.studio_capability_events from public,anon,authenticated;
grant select,insert,update on pure_admin.studio_capability_versions to service_role;
grant select,insert on pure_admin.studio_capability_events to service_role;

create function pure_admin.studio_capability_audit() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='UPDATE' and (new.owner_hash<>old.owner_hash or new.digest<>old.digest or new.plan<>old.plan or
    new.worker_id<>old.worker_id or new.id<>old.id or new.version<>old.version+1) then
    raise exception using errcode='42501',message='Immutable capability identity';
  end if;
  insert into pure_admin.studio_capability_events(owner_hash,capability_id,version,state,job_id)
    values(new.owner_hash,new.id,new.version,new.state,new.test_job_id);
  return null;
end;$$;
create trigger studio_capability_audit after insert or update on pure_admin.studio_capability_versions
  for each row execute function pure_admin.studio_capability_audit();

create function public.pure_admin_studio_capabilities(p_actor_owner_hash text) returns jsonb
language plpgsql security invoker stable set search_path=pg_catalog,pg_temp as $$
declare versions jsonb; events jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select coalesce(jsonb_agg(to_jsonb(v)-'owner_hash' order by updated_at desc),'[]') into versions
    from pure_admin.studio_capability_versions v where owner_hash=p_actor_owner_hash;
  select coalesce(jsonb_agg(to_jsonb(e)-'owner_hash'),'[]') into events from (
    select * from pure_admin.studio_capability_events where owner_hash=p_actor_owner_hash order by created_at desc limit 100
  ) e;
  return jsonb_build_object('versions',versions,'events',events);
end;$$;

create function public.pure_admin_studio_capability_stage(p_actor_owner_hash text,p_worker text,p_digest text,p_plan jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare row_data pure_admin.studio_capability_versions;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-capabilities:'||p_actor_owner_hash,0));
  if p_worker is null or p_digest is null or jsonb_typeof(p_plan) is distinct from 'object' or
    (p_plan->>'schema') is distinct from '1' or coalesce(p_plan->>'source','') not in ('pypi','npm') or
    coalesce(p_plan->>'key','') !~ '^(pypi|npm):[a-z0-9_.-]{1,96}:[a-zA-Z0-9_.]{1,192}$' or
    p_plan->>'permission' is distinct from 'offline-only' or p_plan->>'cost' is distinct from 'local' or
    p_plan->'dependencies' is distinct from '[]'::jsonb then
    raise exception using errcode='22023',message='Invalid offline package';
  end if;
  select * into row_data from pure_admin.studio_capability_versions where owner_hash=p_actor_owner_hash
    and worker_id=p_worker and digest=p_digest;
  if found then
    if row_data.plan<>p_plan then raise exception using errcode='PT409',message='Package changed';end if;
  else
    if (select count(*) from pure_admin.studio_capability_versions where owner_hash=p_actor_owner_hash)>=200 then
      raise exception using errcode='54000',message='Catalogue capacity';
    end if;
    insert into pure_admin.studio_capability_versions(owner_hash,worker_id,digest,plan)
      values(p_actor_owner_hash,p_worker,p_digest,p_plan) returning * into row_data;
  end if;
  return to_jsonb(row_data)-'owner_hash';
end;$$;

create function public.pure_admin_studio_capability_change(p_actor_owner_hash text,p_id uuid,p_version int,p_enable boolean)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare row_data pure_admin.studio_capability_versions;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-capabilities:'||p_actor_owner_hash,0));
  select * into row_data from pure_admin.studio_capability_versions where owner_hash=p_actor_owner_hash and id=p_id for update;
  if not found or row_data.version is distinct from p_version or p_enable is null or
    (p_enable and (row_data.state not in ('verified','disabled') or row_data.tested_at is null or row_data.tested_at<now()-interval '30 days')) or
    (not p_enable and row_data.state<>'enabled') then
    raise exception using errcode='PT409',message='Review the current tested version';
  end if;
  if p_enable and exists(select from pure_admin.studio_capability_versions
    where owner_hash=p_actor_owner_hash and state='enabled' and plan->>'key'=row_data.plan->>'key') then
    raise exception using errcode='PT409',message='Disable previous version first';
  end if;
  update pure_admin.studio_capability_versions set state=case when p_enable then 'enabled' else 'disabled' end,
    version=version+1,updated_at=now() where id=p_id returning * into row_data;
  return to_jsonb(row_data)-'owner_hash';
end;$$;

create function pure_admin.studio_capability_gate() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  v pure_admin.studio_capability_versions;
  ref jsonb:=new.route->'extension';
  testing boolean:=new.route->>'operation'='capability-test';
  proof jsonb;
begin
  if new.route->>'engine' is distinct from 'extension' then return new;end if;
  if tg_op='UPDATE' and old.state=new.state then return new;end if;
  select * into v from pure_admin.studio_capability_versions where owner_hash=new.owner_hash and
    id=(ref->>'id')::uuid and worker_id=new.worker_id and digest=ref->>'digest' and plan=ref->'plan' for update;
  if not found or new.route->>'location' is distinct from 'local' or new.route->>'max_usd' is distinct from '0' or
    coalesce(new.route->>'operation','') not in ('capability-test','custom') then
    raise exception using errcode='42501',message='Invalid adapter binding';
  end if;
  if tg_op='INSERT' then
    if v.version is distinct from (ref->>'version')::int or (testing and v.state not in ('candidate','failed','disabled','verified'))
      or (not testing and (v.state<>'enabled' or v.tested_at<now()-interval '30 days')) then
      raise exception using errcode='PT409',message='Capability revision changed';
    end if;
    if testing then
      update pure_admin.studio_capability_versions set state='testing',version=version+1,updated_at=now(),tested_at=null,
        test_job_id=new.id,test_evidence=null where id=v.id;
    end if;
  elsif testing and new.state in ('completed','cancelled','uncertain','failed') then
    if v.test_job_id is distinct from new.id or v.state<>'testing' then
      raise exception using errcode='PT409',message='Different capability test';
    end if;
    if new.state='completed' then
      proof:=(new.result->>'text')::jsonb;
      if proof->>'digest' is distinct from v.digest or proof->>'capability' is distinct from v.id::text or
        proof->>'version' is distinct from v.plan->>'version' or proof->>'status' is distinct from 'verified' or
        proof->>'tests_passed' is distinct from '2' or coalesce((proof->>'inspected')::int,0) not between 1 and 192 then
        raise exception using errcode='22023',message='Missing package verification';
      end if;
    end if;
    update pure_admin.studio_capability_versions set state=case when new.state='completed' then 'verified' else 'failed' end,
      version=version+1,updated_at=now(),test_evidence=case when proof is not null then
      jsonb_build_object('tests_passed',2,'inspected',(proof->>'inspected')::int,'digest',v.digest) else null end,
      tested_at=case when new.state='completed' then now() else null end where id=v.id;
  elsif not testing and new.state in ('running','claimed','completed') and
    (v.state<>'enabled' or v.version is distinct from (ref->>'version')::int or v.tested_at<now()-interval '30 days') then
    new.state:='cancelled';new.cancel_requested:=true;new.finished_at:=now();
    new.result:='{"state":"cancelled","code":"CAPABILITY_DISABLED","cost_usd":0,"basis":"free"}'::jsonb;
  end if;
  return new;
end;$$;
create trigger studio_capability_gate before insert or update of state on pure_admin.studio_compute_jobs
  for each row when (new.route->>'engine'='extension') execute function pure_admin.studio_capability_gate();

revoke all on function pure_admin.studio_capability_gate(),pure_admin.studio_capability_audit(),
  public.pure_admin_studio_capabilities(text),public.pure_admin_studio_capability_stage(text,text,text,jsonb),
  public.pure_admin_studio_capability_change(text,uuid,int,boolean) from public,anon,authenticated;
grant execute on function pure_admin.studio_capability_gate(),pure_admin.studio_capability_audit(),
  public.pure_admin_studio_capabilities(text),public.pure_admin_studio_capability_stage(text,text,text,jsonb),
  public.pure_admin_studio_capability_change(text,uuid,int,boolean) to service_role;
