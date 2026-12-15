(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  modules.routes=(ctx,rows,panel,input,{text,row,usd,line,clean,when,choose})=>{
    const {node,api,button}=ctx;
    const details=node('details','st-route-review');
    details.append(node('summary',null,'Compare routes'));
    const label=node('label','st-field','Where to run');
    const scope=node('select');
    for(const [key,name] of [['workers','Studio workers'],['local','Local workers only'],['connected','Workers and connected models']]) {
      const item=node('option',null,name);item.value=key;scope.append(item);
    }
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
    const submit=button('Compare options','st-button',async()=>{
      const draft=input.value.trim(),limit=cap.valueAsNumber,privacy=scope.value;
      if(!draft||!cap.checkValidity()||!Number.isFinite(limit)||ctx.files.length>1||!ctx.canRun()) {
        status.textContent='Enter a task and a limit from $0 to $100. Select at most one attachment.';
        return;
      }
      const key=++revision;
      submit.disabled=true;results.replaceChildren();status.textContent='Checking compatible routes…';
      try {
        const data=await api('compute_advice',{text:draft,privacy,ceiling_usd:limit,mime:ctx.files[0]?.mime||null});
        if(revision!==key||!details.isConnected||input.value.trim()!==draft)return;
        const task=data.task.replaceAll('-',' ');
        const problem={attachment_required:'Attach a '+data.source+' file first.',
          attachment_mismatch:'The selected file does not match this task.',no_match:'No compatible route is ready within these limits.'};
        status.textContent=line(task,problem[data.issue]||'Choose a route to review',...data.blocked.map(clean));
        for(const [i,option] of data.choices.entries()){
          const cost=option.maximum_usd>0?line('Estimate '+usd(option.estimate_usd),'Up to '+usd(option.maximum_usd)):'No provider charge';
          const time=Number.isFinite(option.expected_ms)?Math.ceil(option.expected_ms/1000)+' s expected':null;
          const item=row(line(i===0?'Suggested':null,option.model),line(option.provider,option.location,cost));
          item.append(text(line(option.reason,time,option.queue?option.queue+' queued or active':null,
            option.successes?option.successes+' successful calls':null,option.verified_at?'Last success '+when(option.verified_at):null)));
          if(option.kind==='worker'){
            const profile=rows.find(p=>p.id===option.id);
            if(profile)item.append(button('Select '+profile.id,'st-button',()=>{
              if(key===revision&&input.value.trim()===draft)choose(profile);
            }));
          }else {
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
        for(const id of data.install) {
          const install=rows.find(p=>p.id===id);
          if(install)results.append(button('Review installation of '+install.model.id,'st-button',()=>{
            if(revision===key)choose(install);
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
    });
    submit.type='button';
    const clear=()=>{revision++;status.textContent='';results.replaceChildren();submit.disabled=false;};
    for(const el of [input,cap,scope])el.addEventListener('input',clear);
    details.append(controls,text('A $0 limit excludes paid routes. Checking connected models sends no draft to providers.'),submit,status,results);
    panel.append(details);
    return ()=>{clear();details.open=false;};
  };
})();
