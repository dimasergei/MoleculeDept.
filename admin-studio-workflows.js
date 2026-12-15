(()=>{
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
  modules.workflowJob=step=>{
    if(step?.status!=='completed'||step.error||step.truncated||typeof step.content!=='string'||step.content.length>32000)return;
    try{
      const value=JSON.parse(step.content);
      if(value.state!=='completed')return;
      if(['compute_run','compute_run_paid'].includes(step.name)&&value.reusable===true&&uuid(value.job_id))return value.job_id;
      if(step.name==='delegate_work'&&value.tasks?.length>=2&&value.tasks.length<=6&&
        value.tasks.every(t=>t.state==='completed'&&uuid(t.job_id)))return value.tasks[0].job_id;
    }catch{ /* Ignore old and malformed activity. */ }
  };
  modules.workflowLibrary=(ctx,panel,{text,line,row,usd,clean,when})=>{
    const {api,button,node}=ctx;
    const area=node('div','st-compute-panel st-workflow-library');
    const status=text('');status.setAttribute('role','status');
    const output=node('div');
    const option=(select,key,title)=>{
      const value=node('option',null,title);value.value=key;select.append(value);
    };
    const field=(form,title,tag='input',value='',required=true)=>{
      const box=node('label','st-field',title),input=node(tag);
      box.append(input);form.append(box);
      input.setAttribute('aria-label',title);input.required=required;
      if(tag!=='select')input.value=value;
      if(tag==='textarea')input.rows=3;
      return input;
    };
    const focus=()=>{
      if(!area.isConnected)return;
      panel.parentElement.open=true;
      area.scrollIntoView?.({block:'start'});
    };
    let ticket=0;
    function announce(message){status.textContent=message;focus();}
    async function show(progress,handler){
      const key=++ticket;
      output.replaceChildren();announce(progress);
      try{
        const paint=await handler();
        if(key!==ticket||!area.isConnected)return;
        status.textContent='';paint();focus();
      }catch(err){if(ticket===key)announce(err.message||'This workflow is unavailable. Check its source.');}
    }
    const group=versions=>{
      const map=new Map();
      for(const v of versions){
        if(!map.has(v.id))map.set(v.id,[]);
        map.get(v.id).push(v);
      }
      return [...map.values()].map(rows=>rows.sort((a,b)=>b.version-a.version));
    };
    function describe(r,i){
      const {step:s,binding:b}=r;
      const title=line((i+1)+'. '+clean(s.task),s.role,b.workflow);
      const description=line(b.model,b.worker,b.version,b.account,b.max_usd?'Up to '+usd(b.max_usd):'No provider charge');
      const item=row(title,description);
      if(s.after?.length)item.append(text('After '+s.after.join(', ')));
      if(s.read?.length)item.append(text('Read results from '+s.read.join(', ')));
      if(s.attachment||s.file_from)item.append(text(s.attachment?'Attach one new '+r.input+' input.':'File from '+s.file_from));
      if(r.checked)item.append(text('An output check is required.'));
      if(s.seed!=null)item.append(text('Seed '+s.seed));
      return item;
    }
    const prior=()=>api('workflow_catalog');
    function save(job_id){
      return show('Checking the completed job…',async()=>{
        const [{versions},snapshot]=await Promise.all([prior(),api('workflow_preview',{job_id,keep_instructions:false})]);
        return ()=>{
          const form=node('form'),groups=group(versions);
          output.append(form);
          const key=ticket;
          form.append(node('strong',null,'Save a workflow'),text('Use the same profiles, versions and steps with new inputs. Deleting the source conversation will make this version unavailable.'));
          const parent=field(form,'Save as','select');
          option(parent,'new','New workflow');
          for(const [head] of groups)option(parent,head.id,line(head.title,'Version '+head.version));
          const title=field(form,'Workflow name');
          title.maxLength=80;
          const toggle=node('label','st-toggle-row'),keep=node('input');keep.type='checkbox';
          toggle.append(keep,document.createTextNode(' Use the original instructions and expected results as editable defaults.'));
          if(snapshot.can_keep)form.append(toggle);
          const details=node('div');
          const submit=button('Save workflow','st-button');submit.type='submit';
          const back=button('Cancel','st-text-button',()=>list());
          const notice=text('');
          notice.setAttribute('role','status');
          form.append(details,text('No prior result, file access, account authorization or spending approval carries over.'),notice,submit,back);
          let value=snapshot,recheck=0,request=crypto.randomUUID();
          const paint=()=>{
            details.replaceChildren();
            if(value.recipe.context)details.append(text(value.recipe.context));
            for(const [i,entry] of value.recipe.steps.entries()){
              const item=describe(entry,i);
              if(entry.fields.text)item.append(node('pre','st-setup-code',entry.fields.text));
              if(entry.fields.expect)item.append(text('Check for '+entry.fields.expect));
              details.append(item);
            }
          };
          const previous=()=>groups.find(rows=>rows[0].id===parent.value)?.[0];
          form.oninput=()=>{request=crypto.randomUUID();};
          parent.onchange=()=>{
            const v=previous();
            title.value=v?.title||'';
            submit.textContent=v?'Save version '+(v.version+1):'Save workflow';
          };
          keep.onchange=async()=>{
            const seq=++recheck;
            submit.disabled=true;details.replaceChildren();value=null;
            notice.textContent='Checking saved instructions…';
            try{
              const review=keep.checked?await api('workflow_preview',{job_id,keep_instructions:true}):snapshot;
              if(seq!==recheck||ticket!==key)return;
              value=review;paint();notice.textContent='';submit.disabled=false;
            }catch(err){if(seq===recheck)notice.textContent=err.message;}
          };
          form.onsubmit=async e=>{
            e.preventDefault();
            if(ticket!==key||!value||submit.disabled||!title.value.trim())return;
            const head=previous();
            submit.disabled=parent.disabled=keep.disabled=title.disabled=true;
            try{
              await api('workflow_save',{job_id,id:head?.id||request,previous:head?.version||0,title:title.value.trim(),
                request_id:request,digest:value.digest,keep_instructions:keep.checked,confirm:true});
              if(ticket===key)list('Workflow saved.');
            }catch(err){notice.textContent=err.message;submit.disabled=parent.disabled=keep.disabled=title.disabled=false;}
          };
          paint();
        };
      });
    }
    function use({id,version}){
      return show('Verifying current profiles…',async()=>{
        const {saved,recipe,checks,ready}=await api('workflow_open',{id,version});
        return ()=>{
          const form=node('form'),key=ticket;
          output.append(form);
          form.append(node('strong',null,line(saved.title,'Version '+version)),text('Review every input before sharing it with a worker. Each run uses current limits and a new approval.'));
          let context;
          if(recipe.team){
            context=field(form,'Shared brief','textarea',recipe.context,false);
            context.maxLength=1800;
          }
          const values=recipe.steps.map((entry,i)=>{
            const info=checks[i],card=describe(entry,i);
            form.append(card);
            card.append(text(line(clean(info.state),info.seconds?info.seconds+' s limit':null,
              entry.binding.max_usd&&Number.isFinite(info.estimate_usd)?'Estimate '+usd(info.estimate_usd):null)));
            if(info.guide)card.append(text(info.guide));
            const assignment=field(card,'Task '+(i+1),'textarea',entry.fields.text,entry.required);
            assignment.maxLength=recipe.team?8000:16000;
            const expected=entry.checked?field(card,'Expected result '+(i+1),'input',entry.fields.expect||''):null;
            if(expected)expected.maxLength=512;
            return ()=>({...entry.step,text:assignment.value,...(expected?{expect:expected.value}:{})});
          });
          const cost=recipe.steps[0].binding.max_usd;
          const disabled=!ready?'The original workers must be ready with matching profiles.':
            !ctx.canRun()?'Open an idle Work conversation to continue.':
            ctx.files.length!==(recipe.attachment?1:0)?(recipe.attachment?'Select one new input file in the composer, then reopen this workflow.':'Remove attachments to run this workflow.'):'';
          const note=text(disabled||line(ctx.files[0]?.name,cost?'Review a new quote before any charge.':'No provider charge.'));
          note.setAttribute('role','status');
          const submit=button('Review new run in Work','st-button');submit.type='submit';submit.disabled=!!disabled;
          form.append(note,submit,button('Back to workflows','st-text-button',()=>list()));
          form.onsubmit=async e=>{
            e.preventDefault();
            if(key!==ticket||submit.disabled||!ctx.canRun())return;
            const steps=values.map(fn=>fn());
            const message=recipe.team?JSON.stringify({steps,...(context.value.trim()?{context:context.value}:{})}):steps[0].text.trim();
            if(!message||message.length>16000||new TextEncoder().encode(message).length>22000){
              note.textContent='Use a nonempty task that fits within the Work message limit.';return;
            }
            submit.disabled=true;
            await ctx.run(message,{mode:cost?'fixed_paid':'fixed_free',allow_paid:!!cost,budget_usd:cost,
              model_id:'studio-compute/workflow/'+id+'/'+version+(recipe.team?'/team':'')});
            if(submit.isConnected)submit.disabled=false;
          };
        };
      });
    }
    function list(message=''){
      return show('Reading saved workflows…',async()=>{
        const {versions}=await prior();
        return ()=>{
          status.textContent=message;
          if(!versions.length)output.append(text('Save a completed task from Jobs or its Work activity to reuse the steps.'));
          for(const rows of group(versions)){
            const head=rows[0];
            const card=node('details','st-package');
            card.append(node('summary',null,line(head.title,'Version '+head.version)));
            for(const v of rows){
              const item=row(line('Version '+v.version,v.title),line(when(v.created_at),v.available?
                v.keep_instructions?'Includes original instructions':'New inputs only':'Source no longer available'));
              if(v.available)item.append(button('Open version '+v.version,'st-button',()=>use(v)));
              card.append(item);
            }
            const remove=button('Delete workflow','st-text-button',()=>{
              remove.hidden=true;
              const review=node('div');
              const cancel=button('Cancel','st-text-button',()=>{review.remove();remove.hidden=false;});
              const confirm=button('Delete all versions','st-button',async()=>{
                const key=ticket;
                confirm.disabled=cancel.disabled=true;
                try{
                  await api('workflow_delete',{id:head.id,version:head.version,confirm:true});
                  if(key===ticket)list('Workflow deleted.');
                }catch(err){confirm.disabled=cancel.disabled=false;review.append(text(err.message));}
              });
              review.append(text('Delete all saved versions of '+head.title+'? The original job history and pending Work reviews will remain.'),confirm,cancel);
              card.append(review);cancel.focus();
            });
            card.append(remove);
            output.append(card);
          }
        };
      });
    }
    area.append(button('Open saved workflows','st-button',()=>list()),status,output);
    panel.prepend(area);
    if(ctx.workflowJob){const job=ctx.workflowJob;ctx.workflowJob=null;void save(job);}
    return save;
  };
})();
