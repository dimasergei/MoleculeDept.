(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const amount=n=>Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*1e6))&&Number(n.toFixed(6))===n;
  const usd=n=>'$'+n.toFixed(6).replace(/(\.\d{2}.*?)0+$/,'$1');
  // Request size and broad media types only. A price lookup must never sign
  // an attachment URL, select an account or transmit the draft for inference.
  modules.hostedReview=async ctx=>{
    const {api,mode,routing,files,message,model,approved,valid,signals,node,button}=ctx;
    const provider=routing.model_id.startsWith('openai/')?'openai':'venice';
    const name=provider==='openai'?'OpenAI':'Venice';
    const attachments=files.map(f=>f.mime?.startsWith('image/')?'image':f.mime?.startsWith('audio/')?'audio':'document');
    const history=ctx.history.filter(row=>!row.model?.startsWith('studio-compute/')&&row.content&&
      ['user','assistant'].includes(row.role)).map(row=>({role:row.role,content:row.content}));
    const size=history.length?Math.min(2097152,new Blob([JSON.stringify(history)]).size):0;
    const request={mode,model_id:routing.model_id,draft_bytes:new Blob([JSON.stringify(message)]).size,
      attachments,...(size?{history_bytes:size}:{}),...(routing.reasoning_effort?{reasoning_effort:routing.reasoning_effort}:{})};
    const quote=await api('hosted_quote',request);
    if(!valid()||signals.some(signal=>signal.aborted))return null;
    const {price_lock,estimate_usd:estimate,context_usd:context,remaining_usd:left}=quote;
    if(quote.mode!==mode||quote.model_id!==routing.model_id||quote.provider!==provider||
      typeof price_lock!=='string'||!/^[a-f0-9]{64}$/.test(price_lock)||
      !amount(estimate)||!estimate||!amount(context)||context<estimate||left!==null&&!amount(left)||
      typeof quote.full_window!=='boolean'||quote.full_window!==!!files.length||
      !Number.isSafeInteger(quote.output_tokens)||quote.output_tokens<=0||quote.output_tokens>8192)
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
})();
