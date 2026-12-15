-- Extend the existing owner-locked model registry. Schema 1 keeps the GGUF
-- contract. Schema 2 binds one Safetensors file to a reviewed offline graph.
-- Both endpoints retain their existing invoker privileges and audit triggers.
create or replace function public.pure_admin_studio_model_stage(p_actor_owner_hash text,p_worker text,p_digest text,p_plan jsonb,
  p_contract jsonb,p_slots int,p_previous int)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare v pure_admin.studio_model_versions; f jsonb; task text:=p_plan->>'task';
  recipe text:=p_plan->>'recipe'; slot text:=p_plan->'files'->0->>'slot'; settings jsonb:=p_plan->'settings';
  creative boolean:=p_plan->'schema'='2'::jsonb;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-models:'||p_actor_owner_hash,0));
  if p_worker is null or p_slots is null or p_slots not between 1 and 8 or p_previous is null or p_previous<0 or
    coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' or p_plan->>'worker' is distinct from p_worker or
    coalesce(p_plan->'schema','null'::jsonb) not in ('1'::jsonb,'2'::jsonb) or coalesce(p_plan->>'policy','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_plan->>'document_sha256','') !~ '^[a-f0-9]{64}$' or
    jsonb_typeof(p_plan->'files') is distinct from 'array' or
    jsonb_array_length(p_plan->'files')<>(case when task='vision' then 2 else 1 end) or
    (task='vision' and p_plan->'files'->1->>'slot' is distinct from 'projector') or
    p_contract->>'profile' is distinct from ('hf-'||left(p_digest,24)) or
    coalesce(p_contract->>'set','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_contract->>'run','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_contract->>'install','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_contract->>'remove','') !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023',message='Invalid local model plan';
  end if;
  if creative then
    if p_plan->'context_length' is distinct from 'null'::jsonb or p_plan->'max_output' is distinct from 'null'::jsonb or
      jsonb_typeof(settings) is distinct from 'object' or
      p_plan-array['schema','worker','policy','document_sha256','files','task','recipe','context_length','max_output','settings']<>'{}'::jsonb or
      (case slot
        when 'matte' then task='background-removal' and recipe='matte-v1' and settings='{}'::jsonb
        when 'interpolation' then task='frame-interpolation' and recipe='interpolate-v2'
          and settings in ('{"multiplier":2}'::jsonb,'{"multiplier":3}'::jsonb,'{"multiplier":4}'::jsonb)
        when 'upscale' then task='video-upscale' and recipe='upscale-v1'
          and settings in ('{"scale":2}'::jsonb,'{"scale":3}'::jsonb,'{"scale":4}'::jsonb)
        when 'checkpoint' then
          (task in ('text-to-image','image-to-image') and recipe in ('sd-v1','sdxl-v1') or
            task='image-to-image' and recipe in ('product-v1','inpaint-v1') or
            task='text-to-video' and recipe='sd-loop-v1' or task='video-to-video' and recipe='sd-restyle-v1')
          and (settings ? 'width')=(recipe<>'inpaint-v1') and (settings ? 'height')=(recipe<>'inpaint-v1')
          and settings ? 'steps' and settings-array['width','height','steps','fps','frames']='{}'::jsonb
          and (settings ? 'fps')=(recipe='sd-loop-v1')
          and (settings ? 'frames')=(recipe in ('sd-loop-v1','sd-restyle-v1'))
          and not exists(select from jsonb_each(settings) s where jsonb_typeof(s.value)<>'number' or s.value::text !~ '^[1-9][0-9]{0,2}$')
        else false end) is not true then
      raise exception using errcode='22023',message='Invalid offline creative workflow';
    end if;
  elsif coalesce(task,'') not in ('text-generation','reasoning','coding','vision','embeddings','reranking') or slot is distinct from 'gguf' then
    raise exception using errcode='22023',message='Invalid language model plan';
  end if;
  for f in select value from jsonb_array_elements(p_plan->'files') loop
    if coalesce(f->>'sha256','') !~ '^[a-f0-9]{64}$' or coalesce(f->>'revision','') !~ '^[a-f0-9]{40}$' or
      coalesce(f->>'repository','') !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,61}/[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,63}$' or
      coalesce(f->>'file','') !~ '^([a-zA-Z0-9_-][a-zA-Z0-9._-]{0,95}/){0,4}[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,150}\.(gguf|safetensors)$' or
      (f->>'file' like '%.safetensors') is distinct from creative or
      (creative and (f-array['slot','repository','revision','file','sha256','size','license']<>'{}'::jsonb or
        f->>'file' ~ '-[0-9]{5}-of-[0-9]{5}\.safetensors$' or f->>'license' in ('unknown','other','noassertion'))) or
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

create or replace function pure_admin.studio_model_gate() returns trigger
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
    (role_name='run' and (act is distinct from v.plan->>'task' or new.route->>'engine' is distinct from
      (case when v.plan->'schema'='2'::jsonb then 'comfy' else 'compatible' end) or
      (v.plan->'schema'='2'::jsonb and new.route->>'workflow' is distinct from v.plan->>'recipe'))) or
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

revoke all on function pure_admin.studio_model_gate(),
  public.pure_admin_studio_model_stage(text,text,text,jsonb,jsonb,int,int) from public,anon,authenticated;
grant execute on function pure_admin.studio_model_gate(),
  public.pure_admin_studio_model_stage(text,text,text,jsonb,jsonb,int,int) to service_role;
