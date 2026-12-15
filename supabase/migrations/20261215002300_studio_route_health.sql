-- Aggregate existing model step outcomes without retaining another copy of
-- messages, prompts, provider errors, tool arguments or customer data.
create index if not exists studio_usage_route_health on pure_admin.studio_usage(owner_hash,finished_at desc)
  include (step_id,label) where category='model' and finished_at is not null;
create function public.pure_admin_studio_route_health(p_actor_owner_hash text) returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare observations jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  with recent as (
    select step_id,label,finished_at,started_at from pure_admin.studio_usage
    where owner_hash=p_actor_owner_hash and category='model' and finished_at>now()-interval '30 days'
    order by finished_at desc,step_id limit 10000
  ), attempts as (
    select u.label,u.finished_at,
      greatest(0,extract(epoch from u.finished_at-u.started_at)*1000) as elapsed_ms,
      (s.status='completed') as succeeded,
      row_number() over(partition by u.label order by u.finished_at desc,u.step_id) as position
    from recent u join pure_admin.studio_run_steps s on s.id=u.step_id
    where s.status='completed' or (s.status='failed' and s.result#>>'{error,code}' in (
      'PROVIDER_UNAVAILABLE','PROVIDER_TIMEOUT','PROVIDER_RATE_LIMITED','PROVIDER_RESPONSE',
      'PROVIDER_ACCESS','FREE_AUTO_TIMEOUT','MODEL_UNAVAILABLE','FREE_CAPACITY_UNAVAILABLE'))
  ), summary as (
    select label,count(*) filter(where succeeded) as successes,count(*) filter(where not succeeded) as failures,
      round(avg(elapsed_ms) filter(where succeeded)) as mean_ms,max(finished_at) filter(where succeeded) as verified_at,
      case when count(*) filter(where position<=3 and not succeeded)=3 and max(finished_at)>now()-interval '5 minutes'
        then max(finished_at)+interval '5 minutes' end as cooldown_until
    from attempts where position<=50 group by label order by max(finished_at) desc limit 500
  )
  select coalesce(jsonb_object_agg(label,to_jsonb(summary)-'label'),'{}'::jsonb) into observations from summary;
  return observations;
end; $$;
revoke all on function public.pure_admin_studio_route_health(text) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_route_health(text) to service_role;
