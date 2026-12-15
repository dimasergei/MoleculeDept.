-- Immutable owner-approved collection definitions, a limited historical record
-- and durable leases. No stored credentials or HTML. Crawls use public HTTPS.
create table pure_admin.studio_research(
  id uuid primary key,owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  spec jsonb not null check(jsonb_typeof(spec)='object' and octet_length(spec::text)<=6144),
  project_id uuid references pure_admin.studio_projects(id) on delete cascade,
  file_id uuid references pure_admin.studio_files(id) on delete cascade,
  thread_id uuid references pure_admin.studio_threads(id) on delete cascade,
  version int not null default 1 check(version>0),
  interval_minutes int check(interval_minutes between 60 and 43200),next_check timestamptz,
  last_check timestamptz,last_error text,failures int not null default 0 check(failures>=0),
  approved_at timestamptz not null default now(),
  unique(owner_hash,id),
  check((spec->>'type'='browser')=(thread_id is not null)),
  check(interval_minutes is null or (file_id is null and thread_id is null))
);
create index studio_research_due on pure_admin.studio_research(owner_hash,next_check) where next_check is not null;
create index studio_research_file on pure_admin.studio_research(file_id) where file_id is not null;
create index studio_research_thread on pure_admin.studio_research(thread_id) where thread_id is not null;
create table pure_admin.studio_research_snapshots(
  id uuid primary key default gen_random_uuid(),owner_hash text not null,pipeline_id uuid not null,
  fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),
  evidence jsonb not null check(jsonb_typeof(evidence)='object' and octet_length(evidence::text)<=262144),
  captured_at timestamptz not null default now(),
  unique(owner_hash,id),unique(pipeline_id,fingerprint),
  foreign key(owner_hash,pipeline_id) references pure_admin.studio_research(owner_hash,id) on delete cascade
);
create index studio_research_snapshot_list on pure_admin.studio_research_snapshots(owner_hash,pipeline_id,captured_at desc);
create table pure_admin.studio_research_checks(
  owner_hash text not null,request_id uuid not null,pipeline_id uuid not null,version int not null,
  state text not null check(state in ('started','changed','unchanged','failed','expired')),
  scheduled boolean not null,started_at timestamptz not null default now(),finished_at timestamptz,
  snapshot_id uuid,error_code text,requests int,network_bytes int,
  primary key(owner_hash,request_id),
  foreign key(owner_hash,pipeline_id) references pure_admin.studio_research(owner_hash,id) on delete cascade,
  foreign key(owner_hash,snapshot_id) references pure_admin.studio_research_snapshots(owner_hash,id) on delete cascade
);
create unique index studio_research_lease on pure_admin.studio_research_checks(pipeline_id) where state='started';
create index studio_research_check_list on pure_admin.studio_research_checks(owner_hash,pipeline_id,started_at desc);
create table pure_admin.studio_research_hosts(
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  origin text not null check(length(origin) between 8 and 280),available_at timestamptz not null,
  primary key(owner_hash,origin)
);
alter table pure_admin.studio_research enable row level security;
alter table pure_admin.studio_research_snapshots enable row level security;
alter table pure_admin.studio_research_checks enable row level security;
alter table pure_admin.studio_research_hosts enable row level security;
revoke all on pure_admin.studio_research,pure_admin.studio_research_snapshots,pure_admin.studio_research_checks,
  pure_admin.studio_research_hosts from public,anon,authenticated;
grant select,insert,update,delete on pure_admin.studio_research,pure_admin.studio_research_checks,
  pure_admin.studio_research_hosts to service_role;
grant select,insert on pure_admin.studio_research_snapshots to service_role;

create function public.pure_admin_studio_research_slot(p_actor_owner_hash text,p_origin text,p_delay int,p_hold boolean)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare slot timestamptz;stamp timestamptz;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  if p_origin is null or p_origin!~'^https://[a-z0-9.\-]+$' or p_delay is null or p_delay not between 1000 and 86400000 or p_hold is null then
    raise exception using errcode='22023',message='Invalid research host';end if;
  perform pg_advisory_xact_lock(hashtextextended('research-hosts:'||p_actor_owner_hash,0));
  stamp:=clock_timestamp();
  delete from pure_admin.studio_research_hosts where owner_hash=p_actor_owner_hash and available_at<stamp-interval '2 days';
  select available_at into slot from pure_admin.studio_research_hosts where owner_hash=p_actor_owner_hash and origin=p_origin;
  if not p_hold and slot>stamp then return jsonb_build_object('granted',false,'wait_ms',ceil(extract(epoch from(slot-stamp))*1000));end if;
  insert into pure_admin.studio_research_hosts(owner_hash,origin,available_at)
    values(p_actor_owner_hash,p_origin,greatest(slot,stamp+p_delay*interval '1 ms'))
    on conflict(owner_hash,origin) do update set available_at=excluded.available_at;
  return jsonb_build_object('granted',not p_hold);
