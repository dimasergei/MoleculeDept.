-- A derived, opt-in index. No migration scans conversations or copies existing
-- memories. Original records stay authoritative and can remove their indexes.
create table pure_admin.studio_knowledge(
  id uuid primary key default gen_random_uuid(),
  owner_hash text not null references pure_admin.accounts(owner_hash) on delete cascade,
  scope text not null check(scope in ('owner','workspace','project','conversation','capability')),
  project_id uuid references pure_admin.studio_projects(id) on delete cascade,
  thread_id uuid references pure_admin.studio_threads(id) on delete cascade,
  capability_id uuid references pure_admin.studio_capability_versions(id) on delete cascade,
  kind text not null check(kind in ('note','memory','file','conversation','workflow','model','capability','snapshot')),
  source_id uuid,source_version text check(char_length(source_version)<=80),
  title text not null check(char_length(title) between 1 and 120),
  summary text not null check(char_length(summary) between 1 and 1200),
  note text check(char_length(note) between 1 and 8000),
  hash text not null check(hash~'^[a-f0-9]{64}$'),
  encoder text not null check(char_length(encoder) between 1 and 100),
  characters int not null check(characters between 1 and 250000),
  entities text[] not null check(cardinality(entities)<=40),
  version int not null default 1 check(version>0),
  updated_at timestamptz not null default now(),
  unique(owner_hash,id),unique(owner_hash,kind,source_id),
  check((scope='project')=(project_id is not null) and (scope='conversation')=(thread_id is not null)
    and (scope='capability')=(capability_id is not null)),
  check((kind='note')=(source_id is null) and (kind='note')=(note is not null))
);
create index studio_knowledge_owner on pure_admin.studio_knowledge(owner_hash,scope,updated_at desc);
create index studio_knowledge_project on pure_admin.studio_knowledge(project_id) where project_id is not null;
create index studio_knowledge_thread on pure_admin.studio_knowledge(thread_id) where thread_id is not null;
create index studio_knowledge_source on pure_admin.studio_knowledge(source_id) where source_id is not null;
create index studio_knowledge_content on pure_admin.studio_knowledge(owner_hash,hash);
create table pure_admin.studio_knowledge_history(
  owner_hash text not null,entry_id uuid not null,version int not null,
  title text not null,summary text not null,note text,source_version text,
  hash text not null,encoder text not null,updated_at timestamptz not null,
  primary key(entry_id,version),
  foreign key(owner_hash,entry_id) references pure_admin.studio_knowledge(owner_hash,id) on delete cascade
);
create table pure_admin.studio_knowledge_chunks(
  owner_hash text not null,entry_id uuid not null,at_char integer not null check(at_char between 0 and 250000),
  body text not null check(char_length(body) between 1 and 2000),
  search tsvector generated always as(to_tsvector('simple',body)) stored,
  embedding real[] not null check(cardinality(embedding) in (64,256)),
  entities text[] not null check(cardinality(entities)<=24),
  edges jsonb not null check(jsonb_typeof(edges)='array' and jsonb_array_length(edges)<=20 and octet_length(edges::text)<16384),
  primary key(entry_id,at_char),
  foreign key(owner_hash,entry_id) references pure_admin.studio_knowledge(owner_hash,id) on delete cascade
);
create index studio_knowledge_search on pure_admin.studio_knowledge_chunks using gin(search);
create index studio_knowledge_nodes on pure_admin.studio_knowledge_chunks using gin(entities);
create index studio_knowledge_chunk_owner on pure_admin.studio_knowledge_chunks(owner_hash,entry_id);

alter table pure_admin.studio_knowledge enable row level security;
alter table pure_admin.studio_knowledge_chunks enable row level security;
alter table pure_admin.studio_knowledge_history enable row level security;
revoke all on pure_admin.studio_knowledge,pure_admin.studio_knowledge_chunks,pure_admin.studio_knowledge_history from public,anon,authenticated;
grant select,insert,delete on pure_admin.studio_knowledge,pure_admin.studio_knowledge_chunks,pure_admin.studio_knowledge_history to service_role;
grant update on pure_admin.studio_knowledge to service_role;

