-- Owner-visible receipts contain no tool arguments, source paths or conversation text.
create index studio_usage_recent on pure_admin.studio_usage(owner_hash,started_at desc,step_id desc);
create index studio_usage_held on pure_admin.studio_usage(owner_hash,started_at desc,step_id desc)
  where booked_usd is null and reserved_usd>0;

-- Local replies are created on the owner's device. Record zero provider spend
-- only when the owner actually saves the turn. Duration is device-reported.
create function pure_admin.studio_saved_device_usage() returns trigger language plpgsql
security invoker set search_path=pg_catalog,pg_temp as $$
declare
  msg jsonb:=new.messages->-1;
  elapsed jsonb:=msg#>'{usage,local_elapsed_ms}';
  submitted jsonb:='{}';
begin
  if msg->>'role' is distinct from 'assistant' or msg->>'status' is distinct from 'completed'
    or msg->>'request_id' is distinct from old.active_request::text or msg->>'model' is distinct from new.model
    or not exists(select from pure_admin.studio_requests r where r.owner_hash=new.owner_hash
      and r.request_id=old.active_request and r.thread_id=new.id and r.model=new.model and r.status='completed')
    then return new; end if;
  if jsonb_typeof(elapsed)='number' and elapsed::text~'^[0-9]{1,9}$' and elapsed<='604800000'::jsonb then
    submitted:=jsonb_build_object('runtime_ms',elapsed);
  end if;
  insert into pure_admin.studio_usage(step_id,owner_hash,run_id,service,service_request_id,authorized_usd,
    category,label,reserved_usd,booked_usd,basis,started_at,finished_at,counters)
    values(gen_random_uuid(),new.owner_hash,old.active_request,'device',old.active_request,0,
      'model','Local model',0,0,'free',now(),now(),submitted)
    on conflict(owner_hash,service,service_request_id) where service is not null do nothing;
  return new;
end; $$;
create trigger studio_saved_device_usage after update of active_request on pure_admin.studio_threads
  for each row when (old.active_request is not null and new.active_request is null and new.model like 'local/%')
  execute function pure_admin.studio_saved_device_usage();

-- Keep the reviewed operation and profile visible even after job cleanup.
-- Omit arbitrary tool names, text, model paths and worker configuration.
alter table pure_admin.studio_usage add column operation text check(operation~'^[a-z][a-z0-9_-]{0,47}$'),
  add column profile text check(profile~'^[a-z][a-z0-9_-]{0,47}$');
create function pure_admin.studio_usage_operation() returns trigger language plpgsql
security invoker set search_path=pg_catalog,pg_temp as $$
declare op text:=new.request#>>'{compute,operation}'; p text:=new.request#>>'{compute,profile}';
begin
  if op~'^[a-z][a-z0-9_-]{0,47}$' and p~'^[a-z][a-z0-9_-]{0,47}$' then
    update pure_admin.studio_usage set operation=op,profile=p where step_id=new.id and category='compute';
  end if;
  return new;
end; $$;
create trigger studio_usage_operation after insert on pure_admin.studio_run_steps
  for each row when (new.kind='tool' and new.name in ('compute_run','compute_run_paid'))
  execute function pure_admin.studio_usage_operation();

-- Copy only verified numeric fields from the step result, including before
-- a thread is deleted. PostgreSQL orders this after studio_meter_steps.
create function pure_admin.studio_step_counters() returns trigger language plpgsql
security invoker set search_path=pg_catalog,pg_temp as $$
declare data jsonb; counts jsonb;
begin
  if new.kind='model' then
    data:=jsonb_build_object('input_tokens',new.result#>'{usage,prompt_tokens}',
      'output_tokens',new.result#>'{usage,completion_tokens}');
  elsif new.kind='tool' and new.name in ('compute_run','compute_run_paid') then
    data:=new.result#>'{receipt,metrics}';
  end if;
  if jsonb_typeof(data) is distinct from 'object' then return new; end if;
  select jsonb_object_agg(key,value) into counts from jsonb_each(data)
    where key in ('runtime_ms','gpu_ms','billed_ms','download_bytes','uploaded_bytes','input_bytes','storage_bytes',
      'gpu_count','input_tokens','output_tokens','frames','sample_rate')
      and jsonb_typeof(value)='number' and value::text~'^[0-9]{1,16}$' and value<='9007199254740991'::jsonb;
  if counts is not null then update pure_admin.studio_usage set counters=counts where step_id=new.id; end if;
  return new;
end; $$;
create trigger studio_step_counters after update of status on pure_admin.studio_run_steps
  for each row when (old.status='started' and new.status<>'started') execute function pure_admin.studio_step_counters();

create function public.pure_admin_studio_usage_history(p_actor_owner_hash text,p_scope text default 'all',p_before uuid default null)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare at_time timestamptz; batch jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_scope is null or p_scope not in ('all','held','charged','device','chat','voice','compute','model','tool') then
    raise exception using errcode='22023',message='Invalid usage scope'; end if;
  if p_before is not null then
    select started_at into at_time from pure_admin.studio_usage where owner_hash=p_actor_owner_hash and step_id=p_before;
    if not found then raise exception using errcode='P0002'; end if;
  end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.started_at desc,r.id desc),'[]') into batch from (
    select step_id as id,started_at,finished_at,category,service,left(label,200) as label,reserved_usd,booked_usd,basis,counters,operation,profile,
      (basis='unresolved' or (service in ('chat','voice') and basis='reserved' and started_at<now()-interval '10 minutes')) is true as review
    from pure_admin.studio_usage where owner_hash=p_actor_owner_hash
      and (p_before is null or (started_at,step_id)<(at_time,p_before))
      and (p_scope='all' or (p_scope='held' and booked_usd is null and reserved_usd>0)
        or (p_scope='charged' and booked_usd>0) or p_scope=service or (service is null and p_scope=category))
    order by started_at desc,step_id desc limit 21
  ) r;
  return jsonb_build_object('rows',batch-20,'next',case when jsonb_array_length(batch)=21 then batch#>>'{19,id}' end);
end; $$;
revoke all on function pure_admin.studio_saved_device_usage(), pure_admin.studio_step_counters(), pure_admin.studio_usage_operation(),
  public.pure_admin_studio_usage_history(text,text,uuid) from public,anon,authenticated;
grant execute on function pure_admin.studio_saved_device_usage(), pure_admin.studio_step_counters(), pure_admin.studio_usage_operation(),
  public.pure_admin_studio_usage_history(text,text,uuid) to service_role;
