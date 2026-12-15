-- An acquisition is a pinned set of public files and a local CPU recipe.
-- Existing operator profiles and historical job receipts are unchanged.
create table pure_admin.studio_model_versions(
  id uuid primary key default gen_random_uuid(),
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  worker_id text not null check(worker_id ~ '^[a-z][a-z0-9_-]{0,47}$'),
  digest text not null check(digest ~ '^[a-f0-9]{64}$'),
  plan jsonb not null check(jsonb_typeof(plan)='object' and octet_length(plan::text)<=8192),
  contract jsonb not null check(jsonb_typeof(contract)='object' and octet_length(contract::text)<=2048),
  version int not null default 1 check(version>0),
  state text not null default 'staged' check(state in ('staged','enabled','disabled','archived')),
  tested_at timestamptz,updated_at timestamptz not null default now(),created_at timestamptz not null default now(),
  unique(owner_hash,worker_id,digest),
  check(state<>'enabled' or tested_at is not null)
);
create index studio_model_list on pure_admin.studio_model_versions(owner_hash,worker_id,state);
create table pure_admin.studio_model_events(
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  model_id uuid not null references pure_admin.studio_model_versions(id) on delete cascade,
  version int not null,state text not null,tested_at timestamptz,created_at timestamptz not null default clock_timestamp(),
  primary key(model_id,version)
);
create index studio_model_event_list on pure_admin.studio_model_events(owner_hash,created_at desc);
alter table pure_admin.studio_model_versions enable row level security;
alter table pure_admin.studio_model_events enable row level security;
revoke all on pure_admin.studio_model_versions,pure_admin.studio_model_events from public,anon,authenticated;
grant select,insert,update on pure_admin.studio_model_versions to service_role;
grant select,insert on pure_admin.studio_model_events to service_role;

create function pure_admin.studio_model_audit() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='UPDATE' and (new.owner_hash<>old.owner_hash or new.digest<>old.digest or new.plan<>old.plan or
    new.contract<>old.contract or new.worker_id<>old.worker_id or new.id<>old.id or new.version<>old.version+1) then
    raise exception using errcode='42501',message='Immutable model identity';
  end if;
  insert into pure_admin.studio_model_events(owner_hash,model_id,version,state,tested_at)
    values(new.owner_hash,new.id,new.version,new.state,new.tested_at);
  return null;
end;$$;
create trigger studio_model_audit after insert or update on pure_admin.studio_model_versions
  for each row execute function pure_admin.studio_model_audit();

create function public.pure_admin_studio_model_registry(p_actor_owner_hash text,p_worker text default null) returns jsonb
language plpgsql security invoker stable set search_path=pg_catalog,pg_temp as $$
declare versions jsonb;events jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select coalesce(jsonb_agg(to_jsonb(v)-'owner_hash' order by updated_at desc),'[]') into versions
    from pure_admin.studio_model_versions v where owner_hash=p_actor_owner_hash and
      (p_worker is null or (worker_id=p_worker and state<>'archived'));
  if p_worker is null then
    select coalesce(jsonb_agg(to_jsonb(e)-'owner_hash' order by created_at desc),'[]') into events from
      (select * from pure_admin.studio_model_events where owner_hash=p_actor_owner_hash order by created_at desc limit 100) e;
  end if;
  return jsonb_build_object('versions',versions,'events',coalesce(events,'[]'::jsonb));
end;$$;

