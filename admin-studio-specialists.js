(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const roles={research:'Research',coding:'Coding',testing:'Software testing',design:'Design',image:'Image generation',
    video:'Video generation',audio:'Audio',data:'Data analysis',seo:'SEO analysis',browser:'Browser analysis',
    automation:'Automation',infrastructure:'Infrastructure'};
  const output=p=>p.model.outputs?.[0],input=p=>p.model.inputs?.[0];
  const language=p=>['text-generation','coding','reasoning'].includes(p.task);
  const needsFile=p=>['image','video','audio','file'].includes(input(p));
  function handoff(previous,next){
    if(input(next)!=='file')return output(previous)===input(next)?'File':null;
    if(previous.task==='training'&&previous.model.id==='studio-tabular'&&next.workflow==='predict-v1')
      return 'Fitted model';
    if(previous.workflow==='saved-html-v1'&&next.workflow==='rows-v1')return 'Extracted table';
    if(previous.workflow==='rows-v1'){
      if(next.workflow==='rows-v1')return 'Table';
      if(next.model.id==='studio-tabular'&&next.task!=='batch-inference')return 'CSV table';
    }
    return null;
  }
  const labelFor=p=>[p.task,p.model.name,p.id].join(' · ');
  modules.creativeBatch=(ctx,profiles,root,update)=>{
    const {node}=ctx;
    const details=node('details','st-package st-variations'),title=node('summary',null,'Variations');
    const field=(label,element)=>{
      element.setAttribute('aria-label',label);
      const line=node('label','st-field',label);line.append(element);details.append(line);return line;
    };
    const option=(select,value,label)=>{
      const item=node('option',null,label);item.value=String(value);select.append(item);
    };
    details.append(title);
    const count=node('select'),seed=node('input'),motion=node('select'),notice=node('p','st-muted');
    const local=profiles.filter(p=>p.location==='local'&&p.engine==='comfy'&&p.max_usd===0&&p.state==='ready');
    const animators=local.filter(p=>p.task==='image-to-video'&&p.specialists?.includes('video'));
    for(let i=1;i<=6;i++)option(count,i,String(i));
    option(motion,'','Save images only');
    for(const p of animators)option(motion,p.id,'Animate each using '+labelFor(p));
    Object.assign(seed,{type:'number',min:'0',max:'2147483642',step:'1',inputMode:'numeric'});
    field('Number of variations',count);
    const animate=field('Follow-up videos',motion);
    const seedField=field('First seed',seed);
    details.append(notice);
    root.append(details);
    let active=null;
    const eligible=p=>local.includes(p)&&['text-to-image','image-to-image','text-to-video','image-to-video'].includes(p.task)&&
      ['sd-v1','sdxl-v1','flux-v1','character-v1','product-v1','inpaint-v1','wan-v1'].includes(p.workflow)&&
      p.specialists?.includes(output(p));
    function select(p){
      if(active===p)return;
      active=p;details.open=false;
      details.hidden=!eligible(p);
      count.value='1';motion.value='';
      animate.hidden=details.hidden||!animators.length||output(p)!=='image';
      seed.value=String(crypto.getRandomValues(new Uint32Array(1))[0]%2147483643);
    }
    function build(p,task){
      select(p);
      if(details.hidden)return null;
      const n=Number(count.value),follow=animators.find(row=>row.id===motion.value);
      const total=n*(follow?2:1);
      title.textContent=total===1?'Variations':'Variations · '+total+' tasks';
      seedField.hidden=total===1;seed.disabled=total===1;
      const error=message=>{notice.textContent=message;return {error:message};};
      if(total===1){notice.textContent='Choose two to six outputs to vary the seed.';return null;}
      if(total>6)return error('Choose up to three images when adding videos.');
      if(!seed.value||!seed.checkValidity())return error('Choose a whole seed between 0 and 2147483642.');
      if(ctx.files.length!==(needsFile(p)?1:0))return error(needsFile(p)?'Attach one reference image.':'Remove the attachment for this text prompt.');
      const steps=Array.from({length:n},(_,i)=>({id:output(p)+(i+1),role:output(p),profile:p.id,
        task:p.task,text:task,seed:Number(seed.value)+i,...(needsFile(p)?{attachment:true}:{})}));
      if(follow)steps.push(...steps.map((s,i)=>({id:'video'+(i+1),role:'video',profile:follow.id,task:follow.task,
        file_from:s.id,text:task,...(follow.workflow==='wan-v1'?{seed:s.seed}:{})})));
      const graph=JSON.stringify({steps});
      if(task.length>8000||graph.length>16000||new TextEncoder().encode(graph).length>22000)
        return error('Shorten the prompt or choose fewer variations.');
      notice.textContent=total+' local tasks · up to '+(n*(p.seconds+(follow?.seconds||0)))+' seconds of work. Review each seed and handoff before starting.';
      return {graph};
    }
    count.onchange=motion.onchange=seed.oninput=update;
    return build;
  };

  modules.specialists=(ctx,panel,candidates,{text,line})=>{
    const {button,node,files}=ctx;
    const profiles=candidates.filter(p=>p.specialists?.length);
    if(!profiles.length) {
      panel.append(text('A verified local execution profile is required for a specialist workflow.'));
      return;
    }
    const note=text('Combine two to six local tasks. Independent tasks can run together. Work checks each result before sharing it with a later task.');
    const editor=node('div','st-specialists');
    const select=(choices,initial)=>{
      const field=node('select');
      for(const [value,label] of choices){
        const item=node('option',null,label);item.value=value;field.append(item);
      }
      if(choices.some(([key])=>key===initial))field.value=initial;
      return field;
    };
    const control=(parent,label,field)=>{
      const wrapper=node('label','st-field',label);wrapper.append(field);parent.append(wrapper);
      field.setAttribute('aria-label',label);return field;
    };
    const task=p=>({profile:p,role:p.specialists[0],text:'',expect:'',after:[],read:[],file:'',seed:''});
    function compose() {
      const steps=[task(profiles[0]),task(profiles[1]||profiles[0])];
      const form=node('form'),brief=node('textarea'),list=node('div'),notice=text('');
      Object.assign(brief,{rows:2,maxLength:1800,placeholder:'Optional context for the language models in this workflow'});
      const tools=node('div','st-compute-actions');
      const add=button('Add task','st-text-button',()=>{
        if(steps.length===6)return;
        const last=steps.at(-1);
        steps.push(task(last.profile));draw(steps.length-1);
      });
      const duplicate=button('Duplicate last','st-text-button',()=>{
        if(steps.length===6)return;
        const prev=steps.at(-1);
        const seed=prev.seed!==''?String((Number(prev.seed)+1)%2147483648):'';
        steps.push({...prev,after:[...prev.after],read:[...prev.read],seed});
        draw(steps.length-1);
      });
      const remove=button('Remove last','st-text-button',()=>{
        if(steps.length<=2)return;
        steps.pop();draw(steps.length-1);
      });
      tools.append(add,duplicate,remove);
      const review=button('Review workflow');review.type='submit';
      form.append(list,tools);
      const shared=node('div');control(shared,'Shared project brief',brief);
      const summary=text('Only selected files, assignments and handoffs go to these workers. No hosted model calls or account connections. Work will request confirmation.');
      notice.setAttribute('role','status');
      form.append(shared,summary,notice,review);
      function draw(focus) {
        list.replaceChildren();
        steps.forEach((step,index)=>{
          const p=step.profile,n=index+1;
          const item=node('fieldset','st-specialist'),legend=node('legend',null,'Task '+n);
          item.append(legend);
          const worker=control(item,'Task '+n+' worker',select(profiles.map(p=>[p.id,labelFor(p)]),p.id));
          worker.onchange=()=>{
            const next=profiles.find(p=>p.id===worker.value);
            if(!next)return;
            Object.assign(step,task(next),{text:input(p)===input(next)?step.text:''});
            for(const child of steps.slice(n)) {
              if(child.file==='step'+n)child.file='';
              child.read=child.read.filter(id=>id!=='step'+n);
            }
            draw(index);
          };
          if(index===focus)queueMicrotask(()=>worker.focus());
          const role=control(item,'Task '+n+' role',select(p.specialists.map(k=>[k,roles[k]]),step.role));
          role.onchange=()=>{step.role=role.value;};
          if(needsFile(p)) {
            const choices=[['','Select '+input(p)+' input']];
            if(files.length===1&&(input(p)==='file'||files[0].mime?.startsWith(input(p)+'/')))choices.push(['attachment',files[0].name]);
            for(let i=0;i<index;i++){
              const label=handoff(steps[i].profile,p);
              if(label)choices.push(['step'+(i+1),label+' from task '+(i+1)]);
            }
            const file=control(item,'Task '+n+' input',select(choices,step.file));
            file.required=true;file.onchange=()=>{step.file=file.value;};
            if(choices.length===1)item.append(text('Attach a compatible file in the conversation or select a compatible earlier task.'));
            if(choices.some(([,label])=>label.startsWith('CSV table from')))
              item.append(text('For a table handoff, end the earlier request with “as CSV”. Use numeric columns and put the target last for training.'));
            if(choices.some(([,label])=>label.startsWith('Extracted table from')))
              item.append(text('Extract a single table with a header in the earlier saved page task.'));
            if(p.input_guide)item.append(text(p.input_guide));
          }
          const content=node('textarea');
          Object.assign(content,{required:!needsFile(p),maxLength:8000,rows:3,value:step.text,
            placeholder:input(p)==='code'?'Enter the exact source to run in isolation.':'Describe this task.'});
          control(item,'Task '+n+(input(p)==='code'?' source':' instructions'),content);
          content.oninput=()=>{step.text=content.value;};
          if(index) {
            const box=node('details');box.append(node('summary',null,'Dependencies and handoffs'));
            for(let i=0;i<index;i++) {
              const id='step'+(i+1);
              const choices=[['parallel','Independent'],['after','Wait for success']];
              if(language(p)&&output(steps[i].profile)==='text')choices.push(['read','Read text result']);
              const edge=control(box,'Task '+n+' uses task '+(i+1),select(choices,step.read.includes(id)?'read':step.after.includes(id)?'after':'parallel'));
              edge.onchange=()=>{
                for(const key of ['after','read'])step[key]=step[key].filter(name=>name!==id);
                if(edge.value!=='parallel')step[edge.value].push(id);
              };
            }
            if(language(p))box.append(text('Text handoffs are limited to 512 bytes in total. Larger results block this task.'));
            item.append(box);
          }
          if(output(p)==='text'||p.engine==='comfy') {
            const field=node('input'),seed=p.engine==='comfy';
            if(seed)Object.assign(field,{type:'number',min:0,max:2147483647,step:1,value:step.seed});
            else Object.assign(field,{type:'text',maxLength:512,value:step.expect});
            field.oninput=()=>{step[seed?'seed':'expect']=field.value;};
            control(item,'Task '+n+(seed?' seed (optional)':' expected text (optional)'),field);
          }
          item.append(text(line(p.version,p.seconds+' s limit',p.task==='training'?'Training rights required':p.requires_voice_consent?'Voice consent required':null)));
          list.append(item);
        });
        remove.disabled=steps.length<=2;add.disabled=duplicate.disabled=steps.length>=6;
        shared.hidden=!steps.some(x=>language(x.profile));
        review.disabled=!ctx.canRun()||files.length>1;
        notice.textContent=files.length>1?'Choose at most one attachment.':!ctx.canRun()?'Open an idle conversation first.':'';
      }
      form.onsubmit=async e=>{
        e.preventDefault();
        if(review.disabled||!form.reportValidity()||!ctx.canRun())return;
        const value={...(!shared.hidden&&brief.value.trim()?{context:brief.value.trim()}:{}),steps:steps.map((s,i)=>({
          id:'step'+(i+1),profile:s.profile.id,task:s.profile.task,role:s.role,...(s.text?{text:s.text}:{}),
          ...(s.expect.trim()?{expect:s.expect.trim()}:{}),...(s.seed!==''?{seed:Number(s.seed)}:{}),
          ...(s.read.length?{read:s.read}:{}),...(s.after.length?{after:s.after}:{}),
          ...(s.file==='attachment'?{attachment:true}:s.file?{file_from:s.file}:{})
        }))};
        const spec=JSON.stringify(value);
        if([...spec].length>16000||new TextEncoder().encode(spec).length>22000) {
          notice.textContent='Shorten the assignments to fit in one Work request.';return;
        }
        if(files.length&&!value.steps.some(s=>s.attachment)) {
          notice.textContent='Choose the attached file in a task or remove it from the conversation.';return;
        }
        review.disabled=true;
        await ctx.run(spec,{mode:'fixed_free',model_id:'studio-compute/team',allow_paid:false,budget_usd:0});
      };
      editor.replaceChildren(form);draw(0);
    }
    editor.append(button('Build a workflow','st-button',compose));
    panel.append(note,editor);
  };

  modules.specialistPrompt=(node,parent,value)=>{
    let graph;
    try {graph=JSON.parse(value);} catch {return false;}
    if(!Array.isArray(graph?.steps)||graph.steps.length<2||graph.steps.length>6||
      graph.steps.some(s=>!s||!Object.hasOwn(roles,s.role)||typeof s.task!=='string'))return false;
    const card=node('details','st-specialist-prompt');
    card.append(node('summary',null,'Specialist workflow · '+graph.steps.length+' tasks'));
    if(graph.context)card.append(node('p',null,graph.context));
    for(const step of graph.steps) {
      card.append(node('strong',null,[step.id,roles[step.role],step.task].join(' · ')));
      if(step.text)card.append(node('pre',null,step.text));
      if(step.attachment||step.file_from)card.append(node('p',null,step.file_from?'File from '+step.file_from:'Attached file'));
      if(step.read?.length||step.after?.length)card.append(node('p',null,'After '+[step.read,step.after].flat().filter(Boolean).join(', ')));
      if(step.expect)card.append(node('p',null,'Expected '+step.expect));
      if(Number.isInteger(step.seed))card.append(node('p',null,'Seed '+step.seed));
    }
    parent.append(card);return true;
  };

  modules.reviewSpecialists=(node,review,route)=>{
    review.append(node('p',null,route.reason));
    const numbered=route.nodes.every((entry,i)=>entry.id==='step'+(i+1));
    const name=id=>numbered?'step '+id.slice(4):id;
    for(const entry of route.nodes) {
      const {id,role,after,read,file_from,expect,args,route:p}=entry;
      const card=node('details','st-specialist-review');
      const title=p.workflow==='predict-v1'?'Prediction':p.workflow==='rows-v1'?'Table processing':
        p.workflow==='saved-html-v1'?'Saved page':p.workflow==='sound-events-v1'?'Sound recognition':p.model==='signal-analysis'?'Signal analysis':
        p.operation.charAt(0).toUpperCase()+p.operation.slice(1).replaceAll('-',' ');
      card.append(node('summary',null,[numbered?'Step '+id.slice(4):id,title].join(' · ')),
        node('p',null,[roles[role],p.worker,p.profile,p.model,p.workflow,p.version,p.seconds+' s'].filter(Boolean).join(' · ')));
      if(p.reason)card.append(node('p',null,p.reason));
      if(p.input)card.append(node('p',null,'Uses '+p.input.name+' ('+p.input.bytes+' bytes).'));
      const wait=after.filter(key=>key!==file_from&&!read.includes(key));
      if(wait.length)card.append(node('p',null,'Wait for '+wait.map(name).join(', ')+'.'));
      if(read.length)card.append(node('p',null,'Read text from '+read.map(name).join(', ')+' up to '+entry.max_bytes+' bytes.'));
      if(file_from){
        const file=entry.input_type==='fitted'?'fitted model':entry.input_type==='table'?
          (entry.input_mime==='text/csv'?'CSV':'JSON')+' table':entry.input_type+' file';
        card.append(node('p',null,'Read the verified '+file+' from '+name(file_from)+'.'));
      }
      if(expect)card.append(node('p',null,'Required result '+JSON.stringify(expect)));
      if(args.seed!=null)card.append(node('p',null,'Seed '+args.seed));
      if(args.text)card.append(node('pre','st-setup-code',args.text));
      if(p.sha256)card.append(node('pre','st-setup-code','SHA-256 '+p.sha256));
      review.append(card);
    }
  };
})();
