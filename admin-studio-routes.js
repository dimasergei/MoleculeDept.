(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  // A saved choice is a privacy and billing boundary. It grants no execution
  // authority and contains neither machine identifiers nor account settings.
  modules.workerPicker=async({api,node,button,content,active,current,choose,manage})=>{
    const text=value=>node('p','st-dialog-description',value);
    const hint=text('Checking available workers…');hint.setAttribute('role','status');
    const options=node('div','st-options');
    content.append(text('Studio matches each task to a worker at no provider charge. Use “then” to connect up to six local tasks. Review the route before work begins.'),
      text('Only the new task and one optional attachment go to the worker. Studio saves the conversation. History, memory and connected accounts stay out of the job.'),
      hint,options,button('Manage infrastructure','st-text-button',manage));
    try{
      const {profiles,capabilities}=await api('compute_overview');
      if(!active())return;
      const activeAdapters=(capabilities?.versions||[]).filter(v=>v.operational);
      const ready=profiles.filter(p=>p.state==='ready'&&p.max_usd===0&&!['cache','voice'].includes(p.engine)&&
        (p.engine!=='extension'||activeAdapters.some(v=>v.run_profile===p.id))&&
        !['model-install','model-remove','capability-test'].includes(p.task));
      const local=ready.filter(p=>p.location==='local');
      function add(id,title,rows){
        if(!rows.length)return;
        const route='studio-compute/'+id;
        const select=button(title,'st-button',()=>{if(active())choose(route);});
        select.setAttribute('aria-pressed',String(current===route));
        const names=[...new Set(rows.map(p=>p.engine==='extension'?'offline text adapters':p.task.replaceAll('-',' ')))].sort();
        options.append(select,text(names.join(' · ')));
      }
      hint.textContent=ready.length?'This choice applies to Work in this conversation.':'No compatible workers are ready. Check worker health and limits in Infrastructure.';
      add('local','Use local workers only',local);
      if(ready.length>local.length||current==='studio-compute/auto')add('auto','Allow all zero-charge workers',ready);
    }catch{if(active())hint.textContent='Worker availability could not be checked. Your selection has not changed.';}
  };
  modules.routes=(ctx,rows,panel,input,{text,row,usd,line,clean,when,choose})=>{
    const {node,api,button}=ctx;
    const details=node('details','st-route-review');
    details.append(node('summary',null,'Compare routes'));
    const label=node('label','st-field','Where to run');
    const scope=node('select');
    for(const [key,name] of [['workers','Studio workers'],['local','Local workers only'],['connected','Workers + providers']]) {
      const item=node('option',null,name);item.value=key;scope.append(item);
    }
    if(ctx.privacy==='local')scope.value='local';
    label.append(scope);
    const max=node('label','st-field','Maximum per run (USD)');
    const cap=node('input');
    Object.assign(cap,{type:'number',step:'0.000001',min:'0',max:'100',value:'0',inputMode:'decimal',required:true});
    max.append(cap);
    const status=text('');
    status.setAttribute('role','status');
    const controls=node('div','st-compute-grid'),results=node('div');
    controls.append(label,max);
    let revision=0;
    async function compare(known){
      const draft=input.value.trim(),limit=cap.valueAsNumber,privacy=scope.value;
      if(!draft||!cap.checkValidity()||!Number.isFinite(limit)||ctx.files.length>1||!ctx.canRun()) {
        status.textContent='Enter a task and a limit from $0 to $100. Select at most one attachment.';
        return;
      }
      const key=++revision;
      submit.disabled=true;results.replaceChildren();status.textContent='Checking compatible routes…';
      try {
        const data=known||await api('compute_advice',{text:draft,privacy,ceiling_usd:limit,mime:ctx.files[0]?.mime||null});
        if(revision!==key||!details.isConnected||input.value.trim()!==draft)return;
        const task=data.task==='custom'?'Offline text adapter':data.task==='specialists'?line('Local workflow',data.step?'Step '+data.step:null,data.missing_task?.replaceAll('-',' ')):data.task.replaceAll('-',' ');
        const problem={invalid_adapter:'Enter the adapter name and one text input. See the example in the capability catalogue.',
          adapter_required:'No matching adapter is ready. Review the package or check its local worker.',
          attachment_required:'Attach a '+data.source+' file first.',
          attachment_mismatch:'The selected file does not match this task.',
          invalid_sequence:'Use two to six short tasks. Review complex requests in Specialist workflows.',
          unsupported_handoff:'This step cannot use the previous result. Check the inputs in Specialist workflows.',no_match:'No compatible route is ready within these limits.'};
        status.textContent=line(task,problem[data.issue]||'Choose a route to review',...data.blocked.map(clean));
        // A fresh comparison can nominate a verified worker for review only.
        // No request is sent to the worker and no spending authority is granted.
        const best=data.choices[0];
        const candidate=!known&&!data.issue&&limit>0&&privacy!=='local'&&
          !data.choices.some(option=>option.maximum_usd===0)&&
          best?.kind==='worker'&&best.provider==='runpod'&&best.maximum_usd>0&&best.maximum_usd<=limit&&
          rows.find(p=>p.id===best.id&&p.engine==='runpod'&&p.state==='ready'&&p.quote&&p.max_usd===best.maximum_usd);
        if(candidate&&ctx.canRun()){
          choose(candidate);
          return;
        }
        for(const [i,option] of data.choices.entries()){
          const cost=option.maximum_usd>0?line('Estimate '+usd(option.estimate_usd),'Up to '+usd(option.maximum_usd)):'No provider charge';
          const time=Number.isFinite(option.expected_ms)?Math.ceil(option.expected_ms/1000)+' s expected':null;
          const item=row(line(i===0?'Suggested':null,option.model),line(option.provider,option.location,cost));
          item.append(text(line(option.reason,time,option.queue?option.queue+' queued or active':null,
            option.successes?option.successes+' successful calls':null,option.verified_at?'Last success '+when(option.verified_at):null)));
          if(option.kind==='adapter'){
            const use=button('Review adapter job','st-button',async()=>{
              if(key!==revision||input.value.trim()!==draft||!ctx.canRun()||ctx.files.length)return;
              use.disabled=true;
              try{await ctx.run(draft,{mode:'fixed_free',model_id:'studio-compute/local',allow_paid:false,budget_usd:0});}
              finally{use.disabled=false;}
            });
            use.type='button';
            item.append(text('Version '+option.version),use);
          }else if(option.kind==='specialists'){
            const tasks=node('ol');
            for(const step of option.steps)tasks.append(node('li',null,line(step.task.replaceAll('-',' '),step.profile,
              step.requires_training_rights?'Training rights required':step.requires_voice_consent?'Voice consent required':null)));
            const use=button('Review workflow in Work','st-button',async()=>{
              if(key!==revision||input.value.trim()!==draft||!ctx.canRun())return;
              use.disabled=true;
              try{await ctx.run(draft,{mode:'fixed_free',model_id:'studio-compute/local',allow_paid:false,budget_usd:0});}
              finally{use.disabled=false;}
            });
            use.type='button';item.append(tasks,use);
          }else if(option.kind==='worker'){
            const profile=rows.find(p=>p.id===option.id);
            if(profile)item.append(button('Select '+profile.id,'st-button',()=>{
              if(key===revision&&input.value.trim()===draft)choose(profile);
            }));
          }else {
            if(option.input_mime)item.append(text('Sending this draft would share the attached image with this provider.'));
            const info=text(option.maximum_usd?'Paid use needs your approval. The provider can receive context, tools and connections from Work.':
              'Review this provider before sending. Your draft will stay in the composer.');
            const use=button('Review model','st-button',()=>{
              if(key!==revision||input.value.trim()!==draft)return;
              if(!ctx.selectHosted?.(option,draft))info.textContent='Refresh Models and check your current draft before choosing this route.';
            });
            item.append(info,use);
          }
          results.append(item);
        }
        for(const version of data.reviews||[]){
          if(!ctx.reviewVersion)continue;
          const review=row(line(version.model,version.worker),line('Local library',clean(version.state)));
          review.append(button('Review model version','st-button',()=>{
            if(revision===key&&input.value.trim()===draft)ctx.reviewVersion(version.id,version.version);
          }));
          results.append(review);
        }
        for(const id of data.install) {
          const install=rows.find(p=>p.id===id);
          if(install)results.append(button('Review installation of '+install.model.id,'st-button',()=>{
            if(revision===key)choose(install);
          }));
        }
        if(data.issue==='adapter_required'&&(data.adapter||data.review_id)&&ctx.reviewAdapter){
          if(data.adapter)results.append(text(line(data.adapter.title,data.adapter.source,data.adapter.id,data.adapter.version)),
            text('Review the example before checking public metadata. Your text stays in Studio.'));
          results.append(button(data.review_id?'Check adapter status':'Review suggested adapter','st-button',()=>{
            if(key===revision&&input.value.trim()===draft)ctx.reviewAdapter(data.adapter,data.review_id);
          }));
        }
        if(data.issue==='no_match') {
          if(data.discovery&&ctx.discoverCapability)results.append(button('Review public search','st-button',()=>{
            if(key===revision&&input.value.trim()===draft)ctx.discoverCapability(data.discovery);
          }),text('Review the suggested public term before searching. Your draft stays in Studio.'));
          results.append(button('Discover models','st-text-button',ctx.discover));
        }
      }catch{
        if(key===revision)status.textContent='Could not compare routes. Check the draft for sensitive information and refresh.';
      }finally{if(key===revision)submit.disabled=false;}
    }
    const submit=button('Compare options','st-button',()=>compare());
    submit.type='button';
    const clear=()=>{revision++;status.textContent='';results.replaceChildren();submit.disabled=false;};
    for(const el of [input,cap,scope])el.addEventListener('input',clear);
    details.append(controls,text('A $0 limit excludes paid routes. When no free route fits, Studio can select a compatible RunPod worker within your limit for review. You approve each paid run. Comparing models sends no draft or file to providers.'),submit,status,results);
    panel.append(details);
    if(ctx.compare){
      const review=ctx.compare;
      ctx.compare=null;
      details.open=true;
      queueMicrotask(()=>{
        if(!details.isConnected)return;
        void compare(review.plan);
        status.scrollIntoView?.({block:'center'});
      });
    }
    return ()=>{clear();details.open=false;};
  };
})();
