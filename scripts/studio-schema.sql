-- Run as a read-only metadata query on the selected PostgreSQL database.
-- The output is limited to Studio object names, SHA-256 fingerprints and
-- failed access checks. No rows, function bodies or defaults are returned.
with relations as (
  select c.oid,c.relname::text as name,c.relrowsecurity,c.relforcerowsecurity
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='pure_admin' and c.relkind in ('r','p') and c.relname ~ '^studio_'
), functions as (
  select p.*,n.nspname||'.'||p.proname as name
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname ~ '^pure_admin_studio_' or
      n.nspname='pure_admin' and p.proname ~ '^(studio_|work_)'
), formatting as (
  -- One historical migration was also applied with different whitespace
  -- outside quoted literals. Only these two simple bodies can use token
  -- comparison. Comments, escapes and alternative quoting stay byte-exact.
  select p.oid,encode(sha256(convert_to(jsonb_agg(t[1] order by i)::text,'UTF8')),'hex') as tokens,
    encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as original
    from functions p cross join lateral
      pg_catalog.regexp_matches(p.prosrc,$tokens$('(?:''|[^'])*'|[a-zA-Z_0-9]+|[~!@#%^&|+=<>?/:-]+|\S)$tokens$,'g')
      with ordinality as m(t,i)
    where p.name in ('public.pure_admin_studio_run_cancel','pure_admin.studio_device_receipt_wake')
      and p.prosrc !~ $skip$--|/\*|\*/|[$"\\]$skip$
    group by p.oid,p.prosrc
), components as (
  select 'table' as kind,r.name,jsonb_build_array(r.relrowsecurity,r.relforcerowsecurity,
    (select jsonb_agg(grant_name order by grant_name collate "C")
      from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as perms(grant_name)
      where pg_catalog.has_table_privilege('service_role',r.oid,grant_name)),
    (select jsonb_agg(jsonb_build_array(a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod),
      a.attnotnull,a.attidentity,a.attgenerated,pg_catalog.pg_get_expr(d.adbin,a.attrelid)) order by a.attnum)
      from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on a.attrelid=d.adrelid and a.attnum=d.adnum
      where a.attrelid=r.oid and a.attnum>0 and not a.attisdropped),
    (select jsonb_agg(jsonb_build_array(k.convalidated,pg_catalog.pg_get_constraintdef(k.oid)) order by k.conname collate "C")
      from pg_catalog.pg_constraint k where k.conrelid=r.oid and k.contype<>'n'),
    (select jsonb_agg(jsonb_build_array(i.indisvalid,pg_catalog.pg_get_indexdef(i.indexrelid)) order by c.relname collate "C")
      from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid=i.indexrelid where i.indrelid=r.oid),
    (select jsonb_agg(jsonb_build_array(t.tgenabled,pg_catalog.pg_get_triggerdef(t.oid)) order by t.tgname collate "C")
      from pg_catalog.pg_trigger t where t.tgrelid=r.oid and not t.tgisinternal)) as spec,
    not r.relrowsecurity or pg_catalog.has_any_column_privilege('anon',r.oid,'SELECT,INSERT,UPDATE,REFERENCES') or
       pg_catalog.has_any_column_privilege('authenticated',r.oid,'SELECT,INSERT,UPDATE,REFERENCES') or
       pg_catalog.has_table_privilege('anon',r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or
       pg_catalog.has_table_privilege('authenticated',r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as exposed
    from relations r
  union all
  select 'routine',p.name,jsonb_build_array(pg_catalog.pg_get_function_arguments(p.oid),
    pg_catalog.pg_get_function_result(p.oid),p.provolatile,p.prosecdef,p.proisstrict,p.proconfig,
    (select l.lanname from pg_catalog.pg_language l where l.oid=p.prolang),
    pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE'),
    case when f.oid is null then jsonb_build_object('body',btrim(replace(p.prosrc,E'\r\n',E'\n'),E' \t\r\n')) else jsonb_build_object('tokens',f.tokens) end) as spec,
    pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') or pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE')
    from functions p left join formatting f on f.oid=p.oid
), fingerprints as (
  select kind,name,bool_or(exposed) as exposed,
    encode(sha256(convert_to(jsonb_agg(spec order by spec::text collate "C")::text,'UTF8')),'hex') as digest
    from components group by kind,name
)
select jsonb_build_object('schema',1,'postgres',current_setting('server_version_num')::int / 10000,
  'objects',jsonb_object_agg(kind||'.'||name,digest),
  'formatting',coalesce((select jsonb_object_agg('routine.'||p.name,f.original)
     from formatting f join functions p on p.oid=f.oid),'{}'::jsonb),
  'exposed',coalesce(jsonb_agg(kind||'.'||name order by name collate "C") filter (where exposed),'[]'::jsonb))
  as studio_metadata from fingerprints;
