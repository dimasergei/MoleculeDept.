-- The existing step reservation is the only billing boundary. This ledger
-- survives thread deletion and contains no prompts, arguments or provider keys.
create table pure_admin.studio_resource_policy (
  owner_hash text primary key references pure_admin.accounts(owner_hash) on delete cascade,
  version integer not null default 1 check(version > 0),
  lifetime_usd numeric(16,6) check(lifetime_usd between 0 and 1000000),
  monthly_usd numeric(16,6) check(monthly_usd between 0 and 1000000),
  daily_usd numeric(16,6) check(daily_usd between 0 and 1000000),
  job_usd numeric(16,6) check(job_usd between 0 and 100),
  gpu_enabled boolean not null default false,
  concurrency integer not null default 1 check(concurrency between 1 and 16),
  runtime_seconds integer not null default 600 check(runtime_seconds between 10 and 86400),
  download_bytes bigint not null default 0 check(download_bytes between 0 and 68719476736),
  storage_bytes bigint not null default 0 check(storage_bytes between 0 and 1099511627776),
  updated_at timestamptz not null default now(),
  check(download_bytes<=storage_bytes),
  check(not gpu_enabled or (lifetime_usd is not null and monthly_usd is not null and daily_usd is not null and job_usd is not null))
);
create table pure_admin.studio_resource_audit (
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  version integer not null,
  limits jsonb not null,
  created_at timestamptz not null default now(),
  primary key(owner_hash,version)
);
alter table pure_admin.studio_resource_audit enable row level security;
revoke all on pure_admin.studio_resource_audit from public,anon,authenticated;
grant select,insert on pure_admin.studio_resource_audit to service_role;
create table pure_admin.studio_usage (
  step_id uuid primary key,
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  run_id uuid not null,
  category text not null check(category in ('model','tool','compute')),
  label text not null,
  reserved_usd numeric not null check(reserved_usd>=0),
  booked_usd numeric check(booked_usd>=0),
  basis text not null check(basis in ('reserved','provider','estimate','free','unresolved','historical','reconciled')),
  started_at timestamptz not null,
  finished_at timestamptz
);
create index studio_usage_period on pure_admin.studio_usage(owner_hash,started_at desc);
create index studio_usage_run on pure_admin.studio_usage(owner_hash,run_id);
create index studio_usage_cost on pure_admin.studio_usage(owner_hash,started_at) where reserved_usd>0 or booked_usd>0;
alter table pure_admin.studio_resource_policy enable row level security;
alter table pure_admin.studio_usage enable row level security;
revoke all on pure_admin.studio_resource_policy,pure_admin.studio_usage from public,anon,authenticated;
grant select,insert,update on pure_admin.studio_resource_policy,pure_admin.studio_usage to service_role;

create function pure_admin.studio_meter_step() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  actor text;
  limits pure_admin.studio_resource_policy;
  incurred numeric;
  run_committed numeric;
  daily numeric;
  monthly numeric;
  basis_name text;