create function pure_admin.studio_knowledge_enabled(p_owner text) returns void
language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
begin
  perform pure_admin.studio_assert_admin(p_owner);
  if exists(select from pure_admin.studio_settings where owner_hash=p_owner and value->'memory_enabled'='false'::jsonb) then
    raise exception using errcode='PSK01',message='Memory disabled';
  end if;
end;$$;

-- Only the server reads this projection. No account configuration, file paths,
-- tool messages, raw step arguments or generated job outputs are indexed.
create function public.pure_admin_studio_knowledge_source(p_actor_owner_hash text,p_kind text,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare
  title_ text;content_ text;scope_ text;target_ uuid;rev text;
  item pure_admin.studio_threads;
begin
  perform pure_admin.studio_knowledge_enabled(p_actor_owner_hash);
  if p_kind='memory' then
    select m.title,m.content,m.version::text,m.project_id into title_,content_,rev,target_
      from pure_admin.studio_memories m where m.owner_hash=p_actor_owner_hash and m.id=p_id;
  elsif p_kind='file' then
    select left(f.name,120),t.content,f.version::text,f.project_id into title_,content_,rev,target_
      from pure_admin.studio_files f join pure_admin.studio_file_text t on f.id=t.file_id
      where f.owner_hash=p_actor_owner_hash and f.id=p_id and f.status='ready' and f.extraction_status='ready';
  elsif p_kind='conversation' then
    select * into item from pure_admin.studio_threads where owner_hash=p_actor_owner_hash and id=p_id
      and active_request is null and active_run_id is null;
    if found then
      title_:=item.title;rev:=item.version::text;scope_:='conversation';target_:=item.id;
      if item.history_version=1 then
        select string_agg(m->>'content',chr(10) order by idx) into content_
          from jsonb_array_elements(item.messages) with ordinality as x(m,idx)
          where coalesce(m->>'model','') not like 'studio-compute/%' and m->>'role' in ('user','assistant') and jsonb_typeof(m->'content')='string' and not (m?'tool_calls');
      else
        select string_agg(message->>'content',chr(10) order by seq) into content_ from pure_admin.studio_messages
          where owner_hash=p_actor_owner_hash and thread_id=p_id and message->>'role' in ('user','assistant')
          and coalesce(message->>'model','') not like 'studio-compute/%'
          and jsonb_typeof(message->'content')='string' and not (message?'tool_calls');
      end if;
    end if;
  elsif p_kind in ('workflow','model') then
    select left(concat_ws(' · ',case when p_kind='model' then j.route->>'model' else j.route->>'operation' end,
        j.route->>'profile',j.route->>'version'),120),
      concat_ws(' ', 'Verified completed job.',j.route->>'operation','using',j.route->>'model','on',j.route->>'engine',
        'profile',j.route->>'profile','version',j.route->>'version',j.route->>'workflow',
        case when j.result#>>'{metrics,runtime_ms}' ~ '^[0-9]+$' then 'Runtime '||(j.result#>>'{metrics,runtime_ms}')||' ms.' end,
        case when j.result->>'basis'='provider' then 'Reported USD '||(j.result->>'cost_usd')||'.' end),
      j.route->>'fingerprint',r.project_id into title_,content_,rev,target_
      from pure_admin.studio_compute_jobs j join pure_admin.studio_runs r on r.id=j.run_id and r.owner_hash=j.owner_hash
      where j.owner_hash=p_actor_owner_hash and j.id=p_id and j.state='completed';
  elsif p_kind='capability' then
    select left(plan->>'key',120),concat_ws(' ',plan->>'key','release',plan->>'version',
      'passed isolated tests on',worker_id,'with permission',plan->>'permission','license',plan->>'license'),
      version::text,id into title_,content_,rev,target_ from pure_admin.studio_capability_versions
      where owner_hash=p_actor_owner_hash and id=p_id and state in ('verified','enabled') and tested_at is not null;
    scope_:='capability';
  end if;
  if title_ is null or content_ is null or rev is null or length(btrim(content_))=0 then
    raise exception using errcode='P0002',message='Source unavailable';
  end if;
  if char_length(content_)>250000 then raise exception using errcode='54000',message='Source too large';end if;
  return jsonb_build_object('title',title_,'content',content_,'version',rev,'scope',
    coalesce(scope_,case when target_ is null then 'workspace' else 'project' end),'target',target_);
end;$$;

-- Change or deletion of a saved memory invalidates its derived copy. Files
-- become unsearchable immediately when deletion starts. Conversations are
-- explicit point-in-time captures and follow the original thread's lifetime.
create function pure_admin.studio_knowledge_purge() returns trigger
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  delete from pure_admin.studio_knowledge k where k.owner_hash=old.owner_hash and k.source_id=old.id
    and (k.kind=tg_argv[0] or k.kind=tg_argv[1]);
  return null;
end;$$;
create trigger studio_knowledge_purge_memory after delete or update of version on pure_admin.studio_memories
  for each row execute function pure_admin.studio_knowledge_purge('memory');
create trigger studio_knowledge_purge_file after delete or update of version,status on pure_admin.studio_files
  for each row execute function pure_admin.studio_knowledge_purge('file');
create trigger studio_knowledge_purge_job after delete on pure_admin.studio_compute_jobs
  for each row execute function pure_admin.studio_knowledge_purge('workflow','model');
create trigger studio_knowledge_purge_capability after update of version on pure_admin.studio_capability_versions
  for each row execute function pure_admin.studio_knowledge_purge('capability');
create function public.pure_admin_studio_knowledge_save(p_actor_owner_hash text,p_doc jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  k pure_admin.studio_knowledge; prev pure_admin.studio_knowledge;
  target uuid:=(p_doc->>'target')::uuid; data jsonb; src jsonb;
  n int; expected int:=(p_doc->>'version')::int;
  dimension int;
begin
  perform pure_admin.studio_knowledge_enabled(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-knowledge:'||p_actor_owner_hash,0));
  if jsonb_typeof(p_doc) is distinct from 'object' or jsonb_typeof(p_doc->'sections') is distinct from 'array'
    or jsonb_array_length(p_doc->'sections') not between 1 and 160 or octet_length(p_doc::text)>2097152 then
    raise exception using errcode='22023',message='Invalid index';
  end if;
  k.owner_hash:=p_actor_owner_hash;k.scope:=p_doc->>'scope';k.kind:=p_doc->>'kind';
  k.source_id:=(p_doc->>'source_id')::uuid;k.source_version:=p_doc->>'source_version';
  k.title:=p_doc->>'title';k.summary:=p_doc->>'summary';k.note:=p_doc->>'note';
  k.encoder:=p_doc->>'encoder';k.hash:=p_doc->>'hash';k.characters:=(p_doc->>'characters')::int;
  k.entities:=array(select jsonb_array_elements_text(p_doc->'entities'));
  if k.scope='project' then
    perform 1 from pure_admin.studio_projects where owner_hash=p_actor_owner_hash and id=target and not archived for key share;
    if not found then raise exception using errcode='P0002',message='Project unavailable';end if;
    k.project_id:=target;
  elsif k.scope='conversation' then
    perform 1 from pure_admin.studio_threads where owner_hash=p_actor_owner_hash and id=target for share;
    if not found then raise exception using errcode='P0002',message='Conversation unavailable';end if;
    k.thread_id:=target;
  elsif k.scope='capability' then
    perform 1 from pure_admin.studio_capability_versions where owner_hash=p_actor_owner_hash and id=target for share;
    if not found then raise exception using errcode='P0002',message='Capability unavailable';end if;
    k.capability_id:=target;
  elsif target is not null then raise exception using errcode='22023',message='Invalid scope';end if;
  if k.kind<>'note' then
    -- Acquire the source lock before publishing. A concurrent delete cannot
    -- leave a stale derived entry behind after its purge trigger ran.
    if k.kind='file' then
      perform 1 from pure_admin.studio_files where owner_hash=p_actor_owner_hash and id=k.source_id for share;
    elsif k.kind='memory' then
      perform 1 from pure_admin.studio_memories where owner_hash=p_actor_owner_hash and id=k.source_id for share;
    elsif k.kind in ('workflow','model') then
      perform 1 from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash and id=k.source_id for share;
    end if;
    src:=public.pure_admin_studio_knowledge_source(p_actor_owner_hash,k.kind,k.source_id);
    if k.source_version is distinct from (src->>'version') or k.scope is distinct from (src->>'scope')
        or target is distinct from (src->>'target')::uuid then
      raise exception using errcode='PT409',message='Source changed';
    end if;
  end if;
  if p_doc->>'id' is null then
    if expected is not null then raise exception using errcode='22023';end if;
    select * into prev from pure_admin.studio_knowledge where owner_hash=p_actor_owner_hash and
      ((kind=k.kind and source_id=k.source_id) or (kind='note' and k.kind='note' and hash=k.hash and scope=k.scope
      and coalesce(project_id,thread_id,capability_id) is not distinct from target)) for update;
    if found then
      if prev.hash<>k.hash or prev.encoder<>k.encoder then raise exception using errcode='PT409',message='Review the existing entry';end if;
      return (to_jsonb(prev)-'owner_hash')||'{"duplicate":true}'::jsonb;
    end if;
    if (select count(*) from pure_admin.studio_knowledge where owner_hash=p_actor_owner_hash)>=500 then
      raise exception using errcode='54000',message='Index capacity';
    end if;
    insert into pure_admin.studio_knowledge(owner_hash,scope,project_id,thread_id,capability_id,kind,source_id,source_version,
      title,summary,note,hash,encoder,characters,entities)
      values(p_actor_owner_hash,k.scope,k.project_id,k.thread_id,k.capability_id,k.kind,k.source_id,k.source_version,
        k.title,k.summary,k.note,k.hash,k.encoder,k.characters,k.entities) returning * into k;
  else
    select * into prev from pure_admin.studio_knowledge where owner_hash=p_actor_owner_hash and id=(p_doc->>'id')::uuid for update;
    if not found or prev.kind is distinct from k.kind or prev.source_id is distinct from k.source_id or prev.scope is distinct from k.scope
      or coalesce(prev.project_id,prev.thread_id,prev.capability_id) is distinct from target then
      raise exception using errcode='PT409',message='Index changed';
    end if;
    if prev.version is distinct from expected then
      if prev.version=expected+1 and prev.title=k.title and prev.hash=k.hash and prev.encoder=k.encoder and prev.summary=k.summary
        and prev.source_version is not distinct from k.source_version then
        return (to_jsonb(prev)-'owner_hash')||'{"duplicate":true}'::jsonb;
      end if;
      raise exception using errcode='PT409',message='Index changed';
    end if;
    update pure_admin.studio_knowledge d set title=k.title,summary=k.summary,note=k.note,
      hash=k.hash,encoder=k.encoder,source_version=k.source_version,characters=k.characters,entities=k.entities,
      version=d.version+1,updated_at=now() where d.id=prev.id returning * into k;
    delete from pure_admin.studio_knowledge_chunks where entry_id=k.id;
  end if;
  n:=jsonb_array_length(p_doc->'sections');
  if (select count(*) from pure_admin.studio_knowledge_chunks where owner_hash=p_actor_owner_hash)+n>4096 then
    raise exception using errcode='54000',message='Index capacity';
  end if;
  dimension:=case when k.encoder='studio-concepts-v1' then 256 else 64 end;
  for data in select value from jsonb_array_elements(p_doc->'sections') loop
    if jsonb_typeof(data->'embedding') is distinct from 'array' or jsonb_array_length(data->'embedding')<>dimension
      or exists(select from jsonb_array_elements(data->'embedding') as v(x)
        where jsonb_typeof(x)<>'number' or abs(x::text::real)>1) then
      raise exception using errcode='22023',message='Invalid vector';
    end if;
    insert into pure_admin.studio_knowledge_chunks(owner_hash,entry_id,at_char,body,embedding,entities,edges)
      values(p_actor_owner_hash,k.id,(data->>'offset')::integer,data->>'body',
        array(select v::real from jsonb_array_elements_text(data->'embedding') as x(v)),
        array(select jsonb_array_elements_text(data->'entities')),data->'edges');
  end loop;
  insert into pure_admin.studio_knowledge_history(owner_hash,entry_id,version,title,summary,note,source_version,hash,encoder,updated_at)
    values(p_actor_owner_hash,k.id,k.version,k.title,k.summary,k.note,k.source_version,k.hash,k.encoder,k.updated_at);
  return (to_jsonb(k)-'owner_hash')||'{"duplicate":false}'::jsonb;
end;$$;

create function public.pure_admin_studio_knowledge_delete(p_actor_owner_hash text,p_id uuid,p_version int)
returns boolean language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  delete from pure_admin.studio_knowledge where owner_hash=p_actor_owner_hash and id=p_id and version=p_version;
  if not found then raise exception using errcode='PT409',message='Index changed';end if;
  return true;
end;$$;

create function public.pure_admin_studio_knowledge_history(p_actor_owner_hash text,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
  perform pure_admin.studio_knowledge_enabled(p_actor_owner_hash);
  select coalesce(jsonb_agg(to_jsonb(x)-'owner_hash' order by version desc),'[]') into result from
    (select * from pure_admin.studio_knowledge_history where owner_hash=p_actor_owner_hash
     and entry_id=p_id order by version desc limit 50) x;
  return result;
end;$$;
create function public.pure_admin_studio_knowledge_library(p_actor_owner_hash text)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare items jsonb; sources jsonb; enabled boolean;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  select not exists(select from pure_admin.studio_settings where owner_hash=p_actor_owner_hash
    and value->'memory_enabled'='false'::jsonb) into enabled;
  select coalesce(jsonb_agg(to_jsonb(k)-'owner_hash'-'note' order by updated_at desc),'[]') into items
    from pure_admin.studio_knowledge k where owner_hash=p_actor_owner_hash;
  if enabled then
    select coalesce(jsonb_agg(to_jsonb(s)),'[]') into sources from (
      (select 'memory' kind,id,title from pure_admin.studio_memories where owner_hash=p_actor_owner_hash order by updated_at desc limit 100)
      union all
      (select 'file',id,name from pure_admin.studio_files where owner_hash=p_actor_owner_hash and status='ready'
        and extraction_status='ready' order by created_at desc limit 100)
      union all
      (select 'conversation',id,title from pure_admin.studio_threads where owner_hash=p_actor_owner_hash
        and active_request is null and active_run_id is null order by updated_at desc limit 100)
      union all
      (select 'capability',id,plan->>'key' from pure_admin.studio_capability_versions where owner_hash=p_actor_owner_hash
        and state in ('verified','enabled') and tested_at is not null order by updated_at desc limit 100)
      union all
      (select 'workflow',id,concat_ws(' · ',route->>'operation',route->>'profile',route->>'version',finished_at::date)
        from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash and state='completed' order by finished_at desc limit 100)
      union all
      (select 'model',id,concat_ws(' · ',route->>'model',route->>'operation',finished_at::date)
        from pure_admin.studio_compute_jobs where owner_hash=p_actor_owner_hash and state='completed' and route->>'model' is not null
        order by finished_at desc limit 100)
    ) s;
  end if;
  return jsonb_build_object('entries',items,'sources',coalesce(sources,'[]'::jsonb),'enabled',enabled);
end;$$;

-- Bounded exact cosine on normalized arrays works on both managed Postgres
-- and the offline test database. Different embedding versions never mix.
create function public.pure_admin_studio_knowledge_search(p_actor_owner_hash text,p_filter jsonb)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,pg_temp as $$
declare result jsonb;vec real[];q text:=btrim(p_filter->>'query');ts tsquery; terms text[];entity text:=p_filter->>'entity';
begin
  perform pure_admin.studio_knowledge_enabled(p_actor_owner_hash);
  if q is null or char_length(q) not between 1 and 512 or jsonb_typeof(p_filter->'embedding') is distinct from 'array'
    or jsonb_array_length(p_filter->'embedding') not in (64,256) or octet_length(p_filter::text)>20000 then
    raise exception using errcode='22023',message='Invalid search';
  end if;
  vec:=array(select x::real from jsonb_array_elements_text(p_filter->'embedding') as v(x));
  ts:=plainto_tsquery('simple',q);
  terms:=tsvector_to_array(to_tsvector('simple',q));
  with allowed as materialized (
    select k.* from pure_admin.studio_knowledge k where k.owner_hash=p_actor_owner_hash
      and (p_filter->>'scope' is null or k.scope=p_filter->>'scope')
      and (k.scope in ('workspace','owner') or k.scope='project' and (k.project_id=(p_filter->>'project_id')::uuid
        or p_filter->'cross_project'='true'::jsonb) or k.scope='conversation' and k.thread_id=(p_filter->>'thread_id')::uuid
        or k.scope='capability' and k.capability_id=(p_filter->>'capability_id')::uuid)
      and (k.project_id is null or exists(select from pure_admin.studio_projects where owner_hash=p_actor_owner_hash
        and id=k.project_id and not archived))
  ), ranked as (
    select k.id,k.title,k.hash,k.scope,k.kind,k.version,k.source_id,k.source_version,k.project_id,k.thread_id,k.capability_id,
      k.summary,k.updated_at,c.at_char,c.body,c.entities,c.edges,k.encoder,
      case when k.encoder=p_filter->>'encoder' and cardinality(c.embedding)=cardinality(vec) then
        (select sum(a*b)::real from unnest(c.embedding,vec) as pairs(a,b)) else null end as cosine,
      case when strpos(lower(c.body),lower(q))>0 or strpos(lower(k.title),lower(q))>0 then 1
        when c.search@@ts then 0.9
        else (select count(*)::real/greatest(cardinality(terms),1) from unnest(terms) as w(t)
          where t=any(tsvector_to_array(c.search))) end as lex
    from allowed k join pure_admin.studio_knowledge_chunks c on c.entry_id=k.id and c.owner_hash=p_actor_owner_hash
    where entity is null or c.entities@>array[entity]
  ), scored as materialized (
    select r.*,round((0.6*coalesce(cosine,0)+0.4*lex)::numeric,5) as relevance from ranked r
  ), best as (
    select distinct on(id) * from scored
      where lex>0 or cosine>=case when encoder='studio-concepts-v1' then 0.20 else 0.32 end
      order by id,relevance desc,at_char
  ), combined as (
    select distinct on(hash) b.*,
      jsonb_agg(jsonb_build_object('id',id,'source_id',source_id,'title',title,'kind',kind,'scope',scope,'project_id',project_id))
      over(partition by hash) as citations
      from best b order by hash,relevance desc,updated_at desc,id
  )
  select coalesce(jsonb_agg(to_jsonb(rows) order by relevance desc,updated_at desc),'[]') into result
    from (select * from combined order by relevance desc,updated_at desc limit 10) rows;
  return result;
end;$$;

revoke all on function pure_admin.studio_knowledge_enabled(text),pure_admin.studio_knowledge_purge(),
  public.pure_admin_studio_knowledge_source(text,text,uuid),public.pure_admin_studio_knowledge_save(text,jsonb),
  public.pure_admin_studio_knowledge_delete(text,uuid,int),public.pure_admin_studio_knowledge_history(text,uuid),
  public.pure_admin_studio_knowledge_library(text),public.pure_admin_studio_knowledge_search(text,jsonb)
  from public,anon,authenticated;
grant execute on function pure_admin.studio_knowledge_enabled(text),pure_admin.studio_knowledge_purge(),
  public.pure_admin_studio_knowledge_source(text,text,uuid),public.pure_admin_studio_knowledge_save(text,jsonb),
  public.pure_admin_studio_knowledge_delete(text,uuid,int),public.pure_admin_studio_knowledge_history(text,uuid),
  public.pure_admin_studio_knowledge_library(text),public.pure_admin_studio_knowledge_search(text,jsonb)
  to service_role;
