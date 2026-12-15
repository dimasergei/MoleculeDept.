(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const pages=8;
  const names={ollama:'Ollama',runpod:'RunPod',comfy:'ComfyUI',compatible:'Compatible server',openai:'OpenAI',
    venice:'Venice',huggingface:'Hugging Face',audio:'Audio',voice:'Voice',container:'Container',sandbox:'Sandbox'};
  // Keep the worker and reviewed version together. Cache operations (including
  // deletion) stay on their explicit library and Work approval screens.
  function inventory({profiles,library}){
    const result=[],versions=new Map((library?.versions||[]).map(v=>[v.id,v]));
    for(const p of profiles){
      if(['extension','cache'].includes(p.engine))continue;
      const version=versions.get(p.acquisition?.id);
      if(version)versions.delete(version.id);
      result.push({scope:version?'library':'worker',profile:p,model:p.model,version,state:p.state});
    }
    // An approved plan still needs to be discoverable when the worker's
    // policy has changed or its model profile is no longer registered.
    for(const version of versions.values()){
      const {plan}=version,first=plan.files[0];
      result.push({scope:'library',version,state:'not_verified',model:{id:first.repository,name:first.repository,
        provider:'huggingface',tasks:[plan.task],version:first.revision,license:first.license,installed:version.installed,
        bytes:plan.files.reduce((n,f)=>n+f.size,0),verified_at:version.tested_at}});
    }
    return result.sort((a,b)=>Number(b.state==='ready')-Number(a.state==='ready'));
  }
  function local(installed){
    const data=new Map();
    for(const m of [...installed,...(window.PureStudioLocalModels||[])]){
      const key=[m.id.toLowerCase(),m.digest,m.bytes].join('|');
      if(data.has(key))continue;
      const seen=installed.includes(m);
      data.set(key,{scope:'device',state:seen?'installed':'catalogue',model:{id:m.id,name:m.name,
        provider:'ollama',bytes:m.bytes,sha256:m.digest,source:m.source,installed:seen?true:null}});
    }
    return [...data.values()];
  }
  modules.modelRegistry=(ctx,panel,data,{line,text,when,size,usd,clean})=>{
    const {node,button,api}=ctx;
    const box=node('details','st-registry');
    const title=node('summary',null,'Search model registry');
    const list=node('div'),summary=text(''),status=text(''),actions=node('div','st-compute-actions');
    summary.setAttribute('role','status');status.setAttribute('role','status');
    const input=node('input'),label=node('label','st-field','Search models');
    Object.assign(input,{type:'search',placeholder:'Model, worker, task, license or version',maxLength:180,autocomplete:'off'});
    label.append(input);
    function picker(title,items){
      const label=node('label','st-field',title),control=node('select');
      control.setAttribute('aria-label',title);
      for(const [value,name] of Object.entries(items)){
        const option=node('option',null,name);option.value=value;control.append(option);
      }
      label.append(control);
      return {label,control};
    }
    const source=picker('Model source',{all:'All sources',worker:'Workers',library:'Local model library',
      device:'Ollama on your Mac',hosted:'Hosted accounts',public:'Hugging Face candidates'});
    const filter=picker('Show models',{all:'All states',ready:'Ready in Work',installed:'Installed',connected:'Account connected',
      catalogue:'Catalogue only'});
    const tasks=picker('Public task',ctx.discoveryTasks||{});
    const previous=button('Previous models','st-text-button',()=>pageTo(offset-pages));
    const next=button('Next models','st-text-button',()=>pageTo(offset+pages));
    const pager=node('div','st-compute-actions');
    pager.append(previous,next);
    const entries={profiles:inventory(data),device:local([]),hosted:[],public:[]};
    let offset=0;
    const readable=value=>clean(value).replaceAll('-',' ');
    function content(parts){return parts.filter(Boolean).join(' ').toLowerCase();}
    function terms({model:m,scope,state,profile:p,version:v,account,cost}){
      return content([m.name,m.id,m.provider,m.license,m.source,m.sha256,m.version,m.family,m.architecture,m.quantization,
        ...m.tasks||[],...m.inputs||[],...m.outputs||[],p?.worker,p?.id,p?.engine,p?.workflow,p?.location,p?.quote?.gpu,p?.quote?.region,
        v?.worker_id,v?.plan.recipe,v&&'huggingface',...(v?.plan.files||[]).flatMap(f=>[f.repository,f.revision,f.file,f.license]),
        account,cost,scope,state]).replace(/[-_]/g,' ');
    }
    function card(r){
      const {model:m,profile:p,version:v,scope,state}=r;
      if(scope==='public'&&ctx.publicModel){
        ctx.publicModel(m,list);
        return;
      }
      const box=node('details','st-package');
      const origin=({device:'Mac',hosted:'Hosted',public:'Hugging Face',library:'Library',worker:'Worker'})[scope];
      const stateLabel=({ready:'Ready in Work',connected:'Account connected',installed:'Installed',catalogue:'Catalogue only',
        ambiguous:'Conflicting identifiers',cooldown:'Cooling down'})[state]||readable(state);
      const first=v?.plan.files[0];
      const title=first?first.repository:m.name;
      const heading=node('summary',null,title);
      heading.append(node('small',null,line(Object.hasOwn(names,m.provider)?names[m.provider]:m.provider,origin,stateLabel)));
      box.append(heading);
      const info=(...bits)=>{const value=line(...bits);if(value)box.append(text(value));};
      const revision=first?.revision||m.version;
      info(p?.location,p?.worker||v?.worker_id,p?.workflow,revision&&revision.length<=24?revision:null);
      info((m.tasks||[]).map(readable).join(', '),m.inputs?.length&&m.outputs?.length?
        m.inputs.join(' + ')+' → '+m.outputs.join(' + '):null);
      info(m.family,m.architecture,m.parameters?m.parameters.toLocaleString()+' parameters':null,m.quantization,
        m.bytes?size(m.bytes):null,m.license);
      info(m.context_length?m.context_length.toLocaleString()+' context tokens':null,m.max_output?m.max_output.toLocaleString()+' output tokens':null);
      const flag=(value,name)=>typeof value==='boolean'?(value?'Supports ':'No ')+name:null;
      info(flag(m.tools,'tools'),flag(m.structured_output,'structured output'),flag(m.streaming,'streaming'));
      const hw=m.hardware;
      info(hw?.required_vram_mb?hw.required_vram_mb+' MiB VRAM required':null,
        hw?.recommended_vram_mb?hw.recommended_vram_mb+' MiB recommended':null,flag(hw?.compatible,'hardware match'));
      if(v)info('Library '+readable(v.state),v.plan.recipe);
      info(m.installed===true?'Installed':m.installed===false?'Not installed':null,
        m.verified_at?(p?'Worker checked ':'Last successful run ')+when(m.verified_at):null,p?.queue?p.queue+' active or queued':null);
      const b=m.benchmark;
      if(b?.successes)info(b.successes+' successful Work run'+(b.successes===1?'':'s'),Number.isFinite(b.mean_ms)?'Mean '+(b.mean_ms/1000).toFixed(2)+' s':null);
      else if(p||scope==='hosted')info('No verified Work run in the available history.');
      if(p?.quote){
        const q=p.quote;
        info(q.mode,q.count+' × '+q.gpu,q.memory_mib+' MiB per GPU',q.region);
        if(q.volume_set)info(q.inventory_verified_at?'Storage inventory matched the review from '+when(q.inventory_verified_at):
          'Model checks after startup. Startup charges may apply.');
        info(usd(q.hourly_micros/1e6)+' per hour',usd(q.estimate_micros/1e6)+' estimate',
          q.storage_micros?usd(q.storage_micros/1e6)+' storage included':null,q.expected_seconds+' s expected');
      }
      if(p)info(p.max_usd?'Maximum '+usd(p.max_usd)+' per job':'No provider charge',p.seconds+' s limit');
      if(p&&state==='ready')box.append(button('Choose worker','st-button',()=>ctx.selectWorker?.(p.id)));
      if(v)box.append(button('Review version','st-text-button',()=>ctx.reviewVersion?.(v.id)));
      if(scope==='hosted'){
        const rate=(n,t)=>Number.isFinite(n)?usd(n*1e6)+' per million '+t+' tokens':null;
        if(r.cost==='free')info('Published zero rate');
        else info('Paid account',rate(m.pricing.prompt,'input'),rate(m.pricing.completion,'output'),
          m.pricing.request?usd(m.pricing.request)+' per request':null);
        if(state==='connected')box.append(button('Open in model picker','st-button',()=>ctx.pickModel(m.id)));
      }
      if(scope==='device'){
        const installed=state==='installed';
        box.append(button(installed?'Open installed model':'Review local build','st-button',()=>
          installed?ctx.pickModel('local/'+m.id):ctx.localBuild(m.id)));
      }
      if(m.id!==title||revision||m.source||m.sha256){
        const record=node('details','st-registry-version');
        record.append(node('summary',null,'Model details'),text(m.id));
        if(revision)record.append(text('Version '+revision));
        if(m.source)record.append(text(m.source));
        if(v)for(const file of v.plan.files)record.append(text(line(file.file,size(file.size),'SHA-256 '+file.sha256)));
        else if(m.sha256)record.append(text('SHA-256 '+m.sha256));
        box.append(record);
      }
      list.append(box);
    }
    function paint(){
      const where=source.control.value,mode=filter.control.value;
      const query=input.value.trim().toLowerCase().replace(/[-_]/g,' ').split(/\s+/).filter(Boolean);
      const matches=Object.values(entries).flat().filter(r=>{
        if(where!=='all'&&r.scope!==where)return false;
        if(mode!=='all'&&(mode==='installed'?r.model.installed!==true:mode!==r.state))return false;
        if(!query.length)return true;
        const haystack=terms(r);
        return query.every(part=>haystack.includes(part));
      });
      if(offset>=matches.length)offset=0;
      previous.disabled=!offset;
      next.disabled=offset+pages>=matches.length;
      pager.hidden=matches.length<=pages;
      summary.textContent=matches.length?matches.length===1?'1 match':(offset+1)+'–'+Math.min(matches.length,offset+pages)+' of '+matches.length:
        where==='hosted'&&!entries.hosted.length?'Check hosted accounts to include their catalogues.':
          where==='public'&&!entries.public.length?'Select a public task and check Hugging Face.':'No matching entries.';
      list.replaceChildren();
      matches.slice(offset,offset+pages).forEach(card);
    }
    function pageTo(n){
      offset=Math.max(0,n);paint();
      list.querySelector('summary')?.focus();
    }
    const reset=()=>{offset=0;paint();};
    input.oninput=source.control.onchange=filter.control.onchange=reset;
    const checks=[];
    function check(title,scope,load,error){
      const btn=button(title,'st-text-button',async()=>{
        if(btn.disabled||!box.isConnected)return;
        for(const b of checks)b.disabled=true;
        tasks.control.disabled=true;
        status.textContent='Checking…';
        try{
          const result=await load();
          if(!box.isConnected)return;
          entries[scope]=result.rows;
          status.textContent=result.message;
          source.control.value=scope;
          filter.control.value='all';
        }catch{
          entries[scope]=scope==='device'?local([]):[];
          status.textContent=error;
        }finally{
          for(const b of checks)b.disabled=false;
          tasks.control.disabled=false;
          if(box.isConnected)reset();
        }
      });
      checks.push(btn);return btn;
    }
    const accounts=check('Check hosted accounts','hosted',async()=>{
      const {models,history,checked_at}=await api('compute_models');
      return {rows:models.map(r=>({...r,scope:'hosted'})),
        message:line(models.length+' account listing'+(models.length===1?'':'s'),when(checked_at),history?null:'Work history unavailable',
          'Account access does not verify a model run.')};
    },'Account catalogues could not be checked.');
    const mac=check('Check Ollama','device',async()=>{
      const rows=await ctx.localInventory();
      return {rows:local(rows),message:rows.length+' Ollama build'+(rows.length===1?'':'s')+' reported by your Mac.'};
    },'Could not check installed builds. Open Local models to connect your Mac.');
    const publicSearch=check('Check Hugging Face','public',async()=>{
      const results=await api('model_discovery&task='+encodeURIComponent(tasks.control.value));
      if(results.status!=='checked')throw Error();
      return {rows:results.models.map(model=>({scope:'public',state:'catalogue',model})),
        message:results.models.length+' public candidate'+(results.models.length===1?'':'s')+'. Review the source, license and hardware before installation.'};
    },'Public metadata could not be checked.');
    const tools=node('details');
    tools.append(node('summary',null,'Check more sources'),
      text('Search stays in this window. These checks read model metadata. They do not send your draft, start inference or install models.'));
    if(ctx.localInventory&&window.PureStudioLocal)actions.append(mac);
    actions.append(accounts);
    tools.append(actions,text('Hugging Face receives only the selected task.'),tasks.label,publicSearch);
    box.append(title,label,source.label,filter.label,tools,status,summary,list,pager);
    panel.append(box);
    box.addEventListener('toggle',()=>{if(box.open&&!summary.textContent)reset();});
  };
})();