begin
  if tg_op='INSERT' then
    select owner_hash,reserved_usd+spent_usd into strict actor,run_committed from pure_admin.studio_runs where id=new.run_id;
    if new.reserved_usd>0 then
      -- Serialize reservations across different conversations and workers.
      perform pg_advisory_xact_lock(hashtextextended('studio-resource:'||actor,0));
      select * into limits from pure_admin.studio_resource_policy where owner_hash=actor;
      if found then
        select coalesce(sum(coalesce(booked_usd,reserved_usd)),0),
          coalesce(sum(coalesce(booked_usd,reserved_usd)) filter(where booked_usd is null or started_at>=date_trunc('day',now(),'UTC')),0),
          coalesce(sum(coalesce(booked_usd,reserved_usd)) filter(where booked_usd is null or started_at>=date_trunc('month',now(),'UTC')),0)
          into incurred,daily,monthly from pure_admin.studio_usage
          where owner_hash=actor and (reserved_usd>0 or booked_usd>0);
        if run_committed+new.reserved_usd>limits.job_usd or incurred+new.reserved_usd>limits.lifetime_usd
            or daily+new.reserved_usd>limits.daily_usd or monthly+new.reserved_usd>limits.monthly_usd then
          raise exception using errcode='PST01',message='Resource budget exhausted';
        end if;
      end if;
    end if;
    insert into pure_admin.studio_usage(step_id,owner_hash,run_id,category,label,reserved_usd,basis,started_at)
      values(new.id,actor,new.run_id,case when new.kind='tool' and new.name in ('compute_run','compute_run_paid') then 'compute' else new.kind end,
        new.name,new.reserved_usd,'reserved',new.created_at);
  else
    if new.status='started' then return new; end if;
    basis_name := case
      when new.status='unknown' or new.actual_usd is null then 'unresolved'
      when new.actual_usd=0 then 'free'
      -- OpenAI's adapter derives an upper bound from tokens and published
      -- rates. Only the Venice adapter can return a provider dollar cost.
      when new.kind='model' and new.name like 'openai/%' then 'estimate'
      -- Only Studio's own Venice image adapter issues this receipt. An
      -- arbitrary tool cannot promote its quote to a reported charge.
      when new.kind='tool' and new.name in ('generate_image','generate_image_paid')
        and new.result#>>'{receipt,provider}'='venice' and new.result#>>'{receipt,cost_source}'='provider'
        and new.result->'cost_usd'=to_jsonb(new.actual_usd) then 'provider'
      when (new.kind='tool' and new.name in ('compute_run','compute_run_paid') and new.result->>'billing_source'='provider') or
        (new.kind='model' and jsonb_typeof(new.result#>'{usage,cost}')='number') then 'provider'
      else 'estimate' end;
    update pure_admin.studio_usage set booked_usd=new.actual_usd,finished_at=new.finished_at,basis=basis_name
      where step_id=new.id and basis='reserved';
  end if;
  return new;
end; $$;

create trigger studio_meter_steps after insert or update of status on pure_admin.studio_run_steps
  for each row execute function pure_admin.studio_meter_step();

-- Import previously recorded charges without inventing a distinction between
-- reported and estimated costs. No earlier ledger or balance is overwritten.
insert into pure_admin.studio_usage(step_id,owner_hash,run_id,category,label,reserved_usd,booked_usd,basis,started_at,finished_at)
  select s.id,r.owner_hash,s.run_id,s.kind,s.name,s.reserved_usd,s.actual_usd,
    case when s.status='started' then 'reserved' when s.status='unknown' then 'unresolved' else 'historical' end,
    s.created_at,s.finished_at
  from pure_admin.studio_run_steps s join pure_admin.studio_runs r on r.id=s.run_id
  where s.reserved_usd>0 or s.actual_usd>0
  on conflict(step_id) do nothing;

create function public.pure_admin_studio_resource_settings(p_actor_owner_hash text,p_version integer default null,p_limits jsonb default null)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare limits pure_admin.studio_resource_policy; totals jsonb; by_label jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_limits is not null then
    if jsonb_typeof(p_limits)<>'object' or p_version is null or p_version<0 then
      raise exception using errcode='22023',message='Invalid resource policy';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('studio-resource:'||p_actor_owner_hash,0));
    select * into limits from pure_admin.studio_resource_policy where owner_hash=p_actor_owner_hash;
    if coalesce(limits.version,0)<>p_version then raise exception using errcode='PT409',message='Policy changed'; end if;
    insert into pure_admin.studio_resource_policy(owner_hash,version,lifetime_usd,monthly_usd,daily_usd,job_usd,
      gpu_enabled,concurrency,runtime_seconds,download_bytes,storage_bytes)
    values(p_actor_owner_hash,p_version+1,(p_limits->>'lifetime_usd')::numeric,(p_limits->>'monthly_usd')::numeric,
      (p_limits->>'daily_usd')::numeric,(p_limits->>'job_usd')::numeric,(p_limits->>'gpu_enabled')::boolean,
      (p_limits->>'concurrency')::integer,(p_limits->>'runtime_seconds')::integer,
      (p_limits->>'download_bytes')::bigint,(p_limits->>'storage_bytes')::bigint)
    on conflict(owner_hash) do update set version=excluded.version,lifetime_usd=excluded.lifetime_usd,
      monthly_usd=excluded.monthly_usd,daily_usd=excluded.daily_usd,job_usd=excluded.job_usd,
      gpu_enabled=excluded.gpu_enabled,concurrency=excluded.concurrency,runtime_seconds=excluded.runtime_seconds,
      download_bytes=excluded.download_bytes,storage_bytes=excluded.storage_bytes,updated_at=now();
    insert into pure_admin.studio_resource_audit(owner_hash,version,limits)
      select owner_hash,version,to_jsonb(p)-'owner_hash' from pure_admin.studio_resource_policy p where owner_hash=p_actor_owner_hash;
  end if;
  select * into limits from pure_admin.studio_resource_policy where owner_hash=p_actor_owner_hash;
  select jsonb_build_object(
    'booked_usd',coalesce(sum(booked_usd),0),'reserved_usd',coalesce(sum(reserved_usd) filter(where booked_usd is null),0),
    'provider_usd',coalesce(sum(booked_usd) filter(where basis in ('provider','reconciled')),0),
    'estimated_usd',coalesce(sum(booked_usd) filter(where basis='estimate'),0),
    'historical_usd',coalesce(sum(booked_usd) filter(where basis='historical'),0),
    'day_committed_usd',coalesce(sum(coalesce(booked_usd,reserved_usd)) filter(where booked_usd is null or started_at>=date_trunc('day',now(),'UTC')),0),
    'month_committed_usd',coalesce(sum(coalesce(booked_usd,reserved_usd)) filter(where booked_usd is null or started_at>=date_trunc('month',now(),'UTC')),0)
  ) into totals from pure_admin.studio_usage where owner_hash=p_actor_owner_hash and (reserved_usd>0 or booked_usd>0);
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into by_label from (
    select category,label,count(*) as calls,coalesce(sum(booked_usd),0) as booked_usd,
      coalesce(sum(reserved_usd) filter(where booked_usd is null),0) as held_usd,
      round(avg(extract(epoch from finished_at-started_at))::numeric,2) as mean_seconds
    from pure_admin.studio_usage where owner_hash=p_actor_owner_hash and started_at>=now()-interval '30 days'
    group by category,label order by sum(coalesce(booked_usd,reserved_usd)) desc,count(*) desc limit 50
  ) x;
  return jsonb_build_object('policy',case when limits.owner_hash is null then null else to_jsonb(limits)-'owner_hash' end,
    'totals',totals,'last_30_days',by_label);
end; $$;

revoke all on function pure_admin.studio_meter_step(), public.pure_admin_studio_resource_settings(text,integer,jsonb) from public,anon,authenticated;
grant execute on function pure_admin.studio_meter_step(), public.pure_admin_studio_resource_settings(text,integer,jsonb) to service_role;
