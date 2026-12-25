-- Studio reads replies aloud with Kokoro on Venice instead of OpenAI's voice.
-- Only the accepted voice price changes. The earlier one stays valid, so that a
-- rollback of the site keeps working. Grants are kept by create or replace.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

create or replace function public.pure_admin_studio_service_begin(
  p_actor_owner_hash text,p_service text,p_request_id uuid,p_group_id uuid,p_model text,
  p_reserve_usd numeric,p_authorized_usd numeric
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  limits pure_admin.studio_resource_policy;
  charge uuid:=gen_random_uuid();
  period_start timestamptz;
  committed numeric;
  lifetime numeric;
  daily numeric;
  monthly numeric;
  prior_limit numeric;
  active int;
  recent int;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_service is null or p_service not in ('voice','chat') or p_request_id is null or p_group_id is null
    or p_model is null or char_length(p_model) not between 1 and 200 or p_model ~ '[[:cntrl:]]'
    or p_reserve_usd is null or p_reserve_usd<>round(p_reserve_usd,6) or p_reserve_usd not between 0 and 1000000
    or p_authorized_usd is null or p_authorized_usd<>round(p_authorized_usd,6)
    or p_authorized_usd not between p_reserve_usd and 1000000 then
    raise exception using errcode='22023',message='Invalid Studio service reservation';
  end if;
  if p_service='chat' then
    if p_request_id<>p_group_id or not exists(select 1 from pure_admin.studio_requests
       where owner_hash=p_actor_owner_hash and request_id=p_request_id and status='running' and model=p_model) then
      raise exception using errcode='PT409',message='Inactive Studio request';
    end if;
  elsif (p_model,p_reserve_usd) not in (('tts-kokoro',0.01),('gpt-realtime-2.1-mini',0.16)) or p_authorized_usd>100 then
    raise exception using errcode='22023',message='Unverified voice rate';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-resource:'||p_actor_owner_hash,0));
  if exists(select 1 from pure_admin.studio_usage where owner_hash=p_actor_owner_hash and service=p_service and service_request_id=p_request_id)
    then raise exception using errcode='PT409',message='Duplicate Studio service request'; end if;

  select min(started_at),min(authorized_usd),coalesce(sum(coalesce(booked_usd,reserved_usd)),0)
    into period_start,prior_limit,committed from pure_admin.studio_usage
    where owner_hash=p_actor_owner_hash and service=p_service and run_id=p_group_id;
  if prior_limit is not null and (prior_limit<>p_authorized_usd or period_start<=now()-interval '30 minutes') then
    raise exception using errcode='PT409',message='Review the Studio service limit again';
  end if;
  if p_service='voice' then
    select count(*) filter(where finished_at is null),count(*) into active,recent from pure_admin.studio_usage
      where owner_hash=p_actor_owner_hash and service='voice' and started_at>now()-interval '60 seconds';
    if active>=2 or recent>=24 then raise exception using errcode='PT429',message='Voice is busy'; end if;
  end if;
  if committed+p_reserve_usd>p_authorized_usd then
    raise exception using errcode='PST01',message='Service budget exhausted';
  end if;
  select * into limits from pure_admin.studio_resource_policy where owner_hash=p_actor_owner_hash;
  if found and p_reserve_usd>0 then
    select coalesce(sum(coalesce(booked_usd,reserved_usd)),0),
      coalesce(sum(coalesce(booked_usd,reserved_usd)) filter(where booked_usd is null or started_at>=date_trunc('day',now(),'UTC')),0),
      coalesce(sum(coalesce(booked_usd,reserved_usd)) filter(where booked_usd is null or started_at>=date_trunc('month',now(),'UTC')),0)
      into lifetime,daily,monthly from pure_admin.studio_usage
      where owner_hash=p_actor_owner_hash and (reserved_usd>0 or booked_usd>0);
    if committed+p_reserve_usd>limits.job_usd or lifetime+p_reserve_usd>limits.lifetime_usd
       or daily+p_reserve_usd>limits.daily_usd or monthly+p_reserve_usd>limits.monthly_usd then
      raise exception using errcode='PST01',message='Resource budget exhausted';
    end if;
  end if;
  insert into pure_admin.studio_usage(step_id,owner_hash,run_id,service,service_request_id,authorized_usd,
    category,label,reserved_usd,basis,started_at)
    values(charge,p_actor_owner_hash,p_group_id,p_service,p_request_id,p_authorized_usd,
      'model',p_service||'/'||p_model,p_reserve_usd,'reserved',now());
  return jsonb_build_object('id',charge,'basis','reserved');
end; $$;

commit;
