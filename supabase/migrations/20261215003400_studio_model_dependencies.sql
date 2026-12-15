-- Extend the existing owner-locked registry to complete, ordered creative
-- dependency sets. The origin, revision and license are common to the set.
-- Preserve schema 1 (GGUF) and all existing single-file schema 2 versions.
create or replace function public.pure_admin_studio_model_stage(p_actor_owner_hash text,p_worker text,p_digest text,p_plan jsonb,
  p_contract jsonb,p_slots int,p_previous int)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare v pure_admin.studio_model_versions; f jsonb; task text:=p_plan->>'task';
  recipe text:=p_plan->>'recipe'; settings jsonb:=p_plan->'settings';
  creative boolean:=p_plan->'schema'='2'::jsonb;
  first_file jsonb:=p_plan->'files'->0;
  names text[]; expected text[];
  width int; height int; frames int;
begin
  perform pure_admin.studio_assert_admin(p_actor_owner_hash);
  perform pg_advisory_xact_lock(hashtextextended('studio-models:'||p_actor_owner_hash,0));
  if p_worker is null or p_slots is null or p_slots not between 1 and 8 or p_previous is null or p_previous<0 or
    coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' or p_plan->>'worker' is distinct from p_worker or
    coalesce(p_plan->'schema','null'::jsonb) not in ('1'::jsonb,'2'::jsonb) or coalesce(p_plan->>'policy','') !~ '^[a-f0-9]{64}$' or
    coalesce(p_plan->>'document_sha256','') !~ '^[a-f0-9]{64}$' or
    jsonb_typeof(p_plan->'files') is distinct from 'array' or
    jsonb_array_length(p_plan->'files') not between 1 and 4 or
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
      exists(select from jsonb_each(settings) s where jsonb_typeof(s.value)<>'number' or s.value::text !~ '^[1-9][0-9]{0,3}$') then
      raise exception using errcode='22023',message='Invalid offline creative settings';
    end if;
    width:=(settings->>'width')::int;
    height:=(settings->>'height')::int;
    frames:=(settings->>'frames')::int;
    if recipe='matte-v1' and task='background-removal' and settings='{}'::jsonb then
      expected:=array['matte'];
    elsif recipe='interpolate-v2' and task='frame-interpolation' and settings-array['multiplier']='{}'::jsonb
        and (settings->>'multiplier')::int between 2 and 4 then
      expected:=array['interpolation'];
    elsif recipe='upscale-v1' and task='video-upscale' and settings-array['scale']='{}'::jsonb
        and (settings->>'scale')::int between 2 and 4 then
      expected:=array['upscale'];
    elsif recipe='inpaint-v1' and task='image-to-image' and settings-array['steps']='{}'::jsonb
        and (settings->>'steps')::int between 1 and 40 then
      expected:=array['checkpoint'];
    elsif recipe='stable-audio-v1' and task='text-to-audio' and settings-array['steps','duration']='{}'::jsonb
        and (settings->>'steps')::int between 1 and 60 and (settings->>'duration')::int between 1 and 30 then
      expected:=array['checkpoint','clip'];
    elsif width between 128 and 1024 and height between 128 and 1024 and width%16=0 and height%16=0
        and (settings->>'steps')::int between 1 and (case when recipe='wan-v1' then 50 else 40 end) then
      if (task in ('text-to-image','image-to-image') and recipe in ('sd-v1','sdxl-v1','character-v1','flux-v1')
           or task='image-to-image' and recipe='product-v1')
          and settings-array['width','height','steps']='{}'::jsonb then
        expected:=case recipe when 'character-v1' then array['checkpoint','lora']
          when 'flux-v1' then array['unet','clip','clip2','vae'] else array['checkpoint'] end;
      elsif recipe='wan-v1' and task in ('text-to-video','image-to-video')
          and settings-array['width','height','steps','frames','fps']='{}'::jsonb
          and (settings->>'fps')::int between 1 and 60 and frames between 5 and 81 and (frames-1)%4=0
          and width::bigint*height*frames<=40000000 then
        expected:=case task when 'image-to-video' then array['unet','clip','vae','vision'] else array['unet','clip','vae'] end;
      elsif width<=768 and height<=768 and width::bigint*height*frames<=4800000 and
          (recipe='sd-loop-v1' and task='text-to-video' and frames between 6 and 24 and frames%3=0
            and (settings->>'fps')::int between 1 and 60 and settings-array['width','height','steps','frames','fps']='{}'::jsonb
          or recipe='sd-restyle-v1' and task='video-to-video' and frames between 2 and 24
            and settings-array['width','height','steps','frames']='{}'::jsonb) then
        expected:=array['checkpoint'];
      end if;
    end if;
  elsif task in ('text-generation','reasoning','coding','vision','embeddings','reranking') then
    expected:=case task when 'vision' then array['gguf','projector'] else array['gguf'] end;
  end if;
  select array_agg(entry->>'slot' order by ord) into names
    from jsonb_array_elements(p_plan->'files') with ordinality as parts(entry,ord);
  if expected is null or names is distinct from expected or
      (select count(distinct value->>'file') from jsonb_array_elements(p_plan->'files'))<>cardinality(names) or
      (select count(distinct value->>'sha256') from jsonb_array_elements(p_plan->'files'))<>cardinality(names) then
    raise exception using errcode='22023',message='Invalid model dependencies';
  end if;
  for f in select value from jsonb_array_elements(p_plan->'files') loop
    if f->'repository' is distinct from first_file->'repository' or f->'revision' is distinct from first_file->'revision' or
      f->'license' is distinct from first_file->'license' or jsonb_typeof(f->'size') is distinct from 'number' or
      coalesce(f->>'size','') !~ '^[1-9][0-9]{0,10}$' or
      coalesce(f->>'sha256','') !~ '^[a-f0-9]{64}$' or coalesce(f->>'revision','') !~ '^[a-f0-9]{40}$' or
      coalesce(f->>'repository','') !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,61}/[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,63}$' or
      coalesce(f->>'file','') !~ '^([a-zA-Z0-9_-][a-zA-Z0-9._-]{0,95}/){0,4}[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,150}\.(gguf|safetensors)$' or
      (f->>'file' like '%.safetensors') is distinct from creative or
      (creative and (f-array['slot','repository','revision','file','sha256','size','license']<>'{}'::jsonb or
        f->>'file' ~ '-[0-9]{5}-of-[0-9]{5}\.safetensors$' or f->>'license' in ('unknown','other','noassertion'))) or
      coalesce(f->>'license','') !~ '^[a-z0-9][a-z0-9.+-]{0,62}$' or
      coalesce((f->>'size')::bigint,0) not between 1 and 34359738368 then
      raise exception using errcode='22023',message='Invalid model file';
    end if;
  end loop;
  if (select sum((value->>'size')::bigint) from jsonb_array_elements(p_plan->'files'))>34359738368 then
    raise exception using errcode='22023',message='Model set exceeds local capacity';
  end if;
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

revoke all on function public.pure_admin_studio_model_stage(text,text,text,jsonb,jsonb,int,int) from public,anon,authenticated;
grant execute on function public.pure_admin_studio_model_stage(text,text,text,jsonb,jsonb,int,int) to service_role;
