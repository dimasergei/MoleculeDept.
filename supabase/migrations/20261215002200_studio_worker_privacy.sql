-- Keep owner-visible, direct worker turns out of future automatic model
-- context. Retain sequence positions so provenance checks still address the
-- original messages. A deliberate new attachment is a new input.
create function pure_admin.studio_worker_provenance() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare model_id text;
begin
  select routing->>'model_id' into model_id from pure_admin.studio_runs
    where id=new.run_id and owner_hash=new.owner_hash and thread_id=new.thread_id;
  if model_id like 'studio-compute/%' then
    new.message:=new.message||jsonb_build_object('model',model_id);
  end if;
  return new;
end; $$;
create trigger studio_worker_provenance before insert on pure_admin.studio_messages
  for each row when (new.run_id is not null) execute function pure_admin.studio_worker_provenance();
revoke all on function pure_admin.studio_worker_provenance() from public,anon,authenticated;
grant execute on function pure_admin.studio_worker_provenance() to service_role;

create or replace function public.pure_admin_studio_run_get(p_actor_owner_hash text,p_run_id uuid)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare r pure_admin.studio_runs; m jsonb; prior jsonb; prior_count int;
begin
  r:=pure_admin.work_run_lock(p_actor_owner_hash,p_run_id);
  select coalesce(jsonb_agg(message order by seq),'[]') into m from pure_admin.studio_messages
    where owner_hash=p_actor_owner_hash and thread_id=r.thread_id and seq<=r.last_message_seq;
  with candidates as (
    select f.id,max(previous.created_at) latest from pure_admin.studio_runs previous
    cross join lateral unnest(previous.attachment_ids) attachment(id)
    join pure_admin.studio_files f on f.id=attachment.id and f.owner_hash=p_actor_owner_hash and f.status='ready'
    where previous.owner_hash=p_actor_owner_hash and previous.thread_id=r.thread_id and previous.id<>r.id
      and previous.last_message_seq<r.last_message_seq and not (f.id=any(r.attachment_ids))
      and coalesce(previous.routing->>'model_id','') not like 'studio-compute/%' group by f.id
  ),ordered as(select id,latest,row_number() over(order by latest desc,id) n from candidates)
  select coalesce(jsonb_agg(id order by latest desc,id) filter(where n<=100),'[]'),count(*) into prior,prior_count from ordered;
  return jsonb_build_object('run',pure_admin.work_run_json(r.id),'messages',m,'checkpoint',r.checkpoint-'context',
    'context',coalesce(r.checkpoint->'context','{}')||jsonb_build_object('prior_attachment_ids',prior,'prior_attachments_omitted',prior_count>100));
end; $$;

-- Preserve the direct route on the copied messages in a reply branch. All
-- other branch messages keep the original compact shape.
create or replace function public.pure_admin_studio_branch_thread(p_actor_owner_hash text,p_thread_id uuid,
  p_expected_version integer,p_index integer,p_mode text) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare t pure_admin.studio_threads; msgs jsonb; child uuid; prefix jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select * into t from pure_admin.studio_threads where owner_hash=p_actor_owner_hash and id=p_thread_id for share;
  if not found then raise exception using errcode='P0002'; end if;
  if t.version is distinct from p_expected_version or t.active_request is not null or t.active_run_id is not null
    then raise exception using errcode='PT409'; end if;
  msgs:=pure_admin.studio_thread_json(t.id)->'messages';
  if p_index is null or p_index<0 or p_index>=jsonb_array_length(msgs) or (msgs->p_index->>'role') is distinct from 'assistant'
    or p_mode is null or p_mode not in ('work','chat') then raise exception using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('role',v->>'role','content',v->>'content','created_at',v->>'created_at',
      'status',coalesce(v->>'status','completed'))||
      case when v->>'model' like 'studio-compute/%' then jsonb_build_object('model',v->>'model') else '{}'::jsonb end order by n)
    into prefix from jsonb_array_elements(msgs) with ordinality a(v,n) where n<=p_index+1 and v->>'role' in ('user','assistant');
  if jsonb_array_length(prefix)>200 or octet_length(prefix::text)>262144 then raise exception using errcode='54000'; end if;
  child:=(public.pure_admin_studio_save_thread(p_actor_owner_hash,null,null,left('Branch · '||t.title,120),t.focus,'',t.context)->>'id')::uuid;
  update pure_admin.studio_threads set messages=prefix,project_id=t.project_id,
    branch_info=jsonb_build_object('id',t.id,'title',t.title,'count',jsonb_array_length(prefix),'mode',p_mode) where id=child;
  return pure_admin.studio_thread_json(child);
end; $$;
revoke all on function public.pure_admin_studio_run_get(text,uuid),
  public.pure_admin_studio_branch_thread(text,uuid,integer,integer,text) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_run_get(text,uuid),
  public.pure_admin_studio_branch_thread(text,uuid,integer,integer,text) to service_role;
