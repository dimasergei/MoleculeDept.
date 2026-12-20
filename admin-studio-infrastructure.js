(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const usd=value=>Number.isFinite(value)?'$'+Number(value.toFixed(6)).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:6}):'unknown';
  const size=n=>!Number.isSafeInteger(n)?'unknown':n<1024?n+' B':n<1048576?Math.ceil(n/1024)+' KiB':n<1073741824?(n/1048576).toFixed(1)+' MiB':(n/1073741824).toFixed(2)+' GiB';
  const when=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString():'unverified';
  const clean=value=>String(value||'unknown').replaceAll('_',' ');
  const line=(...parts)=>parts.filter(Boolean).join(' · ');
  const fields=[
    ['lifetime_usd','All-time spending (USD)',0,1e6],['monthly_usd','Monthly spending (USD)',0,1e6],
    ['daily_usd','Daily spending (USD)',0,1e6],['job_usd','Per job or voice session (USD)',0,100],
    ['runtime_seconds','Job timeout (seconds)',10,86400],['concurrency','Concurrent jobs',1,16],
    ['download_bytes','Single download (MiB)',0,65536],['storage_bytes','Model storage (MiB)',0,1048576]
  ];
  // This switch controls access to serverless models. It never boots a pod,
  // changes the worker budget, or moves an existing conversation off-device.
  modules.runPodSetting=({api,node,button,icon,locked=()=>false,models})=>{
    const root=node('div','st-settings-gpu'),row=node('div','st-plugin-line');
    const copy=node('div','st-runpod-copy'),status=node('span','st-settings-hint','Checking connection…');
    const review=node('div','st-settings-gpu-review'), toggle=button('','st-button st-settings-switch');
    const title=node('strong',null,'RunPod GPU');
    toggle.disabled=true;
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-label','RunPod GPU');
    toggle.setAttribute('aria-checked','false');
    status.setAttribute('role','status');
    copy.append(title,status);
    row.append(icon||node('span','st-plugin-monogram','R'),copy,toggle);
    root.append(row,review);
    let state=null,busy=false,ticket=0;
    const valid=s=>s && typeof s.enabled==='boolean'&&typeof s.saved==='boolean'&&typeof s.configured==='boolean'&&
      Number.isSafeInteger(s.version)&&s.version>=0&&['missing','ok','unauthorized','unavailable'].includes(s.health);
    function retryButton(){
      const retry=button('Retry','st-text-button',()=>{
        if(!retry.isConnected||busy||locked())return;
        return read();
      });
      retry.disabled=locked();
      return retry;
    }
    function show(s,message=''){
      if(!valid(s))throw Error();
      state=s;busy=false;
      review.replaceChildren();
      toggle.setAttribute('aria-checked',String(s.enabled));
      toggle.disabled=locked();
      const legacy=s.options===undefined;
      const options=Array.isArray(s.options)&&s.options.every(item=>typeof item?.enabled==='boolean')?s.options:null;
      const count=options?options.filter(item=>item.enabled).length+(s.custom?.filter(item=>item.enabled).length||0):null;
      // The saved choices survive a failed catalog check. They don't prove connectivity.
      const checkFailed=s.enabled&&s.configured&&s.health==='unavailable';
      status.textContent=s.health==='unauthorized'?'Check your RunPod API key':
        !s.configured||s.health==='missing'?'Add a RunPod API key':
        checkFailed?(options?count+' enabled · Check failed':'Check failed'):
        legacy?(s.enabled?'Qwen3 32B · In model selector':'Qwen3 32B · On demand'):
        !s.enabled?'On demand':!options?'Model list unavailable':
        count===1?'1 model':count+' models';
      if(message&&s.health!=='unauthorized'){
        if(s.enabled)review.append(node('span',null,message));
        else status.textContent=message;
      }
      if(checkFailed)review.append(retryButton());
      if(s.enabled&&options&&typeof models?.manageRunPod==='function'){
        const manage=button('Manage','st-text-button',()=>{
          if(!manage.isConnected||state!==s||busy||locked())return;
          return models.manageRunPod(checkFailed?undefined:s,manage);
        });
        manage.disabled=locked();
        manage.setAttribute('aria-label','Manage RunPod models');
        status.append(' · ',manage);
      }
      if(!s.enabled&&s.saved){
        const forget=button('Remove key','st-text-button',()=>{
          if(locked()||busy||!forget.isConnected)return;
          const cancel=button('Cancel','st-text-button',()=>show(s));
          const remove=button('Remove key','st-text-button st-danger',()=>save({enabled:false,forget:true},remove));
          review.replaceChildren(node('span',null,'Remove the saved RunPod key?'),cancel,remove);
        });
        const replace=button('Replace key','st-text-button',()=>{
          if(locked()||busy||!replace.isConnected||state!==s)return;
          enterKey();
        });
        review.append(forget,replace);
      }
    }
    async function read(message=''){
      const current=++ticket,previous=message?null:state;
      busy=true;toggle.disabled=true;
      review.replaceChildren();
      status.textContent='Checking connection…';
      try{
        const s=await api('external_model_runpod_status');
        if(!root.isConnected||current!==ticket)return;
        show(s,message);
      }catch{
        if(!root.isConnected||current!==ticket)return;
        // A failed manual retry must not take away the offline off-switch.
        // After a write, however, the former state may no longer be valid.
        if(previous)return show(previous);
        state=null;busy=false;toggle.disabled=true;
        status.textContent='Can’t check RunPod.';
        review.replaceChildren(retryButton());
      }
    }
    async function save(change,trigger){
      if(!root.isConnected||!trigger.isConnected||!state||busy||locked())return;
      busy=true;toggle.disabled=true;review.replaceChildren();
      status.textContent=change.enabled?'Connecting…':'Saving…';
      const current=++ticket;
      try{
        const s=await api('external_model_runpod',{version:state.version,...change});
        if(!valid(s)||s.version<=state.version||s.enabled!==change.enabled)throw Error();
        models?.runPodChanged?.(s.enabled);
        if(root.isConnected&&current===ticket)show(s);
      }catch(error){
        if(root.isConnected&&current===ticket)await read(error?.status===403?'Check your RunPod API key.':
          error?.status===409?'Updated elsewhere. Check the switch.':'Couldn’t confirm the change. Try again.');
      }
    }
    toggle.onclick=()=>{
      if(!root.isConnected||!state||busy||locked()||toggle.disabled)return;
      if(review.querySelector('input')){show(state);return;}
      if(state.enabled)return save({enabled:false},toggle);
      if(state.configured&&state.health!=='unauthorized')return save({enabled:true},toggle);
      enterKey();
    };
    function enterKey(){
      const input=node('input','st-runpod-key');
      Object.assign(input,{type:'password',autocomplete:'new-password',placeholder:'RunPod API key',maxLength:4096,spellcheck:false});
      input.setAttribute('aria-label','RunPod API key');
      const connect=button('Connect','st-button',()=>{
        const key=input.value.trim();
        if(!key||!input.isConnected||!review.contains(input)){input.focus();return;}
        input.value='';
        return save({enabled:true,api_key:key},connect);
      });
      input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();connect.click();}};
      status.textContent='Key stored encrypted · Pay only when using the model';
      review.replaceChildren(input,connect);
      input.focus();
    }
    queueMicrotask(()=>{if(root.isConnected)void read();});
    return root;
  };
  modules.infrastructure=ctx=>{
    const {node,button,api,content}=ctx;
    content.classList.add('st-infrastructure');
    const text=s=>node('p','st-muted',s);
    const status=node('div','st-compute-status');
    status.setAttribute('role','status');
    const sections=node('div','st-compute-sections');
    const actions=node('div','st-compute-actions');
    const refresh=button('Refresh','st-text-button',()=>load());
    actions.append(button('Back','st-text-button',ctx.back),refresh);
    const row=(title,subtitle)=>{
      const box=node('div','st-compute-item');
      box.append(node('strong',null,title),node('small',null,subtitle));return box;
    };
    let revoked=false,revision=0;
    const open=new Set(ctx.openLimits?['limits']:[]);
    function section(id,title,expanded=false) {
      const box=node('details'),heading=node('summary',null,title),panel=node('div','st-compute-panel');
      box.open=open.has(id)||expanded;
      box.append(heading,panel);
      box.ontoggle=()=>{if(box.isConnected) box.open?open.add(id):open.delete(id);};
      sections.append(box);
      return panel;
    }
    const changed=()=>{status.textContent='Changes are pending. Save limits or reload the panel to discard them.';refresh.disabled=true;};
    function limits(panel,policy) {
      const form=node('form','st-compute-limits');
      const label=node('label','st-toggle-row','Allow paid GPU requests');
      const enabled=node('input'); enabled.type='checkbox';enabled.checked=policy.gpu_enabled===true;
      label.prepend(enabled);
      form.append(label);
      const numbers=new Map(),grid=node('div','st-compute-grid');
      for (const [key,title,min,max] of fields) {
        const field=node('label','st-field',title),input=node('input');
        const money=key.endsWith('_usd'),bytes=key.endsWith('_bytes');
        Object.assign(input,{type:'number',name:key,min,max,step:money?0.000001:bytes?'any':1,required:!money,
          placeholder:money?'No ceiling':'0',value:policy[key]==null?'':policy[key]/(bytes?1048576:1)});
        input.inputMode=money||bytes?'decimal':'numeric';
        numbers.set(key,input);field.append(input);grid.append(field);
      }
      const review=node('div');
      const save=button('Review limits');save.type='submit';
      form.append(grid,text('Spending limits cover Work, Chat and natural voice. Enter 0 to prohibit spending. Paid GPU requests require every ceiling and a separate job approval. Policy changes stop active workers at their next check.'),save,review);
      form.oninput=()=>{changed();review.replaceChildren();save.disabled=false;};
      form.onsubmit=e=>{
        e.preventDefault();
        if (!form.reportValidity()||save.disabled) return;
        const value={gpu_enabled:enabled.checked};
        for(const [key,input] of numbers) {
          if (input.value===''&&enabled.checked) {input.focus();status.textContent='Set all four spending limits before enabling GPUs.';return;}
          value[key]=input.value===''?null:key.endsWith('_bytes')?Math.round(input.valueAsNumber*1048576):input.valueAsNumber;
        }
        if(value.download_bytes>value.storage_bytes){status.textContent='The download limit must fit in model storage.';return;}
        save.disabled=true;
        const commit=button('Confirm and save','st-button',async()=>{
          if(commit.disabled||revoked) return;
          const snapshot=revision;
          commit.disabled=true;
          for(const input of form.elements) input.disabled=true;
          try {
            await api('resource_limits',{limits:value,version:policy.version,confirm:true});
            if(!revoked&&snapshot===revision) {open.add('limits');await load('Limits saved. ');}
          } catch(error) {
            if(revoked||snapshot!==revision)return;
            refresh.disabled=false;
            status.textContent=error.status===409?'Limits changed in another session. Refresh to review the current policy.':'Limits could not be saved. Refresh to check the latest policy.';
          }
        });
        review.replaceChildren(text('Paid GPU requests '+(enabled.checked?'enabled':'disabled')+'. '+fields.filter(([key])=>key.endsWith('_usd'))
          .map(([key,title])=>title.replace(' (USD)','')+' '+(value[key]===null?'uncapped':usd(value[key]))).join(' · ')),commit);
        commit.focus();
      };
      panel.append(form);
    }

    function launch(rows) {
      const panel=section('execute',rows.length?'Run a worker in Work':'Find a route in Work',!!ctx.compare);
      const form=node('form');
      const label=node('label','st-field','Worker'),select=node('select');
      const option=(value,title)=>{const item=node('option',null,title);item.value=value;select.append(item);};
      const localFirst=ctx.privacy==='local';
      if(localFirst)option('local','Local only');
      if (ctx.privacy==='workers'||rows.some(p=>p.max_usd===0)) option('auto','Automatic · $0');
      if (!localFirst&&rows.some(p=>p.location==='local')) option('local','Local only');
      for (const p of rows) option('profile/'+p.id,line(p.model.name,p.task,p.location,p.acquisition?p.version:null,p.max_usd?'up to '+usd(p.max_usd):null));
      select.setAttribute('aria-label','Worker');label.append(select);
      const input=node('textarea');Object.assign(input,{rows:3,maxLength:16000,value:ctx.compare?.message||ctx.draft,required:true,placeholder:'Describe the task or enter source for a code worker.'});
      input.setAttribute('aria-label','Task');
      const title=node('label','st-field','Task');title.append(input);
      const note=text(''),specific=text(''),help=text('');
      const submit=button('Review in Work');submit.type='submit';
      const variants=node('div');
      const batch=modules.creativeBatch?.(ctx,rows,variants,()=>selection());
      function selection() {
        const p=rows.find(item=>'profile/'+item.id===select.value);
        const management=p&&['model-install','model-remove','capability-test'].includes(p.task);
        title.hidden=!!management;input.disabled=!!management;
        const hint=p?.input_guide||'';
        help.hidden=!hint;help.textContent=hint;
        const cost=p?.max_usd?'Estimated '+usd(p.estimate_usd)+' · maximum '+usd(p.max_usd)+' on '+p.account:'No provider charge';
        specific.textContent=p?line(cost,p.seconds+' s limit',p.workflow,p.version,p.requires_voice_consent?'Voice consent required':null,
          p.weights?(p.task==='model-remove'?'Remove this version':p.storage_bytes?'Download '+size(p.storage_bytes):'Verify existing files'):null,p.model.license):'Studio will select a compatible worker with no provider charge. Review the route before it starts.';
        const plan=batch?.(p,input.value.trim());
        submit.textContent=plan?.graph?'Review batch in Work':'Review in Work';
        submit.disabled=!ctx.canRun()||ctx.files.length>1||management&&!!ctx.files.length||(!management&&!input.value.trim())||!!plan?.error;
        note.textContent=!ctx.canRun()?'Open an idle Studio conversation to start a worker.':ctx.files.length>1?'Select at most one attachment.':
          management&&ctx.files.length?'Clear attachments before managing a model or testing an adapter.':
          'Only this task'+(ctx.files.length?' and '+ctx.files[0].name:'')+' will go to the worker. Work saves the result here. No conversation history or account connections are sent.';
        return p;
      }
      form.onsubmit=async e=>{
        e.preventDefault();
        const p=selection();
        if(revoked||submit.disabled)return;
        submit.disabled=true;
        const task=input.disabled?p.task+' · '+p.model.id+' · '+p.version:input.value.trim();
        const plan=batch?.(p,task);
        if(plan?.graph)return ctx.run(plan.graph,{mode:'fixed_free',model_id:'studio-compute/team',allow_paid:false,budget_usd:0});
        await ctx.run(task,{mode:p?.max_usd?'fixed_paid':'fixed_free',model_id:'studio-compute/'+select.value,
          allow_paid:!!p?.max_usd,budget_usd:p?.max_usd||0});
      };
      input.oninput=()=>{ctx.draft=input.value;selection();};
      form.append(label,specific,help,title,variants,note,submit);panel.append(form);
      if(!rows.length) {
        label.hidden=specific.hidden=submit.hidden=note.hidden=true;
        form.onsubmit=e=>e.preventDefault();
      }
      const clear=modules.routes?.(ctx,rows,panel,input,{text,row,usd,line,clean,when,choose:p=>{
        select.value='profile/'+p.id;selection();clear?.();submit.focus();
      }});
      select.onchange=()=>{clear?.();selection();};
      ctx.selectWorker=id=>{
        if(!rows.some(p=>p.id===id))return;
        panel.parentElement.open=true;
        select.value='profile/'+id;clear?.();selection();input.focus();
      };
      selection();
    }

    function usageHistory(panel) {
      const body=node('div'),label=node('label','st-field','Show usage'),filter=node('select');
      const names={all:'All activity',held:'Open holds',charged:'Recorded charges',device:'Saved device replies',
        chat:'Legacy Chat',voice:'Natural voice',compute:'Workers',model:'Model steps',tool:'Other tools'};
      for(const [key,value] of Object.entries(names)){
        const item=node('option',null,value);item.value=key;filter.append(item);
      }
      label.append(filter);
      const notice=text(''),list=node('div'),nav=node('div','st-compute-actions');
      notice.setAttribute('role','status');
      const basis={free:'No provider charge',provider:'Provider report',estimate:'Estimate',historical:'Historical record',
        reserved:'Reserved',unresolved:'Unresolved',reconciled:'Verified Pod bill'};
      function format(r){
        const c=r.counters||{},held=r.booked_usd==null;
        const label=({compute_run:'Worker job',compute_run_paid:'Paid worker job',delegate_work:'Specialist workflow',
          generate_image:'Image generation',generate_image_paid:'Paid image generation'})[r.label];
        const card=row(typeof label==='string'?label:r.label,line(held?usd(r.reserved_usd)+' held':usd(r.booked_usd),basis[r.basis]||'Unknown'));
        const timing=r.service==='device'?null:Date.parse(r.finished_at)-Date.parse(r.started_at);
        const duration=Number.isFinite(c.runtime_ms)?c.runtime_ms:timing;
        const source=r.service==='device'?'Saved device reply':names[r.service||r.category];
        card.append(text(line(when(r.started_at),source,
          Number.isFinite(duration)&&duration>=0?(duration/1000).toFixed(2)+' s'+(r.service==='device'?' reported by device':''):null)));
        const metrics=line(c.input_tokens!=null?c.input_tokens+' input tokens':null,
          c.output_tokens!=null?c.output_tokens+' output tokens':null,c.cached_tokens?c.cached_tokens+' cached':null,
          c.audio_tokens?c.audio_tokens+' audio tokens':null,c.gpu_ms!=null?(c.gpu_ms/1000).toFixed(2)+' GPU s':null,
          c.input_bytes!=null?size(c.input_bytes)+' in':null,c.output_bytes!=null?size(c.output_bytes)+' out':null,
          c.uploaded_bytes!=null?size(c.uploaded_bytes)+' uploaded':null,c.download_bytes!=null?size(c.download_bytes)+' downloaded':null);
        if(metrics)card.append(text(metrics));
        if(r.operation)card.append(text(line(clean(r.operation).replaceAll('-',' '),r.profile)));
        if(r.review&&held&&r.reserved_usd>0)card.append(text('Charge unconfirmed. This hold still counts toward spending limits. Check provider usage before retrying.'));
        if(!held&&r.booked_usd>r.reserved_usd)card.append(text('Above the original reservation of '+usd(r.reserved_usd)+'. Review the provider bill.'));
        return card;
      }
      let ticket=0;
      const toggle=button('View usage details','st-text-button',()=>{
        body.hidden=!body.hidden;
        toggle.textContent=body.hidden?'View usage details':'Hide usage details';
        toggle.setAttribute('aria-expanded',String(!body.hidden));
        if(body.hidden){ticket++;list.replaceChildren();nav.replaceChildren();return;}
        void page([]);
      });
      async function page(cursors){
        const current=++ticket,scope=filter.value,before=cursors.at(-1);
        const active=()=>!revoked&&current===ticket&&body.isConnected&&!body.hidden;
        notice.textContent='Checking usage…';
        list.replaceChildren();nav.replaceChildren();
        try{
          const data=await api('compute_usage&scope='+encodeURIComponent(scope)+(before?'&before='+encodeURIComponent(before):''));
          if(!active())return;
          list.replaceChildren(...data.rows.map(format));
          notice.textContent=data.rows.length?'Page '+(cursors.length+1)+' · Latest first':'No matching usage records.';
          const turn=next=>{filter.focus();void page(next);};
          if(cursors.length)nav.append(button('Newer activity','st-text-button',()=>turn(cursors.slice(0,-1))));
          if(data.next)nav.append(button('Older activity','st-text-button',()=>turn([...cursors,data.next])));
        }catch{
          if(!active())return;
          notice.textContent='Usage records could not be loaded.';
          nav.append(button('Try again','st-text-button',()=>page(cursors)));
        }
      }
      body.hidden=true;toggle.setAttribute('aria-expanded','false');
      filter.onchange=()=>page([]);
      body.append(label,notice,list,nav);
      panel.append(toggle,body);
    }
    function render(data) {
      sections.replaceChildren();
      const {workers,jobs,events,profiles,billing}=data;
      const ready=profiles.filter(p=>p.state==='ready');
      const runners=ready.filter(p=>p.engine!=='extension');
      if(runners.length||modules.routes)launch(runners);
      if(runners.some(p=>p.specialists?.length))modules.specialists?.(ctx,section('team','Specialist workflows'),runners,{text,line});
      const models=section('models','Models and workers · '+runners.filter(p=>p.engine!=='cache').length+' ready');
      if(!profiles.length&&!data.library) models.append(text(data.invalid?'Worker configuration could not be validated.':'No workers configured. An operator can connect the signed Studio worker using a reviewed profile.'));
      for(const w of workers) models.append(row(w.id,line(w.online?'Online':'Offline','Last seen '+when(w.seen_at))));
      modules.modelRegistry?.(ctx,models,data,{line,text,when,size,usd,clean});
      const details=node('details');
      details.append(node('summary',null,'Worker profiles'));
      for(const p of profiles.filter(r=>!r.acquisition)) {
        const model=p.model;
        const item=row(model.name,line(p.engine,p.task,p.location,clean(p.state)));
        const history=model.benchmark;
        item.append(text(line(model.id,p.version,model.quantization,model.bytes?size(model.bytes):null,
          model.context_length?model.context_length.toLocaleString()+' tokens':null,model.license,
          model.hardware?.required_vram_mb?model.hardware.required_vram_mb+' MiB VRAM':null)));
        item.append(text(line(history?.successes?history.successes+' completed · mean '+(history.mean_ms/1000).toFixed(1)+' s':'No successful job in recent history',
          p.queue?p.queue+' queued or active':null,p.max_usd?'Up to '+usd(p.max_usd):'No provider charge')));
        if(p.weights) {
          const bundle=node('details');
          bundle.append(node('summary',null,line(p.model.installed===true?'Installed':p.model.installed===false?'Unverified':'Unknown',
            p.weights.files.length+' files',size(p.weights.bytes))));
          if(p.model.verified_at)bundle.append(text('Verified '+when(p.model.verified_at)));
          for(const f of p.weights.files)bundle.append(row(f.slot+' · '+f.file,line(f.repository,f.revision,f.license,size(f.size),f.sha256)));
          item.append(bundle);
        }
        details.append(item);
      }
      if(details.childElementCount>1)models.append(details);
      models.append(button('Discover models','st-text-button',ctx.discover));
      ctx.proposeModel=null;
      if(data.library&&modules.modelLibrary) {
        const library=section('library','Local model library',!!ctx.openLibrary);
        ctx.proposeModel=modules.modelLibrary(ctx,library,data.library,{text,line,row,size,when,load});
        if(ctx.openLibrary){
          ctx.openLibrary=false;
          requestAnimationFrame(()=>{if(library.isConnected)library.parentElement.scrollIntoView({block:'start'});});
        }
      }
      const activity=section('jobs','Jobs · '+jobs.filter(j=>['running','claimed','queued'].includes(j.state)).length+' active');
      const reusable=new Map();
      if(!jobs.length)activity.append(text('No worker jobs yet.'));
      for(const j of jobs){
        const m=j.metrics||{};
        const card=row(line(j.route.specialist,j.route.operation,clean(j.state)),line(j.route.role,j.worker_id,j.route.profile,j.route.workflow,j.route.version,when(j.updated_at)));
        card.append(text(line(j.progress?.stage&&clean(j.progress.stage),Number.isInteger(j.progress?.percent)?j.progress.percent+'%':null,
          m.runtime_ms!=null?(m.runtime_ms/1000).toFixed(1)+' s':null,j.code&&clean(j.code),
          j.cost_usd!=null?usd(j.cost_usd)+' '+clean(j.basis):'Ceiling '+usd(j.route.max_usd))));
        const usage=line(j.remote?.gpu,m.gpu_ms!=null?(m.gpu_ms/1000).toFixed(2)+' s on GPU':null,
          Number.isFinite(m.utilization_percent)?m.utilization_percent+'% sampled GPU utilization':null,
          m.input_tokens!=null?m.input_tokens+' input tokens':null,m.output_tokens!=null?m.output_tokens+' output tokens':null,
          m.frames?m.frames+' frames':null,m.sample_rate?m.sample_rate+' Hz':null,m.input_bytes?size(m.input_bytes)+' input':null,
          m.uploaded_bytes?size(m.uploaded_bytes)+' uploaded':null,m.download_bytes?size(m.download_bytes)+' downloaded':null);
        if(usage)card.append(text(usage));
        if(j.bill) card.append(text(line('Provider GPU '+usd(j.bill.gpu_usd),'Disk '+usd(j.bill.disk_usd),
          (j.bill.billed_ms/1000).toFixed(1)+' billed seconds',j.bill.total_usd>j.route.max_usd?'Over limit. Paid GPUs paused.':null)));
        if(j.state==='uncertain')card.append(text('Verify this job with the operator before retrying. Job '+j.id));
        if(j.state==='completed'&&!['cache','voice','extension'].includes(j.route.engine))reusable.set(j.id,card);
        activity.append(card);
      }
      const capabilities=section('workflows','Workflows and capabilities');
      for(const p of profiles.filter(p=>!p.acquisition&&!['ollama','compatible'].includes(p.engine)))
        capabilities.append(row(p.task,line(p.id,p.workflow,p.version,clean(p.state),p.model.license)));
      if(!capabilities.childElementCount)capabilities.append(text('No reviewed workflows are registered.'));
      const save=modules.workflowLibrary?.(ctx,capabilities,{text,line,row,usd,clean,when});
      if(save)for(const [id,card] of reusable)card.append(button('Save as workflow','st-text-button',()=>save(id)));
      ctx.discoverCapability=modules.capabilities?.(ctx,section('catalogue','Capability catalogue'),data.capabilities,{text,line,row,size,when,load});
      const tableWorker=runners.some(p=>p.task==='data-processing'&&p.workflow==='rows-v1'&&p.model.id==='studio-rows'&&
        p.engine==='container'&&p.location==='local'&&p.max_usd===0);
      modules.research?.(ctx,section('research','Research sources'),{text,line,row,size,when,tableWorker});
      const hardware=section('hardware','GPU resources and storage');
      for(const w of workers)hardware.append(row(w.id,line('Model storage '+size(w.health.storage_bytes),'Free disk '+size(w.health.available_bytes),
        w.health.vram_mb?w.health.vram_mb+' MiB VRAM':null)));
      const mounted=new Set(),endpoints=new Map();
      for(const p of profiles.filter(p=>p.quote)) {
        const q=p.quote;
        hardware.append(row(p.model.id,line(q.count+' × '+q.gpu,q.region,usd(q.hourly_micros/1e6)+'/hour',
          'Expected '+q.expected_seconds+' s',clean(p.state),q.volume_set?
            q.inventory_verified_at?'Inventory matched the review from '+when(q.inventory_verified_at):'Model checks after startup':null)));
        if(q.mode==='serverless'&&q.endpoint){
          const key=p.account+'/'+q.endpoint;
          const bill=workers.find(w=>w.id===p.worker)?.health?.endpoints?.[p.id];
          const previous=endpoints.get(key)?.bill;
          if(!previous||bill&&Date.parse(bill.to)>Date.parse(previous.to))
            endpoints.set(key,{id:q.endpoint,account:p.account,bill});
        }
        if(!q.volume||mounted.has(p.account+'/'+q.volume))continue;
        mounted.add(p.account+'/'+q.volume);
        const bill=workers.find(w=>w.id===p.worker)?.health?.volumes?.[p.id];
        const storage=row(q.volume,line(p.account,q.volume_gb+' GB',clean(q.volume_tier),q.region));
        storage.append(text(bill?.reported_storage_usd!=null?
          line('Provider storage '+usd(bill.reported_storage_usd),bill.hourly_records+' of 24 hours ending '+when(bill.to),
            bill.complete?null:'Partial report','Separate from job charges'):'Storage bill unavailable'));
        hardware.append(storage);
      }
      for(const {id,account,bill} of endpoints.values()){
        const item=row('Serverless endpoint '+id,line(account,bill?.total_usd!=null?'Provider total '+usd(bill.total_usd):'Endpoint bill unavailable'));
        if(bill?.total_usd!=null){
          item.append(text(line('GPU '+usd(bill.gpu_usd),'CPU '+usd(bill.cpu_usd),'Disk '+usd(bill.disk_usd),
            (bill.billed_ms/1000).toFixed(1)+' billed worker seconds')),
            text(line(bill.hourly_records+' of 24 hours ending '+when(bill.to),bill.complete?null:'Partial report')));
        }
        hardware.append(item);
      }
      if(endpoints.size)hardware.append(text('Endpoint totals can include other jobs and idle workers. Studio keeps each job’s estimate until it has a bill for that job.'));
      hardware.append(text('Persistent volumes can incur charges while compute is off.'),button('Check RunPod estimates','st-text-button',ctx.gpu));
      const usage=section('usage','Usage and costs');
      const totals=billing.totals;
      usage.append(row('Recorded '+usd(totals.booked_usd),'Provider reports '+usd(totals.provider_usd)+' · estimates '+usd(totals.estimated_usd)+' · historical '+usd(totals.historical_usd)),
        row('Reserved '+usd(totals.reserved_usd),'Committed today '+usd(totals.day_committed_usd)+' · this month '+usd(totals.month_committed_usd)+' · UTC'));
      usageHistory(usage);
      for(const r of billing.last_30_days) usage.append(row(r.label,line(r.category,r.calls+' calls in 30 days',usd(r.booked_usd)+' recorded',usd(r.held_usd)+' held')));
      limits(section('limits','Spending and resource limits'),billing.policy);
      const logs=section('logs','Activity log');
      if(!events.length)logs.append(text('No recent worker events.'));
      for(const event of events)logs.append(row(line(event.worker_id,clean(event.state)),line(when(event.created_at),event.job_id)));

    }
    async function load(prefix='') {
      const ticket=++revision;
      refresh.disabled=true;status.textContent=prefix+'Checking workers and recent jobs…';
      try{
        const data=await api('compute_overview');
        if (revoked||ticket!==revision)return;
        render(data);
        const count=data.workers.filter(w=>w.online).length;
        status.textContent=prefix+count+(count===1?' worker online · ':' workers online · ')+(data.billing.policy.gpu_enabled?'GPU requests require approval':'Paid GPUs disabled');
      }catch {
        if(!revoked&&ticket===revision) {
          sections.replaceChildren();
          status.textContent=prefix+'Infrastructure could not be verified. Check the Studio migrations and refresh.';
        }
      }finally{if(!revoked&&ticket===revision)refresh.disabled=false;}
    }
    content.append(actions,status,sections);void load();
    return ()=>{revoked=true;revision++;content.classList.remove('st-infrastructure');};
  };
})();
