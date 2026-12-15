(()=>{
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  modules.completedModelChange=step=>{
    if(step?.name!=='compute_run'||step.status!=='completed'||step.error||step.truncated||
      typeof step.content!=='string'||step.content.length>32000)return false;
    try{
      const {state,operation,model_set,library_version,output}=JSON.parse(step.content);
      if(state!=='completed'||!['model-install','model-remove'].includes(operation)||
        !/^[a-f0-9]{64}$/.test(model_set)||!library_version)return false;
      const proof=JSON.parse(output);
      return (operation==='model-install'?proof.installed:proof.removed)===model_set;
    }catch{return false;}
  };
  modules.modelDraft=step=>{
    if(step?.name!=='capability_inspect'||step.status!=='completed'||step.error||step.truncated||
      typeof step.content!=='string'||step.content.length>32000)return null;
    try{
      const {state,untrusted,source,id,revision}=JSON.parse(step.content);
      if(state!=='review_required'||untrusted!==true||source!=='huggingface'||typeof id!=='string'||
        !/^[a-zA-Z0-9][\w-]{0,95}\/[\w-][\w.-]{0,95}$/.test(id)||typeof revision!=='string'||!/^[a-f0-9]{40}$/.test(revision))return null;
      return {source,id,revision,link:'https://huggingface.co/'+id+'/tree/'+revision};
    }catch{return null;}
  };
  const name=task=>({'text-generation':'Text','vision':'Image understanding',embeddings:'Embeddings',
    coding:'Coding',reasoning:'Reasoning',reranking:'Reranking','background-removal':'Background removal',
    'text-to-image':'Generate an image','image-to-image':'Edit an image','text-to-video':'Generate a video',
    'image-to-video':'Animate an image','text-to-audio':'Generate audio','video-to-video':'Restyle a clip','video-upscale':'Upscale a video','frame-interpolation':'Frame interpolation'})[task]||task;
  function format(plan){
    if(plan.schema!==2)return plan.context_length+' token context';
    const {width,height,frames,fps,steps,scale,multiplier,duration}=plan.settings;
    return [width&&height&&width+' × '+height,frames&&frames+(fps?' frames':' frames maximum'),fps&&fps+' fps',
      duration&&duration+' seconds',steps&&steps+' steps',scale&&scale+'× size',multiplier&&multiplier+'× frame rate'].filter(Boolean).join(' · ');
  }
  modules.modelLibrary=(ctx,panel,library,{text,line,row,size,when,load})=>{
    const {api,node,button}=ctx;
    const note=text('');
    note.setAttribute('role','status');
    panel.append(note);
    const message=value=>{note.textContent=value;note.scrollIntoView({block:'nearest'});};
    function select(parent,title){
      const box=node('label','st-field',title),input=node('select');
      input.required=true;input.setAttribute('aria-label',title);box.append(input);parent.append(box);
      return input;
    }
    const option=(input,value,title)=>{
      const item=node('option',null,title);item.value=value;input.append(item);
    };
    function number(parent,title){
      const field=node('label','st-field',title),input=node('input');
      Object.assign(input,{type:'number',min:'1',step:'1',inputMode:'numeric',required:true});
      field.append(input);parent.append(field);
      return input;
    }
    function launch(v,remove){
      if(!ctx.canRun()||ctx.files.length)return message('Open an idle conversation and clear attachments to review a model change.');
      const task=remove?'Remove':'Install or verify';
      const id=remove?v.remove:v.install;
      return ctx.run(task+' '+v.plan.files[0].repository+' · '+v.plan.files[0].file,{
        model_id:'studio-compute/profile/'+id,mode:'fixed_free',allow_paid:false,budget_usd:0});
    }
    function change(card,v,state,title,explain){
      const review=node('div');review.hidden=true;
      const open=button(title,'st-text-button',()=>{open.hidden=true;review.hidden=false;commit.focus();});
      const cancel=button('Cancel','st-text-button',()=>{review.hidden=true;open.hidden=false;open.focus();});
      const commit=button({enabled:'Confirm activation',disabled:'Confirm deactivation',archived:'Confirm archive'}[state],'st-button',async()=>{
        commit.disabled=cancel.disabled=true;
        try{
          await api('model_change',{id:v.id,version:v.version,state,confirm:true});
          await load('Model '+state+'. ');
        }catch(err){
          commit.disabled=cancel.disabled=false;
          message(err.message||'The model changed. Refresh this view.');
        }
      });
      review.append(text(explain),commit,cancel);
      card.append(open,review);
    }
    for(const p of library.policies){
      panel.append(row(line(p.worker,p.online?'Online':'Offline',p.available+' of '+p.slots+' slots available'),
        line(p.engine==='comfy'?'Local CPU · ComfyUI':'Local CPU · GGUF',size(p.max_bytes)+' per version',p.memory_mb+' MiB memory',p.seconds+' s limit')));
      const limits=node('details');
      limits.append(node('summary',null,'Approved sources and tasks'),text(p.repositories.join(' · ')),text(p.licenses.join(' · ')),text(p.tasks.map(name).join(' · ')));
      panel.append(limits);
    }
    panel.append(button('Find a public model','st-button',()=>ctx.discoverCapability?.({source:'huggingface',query:''})),
      text('Choose an approved public GGUF or Safetensors file. Review downloads in Work. You can enable a model after the worker tests it.'));
    const versions=new Map();
    ctx.reviewVersion=(id,expected)=>{
      const card=versions.get(id);
      if(!card?.isConnected||expected&&library.versions.find(v=>v.id===id)?.version!==expected){
        panel.parentElement.open=true;
        message('Refresh Infrastructure to review the latest model version.');
        return;
      }
      panel.parentElement.open=card.open=true;
      card.querySelector('summary')?.focus();
      card.scrollIntoView?.({block:'start'});
    };
    for(const v of library.versions){
      const {plan}=v,first=plan.files[0];
      const card=node('details','st-package');
      versions.set(v.id,card);
      const status=!v.configured?'Policy unavailable':!v.synced?'Waiting for the worker':v.run?'Ready to use':
        v.verified?'Verified · '+v.state:v.installed?'Installed · check pending or failed':v.install?'Ready to install':'Check worker and limits';
      card.append(node('summary',null,line(first.repository,status)),
        text(line(v.worker_id,name(plan.task),plan.recipe,format(plan),first.license)),
        text(line('Revision',first.revision)));
      for(const file of plan.files)card.append(row(file.file,line(file.slot,size(file.size),'SHA-256 '+file.sha256)));
      if(v.install)card.append(button(v.installed?'Verify again in Work':'Review download in Work','st-button',()=>launch(v,false)));
      if(v.remove)card.append(button('Review removal in Work','st-text-button',()=>launch(v,true)));
      if(v.run)card.append(button('Select in Work','st-button',()=>ctx.selectWorker?.(v.run)));
      if(v.can_enable)change(card,v,'enabled','Enable model','Allow this exact model for compatible Work tasks on this local worker. Each job requires approval.');
      if(v.state==='enabled')change(card,v,'disabled','Disable model','Stop new jobs and revoke queued or running use of this version. Stored files remain in the library.');
      if(v.can_archive)change(card,v,'archived','Archive version','Hide this uninstalled version and free the profile slot. This keeps the review history.');
      const history=node('details');
      history.append(node('summary',null,'Approval history'),text('Plan '+v.digest));
      for(const event of library.events.filter(e=>e.model_id===v.id))
        history.append(text(line(when(event.created_at),event.state,event.tested_at?'Checked '+when(event.tested_at):null)));
      card.append(history);panel.append(card);
    }

    function propose(info,box) {
      const license=info.license?.toLowerCase();
      const matching=(p,file)=>p.rules?.filter(r=>{
        if(r.license!==license||r.repository!==info.id||r.file!==file)return false;
        const paths=[file,...Object.values(r.dependencies||{})];
        const parts=paths.map(name=>info.weights.filter(f=>f.file===name));
        return parts.every(rows=>rows.length===1)&&new Set(parts.map(([f])=>f.sha256)).size===paths.length&&
          parts.reduce((sum,[f])=>sum+f.size,0)<=p.max_bytes;
      });
      const files=p=>info.weights.filter(f=>f.size<=p.max_bytes&&(p.engine==='comfy'?matching(p,f.file).length:
        f.file.endsWith('.gguf')&&!/-\d{5}-of-\d{5}\.gguf$/i.test(f.file)));
      const choices=library.policies.filter(p=>p.licenses.includes(info.license?.toLowerCase())&&
        (p.repositories.includes(info.id)||p.repositories.includes(info.id.split('/')[0]+'/*'))&&
        files(p).length);
      if(!choices.length){
        const related=library.policies.some(p=>p.rules?.some(r=>r.repository===info.id&&r.license===license&&r.dependencies));
        box.append(text(related?'No complete model set fits the local policy. Check every required file and the combined size.':
          'No local library policy covers this source, license, file and size.'));
        return;
      }
      const form=node('form'),result=node('div');
      const worker=select(form,'Model worker'),primary=select(form,'Model file'),task=select(form,'Inference task');
      const projector=select(form,'Vision projector'),recipe=select(form,'Runtime format');
      const grid=node('div','st-compute-grid');
      const context=number(grid,'Context tokens'),output=number(grid,'Output tokens');
      const infoText=text(''),dependencies=node('div');
      function showDependencies(){
        dependencies.replaceChildren();
        const p=selected();
        if(p?.engine!=='comfy')return;
        const rule=matching(p,primary.value).find(r=>r.task===task.value&&r.recipe===recipe.value);
        if(!rule?.dependencies)return;
        const inputs=Object.entries(rule.dependencies);
        dependencies.append(text('This version also needs '+inputs.length+(inputs.length===1?' file':' files')+' from the same revision.'));
        for(const [slot,path] of inputs){
          const item=info.weights.find(f=>f.file===path);
          dependencies.append(row(path,line(slot,size(item.size))));
        }
      }
      recipe.onchange=showDependencies;
      for(const p of choices)option(worker,p.worker,line(p.worker,p.online?'Online':'Offline'));
      const selected=()=>choices.find(p=>p.worker===worker.value);
      function update(){
        const p=selected(),creative=p.engine==='comfy';
        const vision=task.value==='vision';
        const formats=creative?matching(p,primary.value).filter(r=>r.task===task.value).map(r=>r.recipe):p.recipes[task.value];
        grid.hidden=context.disabled=creative;
        projector.disabled=projector.parentElement.hidden=!vision;
        output.disabled=output.parentElement.hidden=creative||['embeddings','reranking'].includes(task.value);
        recipe.replaceChildren();
        if(formats.length>1)option(recipe,'','Choose the documented format');
        for(const value of formats)option(recipe,value,value);
        showDependencies();
        if(!creative){
          context.min='128';context.max=String(p.max_context);
          context.value=String(Math.min(output.disabled?512:2048,p.max_context));
          output.max=String(p.max_output);output.value=String(Math.min(p.max_output,128,context.value-64));
        }
        infoText.textContent=line('Check the source documentation for the task and format.',size(p.max_bytes)+' combined limit',
          p.available?'No provider charge':'All worker slots are in use');
      }
      function tasks(){
        const p=selected();
        task.replaceChildren();
        const visible=p.engine==='comfy'?[...new Set(matching(p,primary.value).map(r=>r.task))]:p.tasks;
        for(const value of visible)option(task,value,name(value));
        update();
      }
      function populate(){
        const p=selected();
        primary.replaceChildren();projector.replaceChildren();task.replaceChildren();
        for(const input of [primary,projector]){
          option(input,'','Select a file');
          for(const f of files(p))option(input,f.file,line(f.file,size(f.size)));
        }
        if(primary.options.length===2)primary.selectedIndex=1;
        primary.onchange=p.engine==='comfy'?tasks:null;
        tasks();
      }
      worker.onchange=populate;task.onchange=update;populate();
      const review=button('Review model plan','st-button');review.type='submit';
      form.append(infoText,dependencies,grid,review);
      let revision=0;
      const clear=()=>{revision++;result.replaceChildren();review.disabled=false;};
      form.oninput=form.onchange=clear;
      form.onsubmit=async event=>{
        event.preventDefault();clear();const key=revision;
        const body={worker:worker.value,repository:info.id,revision:info.revision,file:primary.value,task:task.value,
          recipe:recipe.value,context_length:context.disabled?null:context.valueAsNumber,max_output:output.disabled?null:output.valueAsNumber,
          ...(!projector.disabled?{projector:projector.value}:{})};
        review.disabled=true;result.append(text('Rechecking the public revision and model card…'));
        try{
          const {digest,plan,previous,evidence}=await api('model_plan',body);
          if(key!==revision||!box.isConnected)return;
          result.replaceChildren(text(line('No provider charge',size(evidence.storage_bytes)+' total files',
            size(evidence.largest_bytes)+' largest download',evidence.memory_mb+' MiB memory',evidence.seconds+' s limit')),
            text(line(name(plan.task),plan.recipe,format(plan),plan.files[0].license)),text('Card SHA-256 '+plan.document_sha256));
          for(const f of plan.files)result.append(row(f.file,line(f.slot,size(f.size),'SHA-256 '+f.sha256)));
          if(evidence.existing&&evidence.existing!=='archived'){
            result.append(text('Already in the local model library. Open that version to continue.'));return;
          }
          const label=node('label','st-toggle-row'),check=node('input');check.type='checkbox';
          label.append(check,document.createTextNode(' I reviewed the pinned model card, files, license and local runtime test.'));
          const save=button('Save model plan','st-button',async()=>{
            if(key!==revision||!check.checked||save.disabled||!form.isConnected)return;
            save.disabled=check.disabled=true;
            try{
              await api('model_stage',{...body,digest,previous,confirm:true,license_reviewed:true});
              panel.parentElement.open=true;
              ctx.openLibrary=true;
              await load('Plan saved. Review the download in the local model library after worker sync. ');
            }catch(err){save.disabled=check.disabled=false;result.append(text(err.message));}
          });
          save.disabled=true;
          check.onchange=()=>{save.disabled=!check.checked;};
          result.append(text(plan.schema===2?'Saving allows an offline test render with synthetic input once the files are available. Downloads, activation and removal each need review.':
            'Saving lets the worker check any already installed version offline. Downloads, activation and removal each need review.'),label,save);
        }catch(err){if(key===revision)result.replaceChildren(text(err.message));}
        finally{if(key===revision)review.disabled=false;}
      };
      box.append(form,result);
    }
    return propose;
  };
})();