end;$$;

create function public.pure_admin_studio_research_register(p_actor_owner_hash text,p_id uuid,p_spec jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  p pure_admin.studio_research;proj uuid:=(p_spec->>'project_id')::uuid;
  file_ uuid:=(p_spec->>'file_id')::uuid;thread_ uuid:=(p_spec->>'thread_id')::uuid;
  kind text:=p_spec->>'type';
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-research:'||p_actor_owner_hash,0));
  if p_id is null or jsonb_typeof(p_spec) is distinct from 'object' or coalesce(kind,'') not in
    ('page','crawl','sitemap','browser','json','csv','document','file-json','file-csv') or
    coalesce(length(p_spec->>'name'),0) not between 1 and 100 or
    (kind in ('document','file-json','file-csv'))<>(file_ is not null) or
    (file_ is null and coalesce(p_spec->>'url','')!~'^https://[a-z0-9.\-]+/') then
    raise exception using errcode='22023',message='Invalid definition';
  end if;
  select * into p from pure_admin.studio_research where id=p_id and owner_hash=p_actor_owner_hash;
  if found then
    if p.spec<>p_spec then raise exception using errcode='PT409',message='Other research definition';end if;
    return to_jsonb(p)-'owner_hash';
  end if;
  if (select count(*) from pure_admin.studio_research where owner_hash=p_actor_owner_hash)>=50 then
    raise exception using errcode='54000',message='Research pipeline capacity';end if;
  if proj is not null and not exists(select from pure_admin.studio_projects where owner_hash=p_actor_owner_hash and id=proj and not archived)
    or file_ is not null and not exists(select from pure_admin.studio_files where owner_hash=p_actor_owner_hash and id=file_
      and project_id is not distinct from proj and status='ready' and extraction_status='ready' and not extraction_truncated)
    or thread_ is not null and not exists(select from pure_admin.studio_threads where owner_hash=p_actor_owner_hash and id=thread_
      and project_id is not distinct from proj) then
    raise exception using errcode='P0002',message='Unavailable source';
  end if;
  insert into pure_admin.studio_research(id,owner_hash,spec,project_id,file_id,thread_id)
    values(p_id,p_actor_owner_hash,p_spec,proj,file_,thread_) returning * into p;
  return to_jsonb(p)-'owner_hash';
end;$$;

create function public.pure_admin_studio_research_manage(p_actor_owner_hash text,p_id uuid,p_version int,p_action text,p_minutes int)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare p pure_admin.studio_research;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select * into p from pure_admin.studio_research where id=p_id and owner_hash=p_actor_owner_hash for update;
  if not found or p.version is distinct from p_version or coalesce(p_action,'') not in ('delete','schedule','pause') then
    raise exception using errcode='PT409',message='Review the current definition';end if;
  if p_action='delete' then
    delete from pure_admin.studio_research where id=p.id;
    return '{"deleted":true}'::jsonb;
  end if;
  if p_action='schedule' and (p.file_id is not null or p.thread_id is not null or p_minutes is null or
    p_minutes not between 60 and 43200 or not exists(select from pure_admin.studio_research_checks
      where pipeline_id=p.id and state in ('changed','unchanged'))) then
    raise exception using errcode='22023',message='Test this source before scheduling';end if;
  update pure_admin.studio_research set version=version+1,
    interval_minutes=case when p_action='schedule' then p_minutes end,
    next_check=case when p_action='schedule' then now()+p_minutes*interval '1 minute' end,failures=0
    where id=p.id returning * into p;
  update pure_admin.studio_research_checks set state='expired',finished_at=now(),error_code='CONFIGURATION_CHANGED'
    where pipeline_id=p.id and state='started';
  return to_jsonb(p)-'owner_hash';
end;$$;

create function public.pure_admin_studio_research_list(p_actor_owner_hash text,p_due boolean)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare items jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select coalesce(jsonb_agg((to_jsonb(p)-'owner_hash')||jsonb_build_object(
    'checks',coalesce((select jsonb_agg(to_jsonb(c)-'owner_hash') from (select * from pure_admin.studio_research_checks
      where owner_hash=p_actor_owner_hash and pipeline_id=p.id order by started_at desc limit 30) c),'[]'::jsonb),
    'snapshots',coalesce((select jsonb_agg(to_jsonb(s)) from (select id,fingerprint,captured_at
      from pure_admin.studio_research_snapshots where owner_hash=p_actor_owner_hash and pipeline_id=p.id order by captured_at desc) s),'[]'::jsonb)
  )),'[]') into items from (select * from pure_admin.studio_research r where owner_hash=p_actor_owner_hash
    and (not p_due or r.next_check<=now() and r.failures<3
    and not exists(select from pure_admin.studio_research_checks where pipeline_id=r.id and state='started'
      and started_at>now()-interval '2 minutes') and (project_id is null or exists(select from pure_admin.studio_projects
        where owner_hash=p_actor_owner_hash and id=r.project_id and not archived)))
    order by next_check,approved_at desc limit case when p_due then 1 else 50 end) p;
  return items;
end;$$;
create function public.pure_admin_studio_research_claim(p_actor_owner_hash text,p_id uuid,p_version int,p_request uuid,p_scheduled boolean)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare p pure_admin.studio_research;c pure_admin.studio_research_checks;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select * into p from pure_admin.studio_research where id=p_id and owner_hash=p_actor_owner_hash for update;
  if not found or p.version is distinct from p_version or p_request is null or p_scheduled is null then
    raise exception using errcode='PT409',message='Review the current definition';end if;
  if p.project_id is not null and not exists(select from pure_admin.studio_projects where id=p.project_id
    and owner_hash=p_actor_owner_hash and not archived) then raise exception using errcode='P0002';end if;
  update pure_admin.studio_research_checks set state='expired',finished_at=now(),error_code='LEASE_EXPIRED'
    where pipeline_id=p.id and state='started' and started_at<=now()-interval '2 minutes';
  if found and p_scheduled then
    update pure_admin.studio_research set failures=failures+1,last_error='LEASE_EXPIRED',
      next_check=case when failures<2 then now()+interval '15 minutes' end where id=p.id;
    return '{"execute":false,"state":"expired"}'::jsonb;
  end if;
  select * into c from pure_admin.studio_research_checks where owner_hash=p_actor_owner_hash and request_id=p_request;
  if found then
    if c.pipeline_id<>p.id or c.version<>p.version or c.scheduled<>p_scheduled then
      raise exception using errcode='PT409',message='Different refresh';end if;
    return (to_jsonb(c)-'owner_hash')||'{"execute":false}'::jsonb;
  end if;
  if (p_scheduled and (p.next_check is null or p.next_check>now() or p.failures>=3)) or
    exists(select from pure_admin.studio_research_checks where pipeline_id=p.id and state='started') then
    raise exception using errcode='PT409',message='Already claimed';end if;
  insert into pure_admin.studio_research_checks(owner_hash,pipeline_id,version,request_id,state,scheduled)
    values(p_actor_owner_hash,p.id,p.version,p_request,'started',p_scheduled);
  return jsonb_build_object('execute',true,'spec',p.spec);
end;$$;

create function public.pure_admin_studio_research_finish(p_actor_owner_hash text,p_id uuid,p_request uuid,p_data jsonb,p_error text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  p pure_admin.studio_research;c pure_admin.studio_research_checks;s pure_admin.studio_research_snapshots;
  previous uuid;current_state text;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select * into p from pure_admin.studio_research where id=p_id and owner_hash=p_actor_owner_hash for update;
  select * into c from pure_admin.studio_research_checks where owner_hash=p_actor_owner_hash and request_id=p_request
    and pipeline_id=p_id for update;
  if not found or c.version is distinct from p.version then raise exception using errcode='PT409';end if;
  if c.state<>'started' then return to_jsonb(c)-'owner_hash';end if;
  if c.started_at<=now()-interval '2 minutes' then raise exception using errcode='PT409',message='Lease expired';end if;
  if p_error is null then
    if jsonb_typeof(p_data->'pages') is distinct from 'array' or jsonb_array_length(p_data->'pages') not between 1 and 6 or
      coalesce(p_data->>'fingerprint','')!~'^[a-f0-9]{64}$' or coalesce(length(p_data->>'text'),0) not between 1 and 80000
      or (p_data->>'bytes')::int not between 0 and 5242880 or (p_data->>'requests')::int not between 0 and 10 then
      raise exception using errcode='22023',message='Invalid observation';
    end if;
    select snapshot_id into previous from pure_admin.studio_research_checks where pipeline_id=p.id and snapshot_id is not null
      order by started_at desc limit 1;
    select * into s from pure_admin.studio_research_snapshots where pipeline_id=p.id and fingerprint=p_data->>'fingerprint';
    if not found then
      if (select count(*) from pure_admin.studio_research_snapshots where pipeline_id=p.id)>=60 then
        raise exception using errcode='54000',message='Snapshot capacity';end if;
      insert into pure_admin.studio_research_snapshots(owner_hash,pipeline_id,fingerprint,evidence)
        values(p_actor_owner_hash,p.id,p_data->>'fingerprint',p_data) returning * into s;
    end if;
    current_state:=case when previous=s.id then 'unchanged' else 'changed' end;
  else
    if p_error!~'^[A-Z_]{1,64}$' or p_data is not null then raise exception using errcode='22023';end if;
    current_state:='failed';
  end if;
  update pure_admin.studio_research_checks set state=current_state,snapshot_id=s.id,finished_at=now(),error_code=p_error,
    requests=(p_data->>'requests')::int,network_bytes=(p_data->>'bytes')::int
    where owner_hash=p_actor_owner_hash and request_id=p_request returning * into c;
  update pure_admin.studio_research set last_check=now(),last_error=p_error,failures=case when p_error is null then 0 else failures+1 end,
    next_check=case when interval_minutes is null or(p_error is not null and failures>=2) then null
      else now()+greatest(interval_minutes,case when p_error is null then 0 else (60 * (2^failures))::int end)*interval '1 minute' end
    where id=p.id;
  return to_jsonb(c)-'owner_hash';
end;$$;

create function public.pure_admin_studio_research_snapshot(p_actor_owner_hash text,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select (to_jsonb(s)-'owner_hash')||jsonb_build_object('project_id',p.project_id,'thread_id',p.thread_id,'name',p.spec->>'name') into result
    from pure_admin.studio_research_snapshots s join pure_admin.studio_research p on s.pipeline_id=p.id
    where s.id=p_id and s.owner_hash=p_actor_owner_hash;
  if not found then raise exception using errcode='P0002';end if;
  return result;
end;$$;

-- Cascade erasure into the opt-in knowledge index. Existing knowledge sources
-- retain their original read constraints and graph/version semantics.
alter table pure_admin.studio_knowledge add column snapshot_id uuid generated always as
  (case when kind='snapshot' then source_id end) stored;
alter table pure_admin.studio_knowledge add constraint studio_snapshot_knowledge_reference
  foreign key(owner_hash,snapshot_id) references pure_admin.studio_research_snapshots(owner_hash,id) on delete cascade;
create index studio_snapshot_reference on pure_admin.studio_knowledge(snapshot_id) where snapshot_id is not null;
alter function public.pure_admin_studio_knowledge_source(text,text,uuid) set schema pure_admin;
create function public.pure_admin_studio_knowledge_source(p_actor_owner_hash text,p_kind text,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare record_ jsonb;
begin
  if p_kind is distinct from 'snapshot' then
    return pure_admin.pure_admin_studio_knowledge_source(p_actor_owner_hash,p_kind,p_id);
  end if;
  perform pure_admin.studio_knowledge_enabled(p_actor_owner_hash);
  record_:=public.pure_admin_studio_research_snapshot(p_actor_owner_hash,p_id);
  return jsonb_build_object('title',record_->>'name','content',record_#>>'{evidence,text}',
    'version',record_->>'fingerprint','scope',case when record_->>'thread_id' is not null then 'conversation'
      when record_->>'project_id' is null then 'workspace' else 'project' end,
    'target',coalesce(record_->>'thread_id',record_->>'project_id'));
end;$$;

-- Deletion starts before the object store acknowledges removal.
create function pure_admin.studio_research_remove_file() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  delete from pure_admin.studio_research where file_id=old.id and owner_hash=old.owner_hash;
  return null;
end;$$;
create trigger studio_research_erase_file after update of status on pure_admin.studio_files
  for each row when (new.status='deleting') execute function pure_admin.studio_research_remove_file();

revoke all on function public.pure_admin_studio_research_slot(text,text,int,boolean),public.pure_admin_studio_research_list(text,boolean),
  public.pure_admin_studio_research_register(text,uuid,jsonb),public.pure_admin_studio_research_manage(text,uuid,int,text,int),
  public.pure_admin_studio_research_claim(text,uuid,int,uuid,boolean),public.pure_admin_studio_research_finish(text,uuid,uuid,jsonb,text),
  public.pure_admin_studio_research_snapshot(text,uuid),public.pure_admin_studio_knowledge_source(text,text,uuid),
  pure_admin.studio_research_remove_file() from public,anon,authenticated;
grant execute on function public.pure_admin_studio_research_slot(text,text,int,boolean),public.pure_admin_studio_research_list(text,boolean),
  public.pure_admin_studio_research_register(text,uuid,jsonb),public.pure_admin_studio_research_manage(text,uuid,int,text,int),
  public.pure_admin_studio_research_claim(text,uuid,int,uuid,boolean),public.pure_admin_studio_research_finish(text,uuid,uuid,jsonb,text),
  public.pure_admin_studio_research_snapshot(text,uuid),public.pure_admin_studio_knowledge_source(text,text,uuid),
  pure_admin.studio_research_remove_file() to service_role;