create function public.pure_admin_studio_model_stage(p_actor_owner_hash text,p_worker text,p_digest text,p_plan jsonb,
  p_contract jsonb,p_slots int,p_previous int)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare v pure_admin.studio_model_versions; f jsonb; task text:=p_plan->>'task';
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-models:'||p_actor_owner_hash,0));
  if p_worker is null or p_slots is null or p_slots not between 1 and 8 or p_previous is null or p_previous<0 or
    coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' or p_plan->>'worker' is distinct from p_worker or
    p_plan->'schema' is distinct from '1'::jsonb or coalesce(p_plan->>'policy','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_plan->>'document_sha256','') !~ '^[a-f0-9]{64}$' or
    coalesce(task,'') not in ('text-generation','reasoning','coding','vision','embeddings','reranking') or
    jsonb_typeof(p_plan->'files') is distinct from 'array' or
    jsonb_array_length(p_plan->'files')<>(case when task='vision' then 2 else 1 end) or
    p_plan->'files'->0->>'slot' is distinct from 'gguf' or
    (task='vision' and p_plan->'files'->1->>'slot' is distinct from 'projector') or
    p_contract->>'profile' is distinct from ('hf-'||left(p_digest,24)) or
    coalesce(p_contract->>'set','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_contract->>'run','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_contract->>'install','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_contract->>'remove','') !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023',message='Invalid local model plan';
  end if;
  for f in select value from jsonb_array_elements(p_plan->'files') loop
    if coalesce(f->>'sha256','') !~ '^[a-f0-9]{64}$' or coalesce(f->>'revision','') !~ '^[a-f0-9]{40}$' or
      coalesce(f->>'repository','') !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,61}/[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,63}$' or
      coalesce(f->>'file','') !~ '^([a-zA-Z0-9_-][a-zA-Z0-9._-]{0,95}/){0,4}[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,150}\.gguf$' or f->>'file' like '%/../%' or
      coalesce(f->>'license','') !~ '^[a-z0-9][a-z0-9.+-]{0,62}$' or
      coalesce((f->>'size')::bigint,0) not between 1 and 4294967296 then
      raise exception using errcode='22023',message='Invalid model file';
    end if;
  end loop;
  select * into v from pure_admin.studio_model_versions where owner_hash=p_actor_owner_hash
    and worker_id=p_worker and digest=p_digest for update;
  if found then
    if v.plan<>p_plan or v.contract<>p_contract then raise exception using errcode='PT409',message='Model changed';end if;
    if v.state<>'archived' then return to_jsonb(v)-'owner_hash';end if;
  end if;
  if p_previous<>coalesce(v.version,0) then raise exception using errcode='PT409',message='Review the exact version';end if;
  if (select count(*) from pure_admin.studio_model_versions where owner_hash=p_actor_owner_hash and
      worker_id=p_worker and state<>'archived' and plan->>'policy'=p_plan->>'policy')>=p_slots
    or (v.id is null and (select count(*) from pure_admin.studio_model_versions where owner_hash=p_actor_owner_hash)>=200) then
    raise exception using errcode='54000',message='Model capacity';
  end if;
  if v.id is null then
    insert into pure_admin.studio_model_versions(owner_hash,worker_id,digest,plan,contract)
      values(p_actor_owner_hash,p_worker,p_digest,p_plan,p_contract) returning * into v;
  else
    update pure_admin.studio_model_versions set state='staged',version=version+1,updated_at=now(),tested_at=null
      where id=v.id returning * into v;
  end if;
  return to_jsonb(v)-'owner_hash';
end;$$;

-- Ordinary job heartbeats extend worker liveness. They must never extend
-- the validity of a cached model inventory or an older test result.
create function pure_admin.studio_model_report() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  new.health:=new.health||jsonb_build_object('library_reported_at',clock_timestamp());
  return new;
end;$$;
create trigger studio_model_report before insert or update of health on pure_admin.studio_compute_workers
  for each row when (new.health ? 'library') execute function pure_admin.studio_model_report();

create function public.pure_admin_studio_model_change(p_actor_owner_hash text,p_id uuid,p_version int,p_state text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare v pure_admin.studio_model_versions; w pure_admin.studio_compute_workers; installed boolean;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-models:'||p_actor_owner_hash,0));
  select * into v from pure_admin.studio_model_versions where owner_hash=p_actor_owner_hash and id=p_id for update;
  if not found or v.version is distinct from p_version or p_state is null or
    not ((p_state='disabled' and v.state='enabled') or
         (p_state in ('enabled','archived') and v.state in ('staged','disabled'))) then
    raise exception using errcode='PT409',message='Review the current model version';
  end if;
  if p_state<>'disabled' then
    select * into w from pure_admin.studio_compute_workers where owner_hash=p_actor_owner_hash and worker_id=v.worker_id;
    if not found or w.seen_at<=now()-interval '60 seconds' or
      coalesce((w.health->>'library_reported_at')::timestamptz,'-infinity'::timestamptz)<=now()-interval '60 seconds' or
      w.health->>'library' is distinct from v.plan->>'policy' or
      jsonb_typeof(w.health->'sets') is distinct from 'array' or
      w.health->'library_profiles'->>(v.contract->>'profile') is distinct from v.digest then
      raise exception using errcode='PST02',message='Worker has not synchronized this version';
    end if;
    if exists(select 1 from pure_admin.studio_compute_jobs j where j.owner_hash=p_actor_owner_hash and
      j.worker_id=v.worker_id and j.route->'acquisition'->>'id'=v.id::text and
      (j.state in ('queued','claimed','running','uncertain') or
      (j.route->>'engine'='cache' and j.finished_at>=(w.health->>'library_reported_at')::timestamptz))) then
      raise exception using errcode='PT409',message='Review unfinished work';
    end if;
    installed:=exists(select 1 from jsonb_array_elements(w.health->'sets') s where s->>'id'=v.contract->>'set');
    if (p_state='enabled' and (not installed or w.health->'ready'->>(v.contract->>'profile') is distinct from v.contract->>'run'
      or not exists(select 1 from jsonb_array_elements(w.health->'sets') s where s->>'id'=v.contract->>'set' and s->'current'='true'::jsonb)))
      or (p_state='archived' and installed) then
      raise exception using errcode='PT409',message='Check the installed set and current verification';
    end if;
  end if;
  update pure_admin.studio_model_versions set state=p_state,version=version+1,updated_at=now(),
    tested_at=case when p_state='enabled' then (w.health->>'library_reported_at')::timestamptz else tested_at end where id=v.id returning * into v;
  return to_jsonb(v)-'owner_hash';
end;$$;

create function pure_admin.studio_model_gate() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  v pure_admin.studio_model_versions;
  ref jsonb:=new.route->'acquisition';
  act text:=new.route->>'operation';
  role_name text:=case act when 'model-install' then 'install' when 'model-remove' then 'remove' else 'run' end;
begin
  if tg_op='UPDATE' and (old.state=new.state or new.state not in ('claimed','running','completed')) then return new; end if;
  select * into v from pure_admin.studio_model_versions where owner_hash=new.owner_hash and
    id=(ref->>'id')::uuid and worker_id=new.worker_id and digest=ref->>'digest' for share;
  if not found or new.route->>'location' is distinct from 'local' or new.route->'max_usd' is distinct from '0'::jsonb or
    new.route->>'sha256' is distinct from v.plan->'files'->0->>'sha256' or
    new.route->>'fingerprint' is distinct from v.contract->>role_name or
    new.route->>'profile' is distinct from ((v.contract->>'profile')||(case when role_name='run' then '' else '-'||role_name end)) or
    (role_name='run' and (act is distinct from v.plan->>'task' or new.route->>'engine' is distinct from 'compatible')) or
    (role_name<>'run' and (new.route->>'engine' is distinct from 'cache' or new.route->'weights'->>'id' is distinct from v.contract->>'set')) then
    raise exception using errcode='42501',message='Unapproved model route';
  end if;
  if v.version is distinct from (ref->>'version')::int or v.state='archived' or
    (role_name='run') is distinct from (v.state='enabled') then
    if tg_op='INSERT' then raise exception using errcode='PT409',message='Model permission changed';end if;
    new.state:='cancelled';new.cancel_requested:=true;new.finished_at:=now();new.lease_until:=null;
    new.result:='{"state":"cancelled","code":"MODEL_DISABLED","cost_usd":0,"basis":"free"}'::jsonb;
  end if;
  return new;
end;$$;
create trigger studio_model_gate before insert or update of state on pure_admin.studio_compute_jobs
  for each row when (new.route ? 'acquisition') execute function pure_admin.studio_model_gate();

revoke all on function pure_admin.studio_model_audit(),pure_admin.studio_model_gate(),pure_admin.studio_model_report(),
  public.pure_admin_studio_model_registry(text,text),public.pure_admin_studio_model_stage(text,text,text,jsonb,jsonb,int,int),
  public.pure_admin_studio_model_change(text,uuid,int,text) from public,anon,authenticated;
grant execute on function pure_admin.studio_model_audit(),pure_admin.studio_model_gate(),pure_admin.studio_model_report(),
  public.pure_admin_studio_model_registry(text,text),public.pure_admin_studio_model_stage(text,text,text,jsonb,jsonb,int,int),
  public.pure_admin_studio_model_change(text,uuid,int,text) to service_role;
