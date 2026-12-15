(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const amount=n=>Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*1e6))&&Number(n.toFixed(6))===n;
  const usd=n=>'$'+n.toFixed(6).replace(/(\.\d{2}.*?)0+$/,'$1');
  const validLock=key=>typeof key==='string'&&/^[a-f0-9]{64}$/.test(key);
  const providerName=id=>id==='openai'?'OpenAI':'Venice';
  const validEstimate=q=>amount(q.estimate_usd)&&q.estimate_usd>0&&
    amount(q.context_usd)&&q.context_usd>=q.estimate_usd&&(q.remaining_usd===null||amount(q.remaining_usd));
  const validFixed=(q,request,provider)=>q.mode===request.mode&&q.model_id===request.model_id&&
    q.provider===provider&&validLock(q.price_lock)&&validEstimate(q)&&
    q.full_window===!!request.attachments.length&&Number.isSafeInteger(q.output_tokens)&&q.output_tokens>0&&q.output_tokens<=8192;
  // Request size and broad media types only. A price lookup must never sign
  // an attachment URL, select an account or transmit the draft for inference.
  modules.hostedReview=async ctx=>{
    const {api,mode,routing,files,message,model,approved,valid,signals,node,button}=ctx;
    const provider=routing.model_id.startsWith('openai/')?'openai':'venice';
    const name=providerName(provider);
    const attachments=files.map(f=>f.mime?.startsWith('image/')?'image':f.mime?.startsWith('audio/')?'audio':'document');
    const history=ctx.history.filter(row=>!row.model?.startsWith('studio-compute/')&&row.content&&
      ['user','assistant'].includes(row.role)).map(row=>({role:row.role,content:row.content}));
    const size=history.length?Math.min(2097152,new Blob([JSON.stringify(history)]).size):0;
    const request={mode,model_id:routing.model_id,draft_bytes:new Blob([JSON.stringify(message)]).size,
      attachments,...(size?{history_bytes:size}:{}),...(routing.reasoning_effort?{reasoning_effort:routing.reasoning_effort}:{})};
    const quote=await api('hosted_quote',request);
    if(!valid()||signals.some(signal=>signal.aborted))return null;
    const {price_lock,estimate_usd:estimate,context_usd:context,remaining_usd:left}=quote;
    if(!validFixed(quote,request,provider))
      throw Error('The model estimate could not be verified. Refresh the model list.');
    const prior=approved?.price_lock===price_lock?approved:null;
    const ceiling=Math.min(left??Infinity,routing.budget_usd??Infinity);
    if(prior&&amount(prior.budget_usd)&&prior.budget_usd>=estimate&&estimate<=ceiling)
      return {price_lock,budget_usd:Math.min(ceiling,prior.budget_usd),remember:true};
    // Keep the existing cap on a route explicitly selected in Compare routes.
    // A higher estimate needs a different review, never a silent increase.
    const content=ctx.open('Review '+name+' credits');
    const line=value=>node('p','st-dialog-description',value);
    const hint=value=>node('p','st-form-help',value);
    const stop=()=>ctx.close();
    content.append(node('strong','st-price-model',model),
      line('Estimated model call '+usd(context)+' · up to '+quote.output_tokens.toLocaleString()+' output tokens.'));
    if(approved&&!prior)content.append(line('The previous approval no longer matches the account, price or model settings.'));
    if(estimate>ceiling){
      content.append(line('The available limit is '+usd(ceiling)+'. Choose another model or review the spending limits. Your draft is still here.'),
        button('Back to draft','st-button',stop));
      return null;
    }
    content.append(hint((quote.full_window?'This estimate reserves the full input window for attachments. ':
      'Includes an allowance for history and instructions. Draft alone '+usd(estimate)+'. ')+(mode==='work'?
        'Tools and later calls can cost more. The limit covers the entire run.':'Studio rechecks the full request before sending.')));
    if(Number.isFinite(ceiling))content.append(hint('Available for this run under current limits · '+usd(ceiling)));
    const label=node('label','st-field','Run limit (USD)'),field=node('input');
    field.type='number';field.required=true;field.inputMode='decimal';field.step='0.000001';
    field.min=String(estimate);field.autocomplete='off';
    if(Number.isFinite(ceiling))field.max=String(ceiling);
    const suggested=Math.ceil(context*(mode==='work'?3:1)*100)/100;
    field.value=String(Math.min(ceiling,Math.max(estimate,prior?.budget_usd||suggested)));
    label.append(field);
    const reuse=node('label','st-toggle-row'),remember=node('input');
    remember.type='checkbox';
    reuse.append(remember,node('span',null,'Use this limit per message for this model while this conversation is open.'));
    if(ceiling<context)content.append(hint('This limit is below the context estimate. The run may stop before sending.'));
    const explanation=name+' receives '+(files.length?'the selected attachments, ':'')+
      'your message and relevant conversation context'+(mode==='work'?', including results from enabled tools.':'.');
    const actions=node('div','st-dialog-actions');
    const warning=hint(''); warning.setAttribute('role','status');
    content.append(label,warning,hint(explanation),reuse,actions);
    return new Promise(resolve=>{
      let closed=false;
      const finish=value=>{
        if(closed)return;
        closed=true;
        for(const signal of signals)signal.removeEventListener('abort',stop);
        resolve(value);
      };
      const chosen=()=>amount(field.valueAsNumber)&&field.valueAsNumber>=estimate&&field.valueAsNumber<=ceiling;
      const approve=button('Send','st-button st-primary',()=>{
        if(closed||!valid()||signals.some(signal=>signal.aborted)||!chosen())return;
        finish({price_lock,budget_usd:field.valueAsNumber,remember:remember.checked});
        stop();
      });
      const update=()=>{
        const ok=chosen();
        approve.disabled=!ok;
        approve.textContent=ok?'Send up to '+usd(field.valueAsNumber):'Send';
        warning.hidden=ok;
        warning.textContent=ok?'':'Enter at least '+usd(estimate)+(Number.isFinite(ceiling)?' and at most '+usd(ceiling):'')+' with up to six decimal places.';
      };
      field.oninput=update;update();
      actions.append(button('Cancel','st-button',stop),approve);
      ctx.cleanup(()=>finish(null));
      for(const signal of signals)signal.addEventListener('abort',stop,{once:true});
    });
  };

  // A repeating grant is separate from the ephemeral conversation choice.
  // Changes to the task or the ceiling always require a fresh owner decision.
  function validScope(q,scope){
    const wanted=scope==='both'?['openai','venice']:[scope];
    return q.mode==='work'&&q.provider_scope===scope&&validLock(q.scope_lock)&&validEstimate(q)&&
      Array.isArray(q.groups)&&q.groups.length===wanted.length&&wanted.every(id=>q.groups.some(g=>
        g?.provider===id&&Number.isSafeInteger(g.count)&&g.count>0&&amount(g.min_usd)&&amount(g.max_usd)&&
        amount(g.draft)&&g.draft>0&&g.min_usd>=g.draft&&g.max_usd>=g.min_usd))&&
      q.estimate_usd===Math.min(...q.groups.map(g=>g.draft))&&q.context_usd===Math.min(...q.groups.map(g=>g.min_usd));
  }
  modules.schedulePrice=({form,prompt,enabled,route,request,node,button,field,toggle})=>{
    const box=node('fieldset','st-task-connections st-schedule-review');
    form.append(box);
    const note=text=>node('p','st-form-help',text);
    const fingerprint=()=>JSON.stringify([...form.elements].filter(el=>!box.contains(el)&&
      el.matches('textarea,select,input')).map(el=>[el.name,el.value,el.checked,el.disabled]));
    let revision=0,grant=null,loading=false;
    const paid=()=>enabled.checked&&['fixed_paid','auto_paid'].includes(route()?.mode);
    function reset(){
      revision++;grant=null;loading=false;
      box.replaceChildren();
      box.hidden=!paid();
      if(box.hidden)return;
      const check=button('Check per-run price','st-button',price);
      const info=note('Review the estimate and approve a USD limit for each occurrence before saving.');
      info.setAttribute('role','status');
      box.append(node('legend',null,'Provider credits'),info,check);
      async function price(){
        if(loading||!paid())return;
        if(!prompt.value.trim()){info.textContent='Enter task instructions first.';prompt.focus();return;}
        const selected=route(),automatic=selected.mode==='auto_paid';
        const provider=selected.model_id?.startsWith('openai/')?'openai':'venice';
        const provider_scope=selected.provider_scope||'venice';
        const binding=automatic?{provider_scope}:{model_id:selected.model_id,
          ...(selected.reasoning_effort?{reasoning_effort:selected.reasoning_effort}:{})};
        const query={mode:'work',draft_bytes:new Blob([JSON.stringify(prompt.value.trim())]).size,attachments:[],...binding};
        const version=++revision,key=fingerprint();
        loading=true;check.disabled=true;grant=null;
        while(check.nextSibling)check.nextSibling.remove();
        info.textContent='Checking access, prices and available limits…';
        try{
          const q=await request('hosted_quote',query);
          if(!form.isConnected||version!==revision)return;
          if(!paid()||route()!==selected||key!==fingerprint()){reset();return;}
          if(!q||!(automatic?validScope(q,provider_scope):validFixed(q,query,provider)))
            throw Error('The estimate could not be verified. Check the current model selection.');
          const {remaining_usd:left,estimate_usd:min,context_usd:context}=q;
          const account=automatic?q.groups.map(g=>providerName(g.provider)).join(' or '):providerName(provider);
          info.textContent=automatic?'Estimated cost per model call, including a context allowance. Models and rates can vary on each run.':
            'Estimated model call on '+account+' '+usd(context)+' including a context allowance. Account or price changes stop the run.';
          check.textContent='Refresh estimate';
          if(automatic)for(const group of q.groups){
            const {provider,count,min_usd:lo,max_usd:hi}=group;
            box.append(note(providerName(provider)+' · '+count+(count===1?' model':' models')+' · '+usd(lo)+(hi>lo?' to '+usd(hi):'')));
          }
          if(left!==null)box.append(note('Available under current limits · '+usd(left)));
          if(left!==null&&left<min){
            box.append(note('The available limit is too low. Choose another route or pause this task.'));
            return;
          }
          const initial=Math.min(left??Infinity,selected.budget_usd??Math.ceil(context*300)/100);
          const cap=field(box,'Limit per run (USD)','budget_usd',String(initial));
          cap.type='number';cap.step='0.000001';cap.min=String(min);cap.required=true;cap.inputMode='decimal';
          if(left!==null)cap.max=String(left);
          const hint=note('');
          hint.setAttribute('role','status');box.append(hint);
          const agree=toggle(box,'Allow '+account+' to receive task context and use credits up to this limit each time the task runs.',false);
          agree.required=true;
          cap.oninput=()=>{
            agree.checked=false;
            hint.textContent=cap.valueAsNumber<context?
              'This is below the context estimate. The task may stop before the first call.':
              'The limit covers all calls in one run. History and tool results can increase the cost.';
          };
          cap.oninput();
          grant=()=>{
            const budget_usd=cap.valueAsNumber;
            if(!agree.checked||!amount(budget_usd)||budget_usd<min||budget_usd>(left??Infinity)||
               route()!==selected||key!==fingerprint()||version!==revision)return null;
            return {mode:selected.mode,...binding,allow_paid:true,budget_usd,
              ...(automatic?{scope_lock:q.scope_lock}:{price_lock:q.price_lock})};
          };
        }catch(error){
          if(form.isConnected&&version===revision)info.textContent=error.message;
        }finally{
          if(version===revision){loading=false;check.disabled=false;}
        }
      }
    }
    const changed=event=>{
      if(!box.contains(event.target)&&(loading||grant||event.target===enabled))reset();
    };
    form.addEventListener('input',changed);
    form.addEventListener('change',changed);
    reset();
    return {reset,reviewed:()=>paid()?grant?.()||null:route()};
  };
})();
