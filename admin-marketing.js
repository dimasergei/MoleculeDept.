// The Marketing page: signing in, the saved list of people, and the mailbox.
// Each section is its own file, loaded before this one, and works on the list kept here.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const key = 'altapure_marketing_workspace_v1', unsaved = key+'_unsaved';
  const stages = ['New','Qualified','Drafted','Contacted','Replied','Negotiating','Partner','Dormant'];
  const fields = ['name','handle','platform','followers','views','stage','email','followup','url','niche','notes'];
  const clean = (value,max=1000) => String(value ?? '').trim().slice(0,max);
  const today = () => new Date().toLocaleDateString('en-CA');
  const fmt = n => Number(n || 0).toLocaleString();
  const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'm-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  const safeURL = value => { try {const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:'';}catch{return '';} };
  const original = {leads:[],messages:[],style:'Direct and professional. Ask whether the creator is open to a long-term collaboration; do not imply we reviewed content we have not seen. No unverified claims.'};
  let data = read(), loggedIn=false;
  let revision=0,remoteReady=false,syncTimer=null,syncRunning=false,syncQueued=false,synced=false;
  let workspaceOpening=null,workspaceEpoch=0;
  let instagram={connected:false},engine={available:false,search_available:false},mailbox={connected:false,sending_enabled:false};
  let pendingMailConfirmation=null;

  function read(){
    try{
      const raw=JSON.parse(localStorage.getItem(key)||'null');
      if(!raw || typeof raw !== 'object')return structuredClone(original);
      return {
        leads:Array.isArray(raw.leads)?raw.leads.slice(0,5000).map(normalize):[],
        messages:Array.isArray(raw.messages)?raw.messages.slice(-10000).filter(m=>m && typeof m==='object'):[],
        style:clean(raw.style,2000)||original.style,
        ...(raw.outreach&&typeof raw.outreach==='object'?{outreach:raw.outreach}:{})
      };
    }catch{return {leads:[],messages:[],style:original.style};}
  }
  function normalize(input){
    const v={id:clean(input.id||uid(),100),updated:clean(input.updated||new Date().toISOString(),40),created:clean(input.created||new Date().toISOString(),40)};
    for(const f of fields)v[f]=clean(input[f],f==='notes'?3000:f==='url'?1000:254);
    v.followers=Math.max(0,Math.min(1000000000,Number(v.followers)||0));
    v.views=Math.max(0,Math.min(1000000000,Number(v.views)||0));
    v.stage=stages.includes(v.stage)?v.stage:'New';
    v.platform=['Instagram','TikTok','YouTube','Other'].includes(v.platform)?v.platform:'Other';
    v.url=safeURL(v.url);
    v.draft=clean(input.draft,6000);
    v.draft_subject=clean(input.draft_subject,200);
    v.source_url=safeURL(input.source_url);
    v.source_title=clean(input.source_title,250);
    v.source_excerpt=clean(input.source_excerpt,1500);
    v.discovered_at=clean(input.discovered_at,40);
    v.contact_verified=input.contact_verified===true;
    // Affiliate outreach: fit, place in the sequence, replies and joining.
    for(const [name,max] of [['channel',10],['fit_notes',300],['risk',20],['last_sent_at',40],['reply_thread',200],['reply_snippet',500],['reply_intent',30],['reply_note',300],['replied_at',40],['joined_at',40],['partner_code',40]])if(input[name])v[name]=clean(input[name],max);
    for(const name of ['affiliate','risk_ok','do_not_contact','reply_pending','contact_confirmed'])if(input[name]===true)v[name]=true;
    if(input.profile_url)v.profile_url=safeURL(input.profile_url);
    if(Number.isFinite(Number(input.fit_score))&&input.fit_score!==''&&input.fit_score!=null)v.fit_score=Math.max(0,Math.min(100,Math.round(Number(input.fit_score))));
    if(Number(input.step)>0)v.step=Math.min(3,Math.floor(Number(input.step)));
    return v;
  }
  const mark=value=>{try{localStorage.setItem(unsaved,value);}catch{}};
  function save(){
    let kept=true;
    try{localStorage.setItem(key,JSON.stringify(data));}catch{kept=false;}
    mark('yes');
    if(remoteReady){queueCloudSave();return true;}
    if(!kept)notice('This browser could not keep a copy of the list. Check its storage, then try again.',true);
    return kept;
  }
  function queueCloudSave(){
    syncQueued=true;synced=false;
    $('mk-sync-status').textContent='Saving…';
    clearTimeout(syncTimer);
    syncTimer=setTimeout(persistCloud,350);
  }
  async function persistCloud(){
    if(!remoteReady||syncRunning)return;
    syncRunning=true;
    try{
      while(syncQueued){
        syncQueued=false;
        const snapshot=JSON.parse(JSON.stringify(data));
        const reply=await endpoint({action:'save_workspace',revision,payload:snapshot});
        revision=reply.revision;
        if(!syncQueued){synced=true;mark('no');$('mk-sync-status').textContent='Saved';}
      }
    }catch(err){
      $('mk-sync-status').textContent='Not saved';
      notice(err.message+' This browser still has your changes. Do not clear it until they are saved.',true);
    }finally{
      syncRunning=false;
    }
  }
  // Send only from records the server already holds.
  async function flush(){
    clearTimeout(syncTimer);
    while(syncRunning)await new Promise(resolve=>setTimeout(resolve,60));
    await persistCloud();
    if(syncQueued||!synced)throw Error('Your list is not saved yet. Check the connection and try again.');
  }
  function notice(message,error=false){const el=$('mk-alert');el.textContent=message||'';el.style.color='#111111';el.style.fontWeight=error?'800':'600';}
  function elem(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;}
  function discoveredMatch(candidate){
    return data.leads.find(lead=>(candidate.email&&lead.email.toLowerCase()===candidate.email.toLowerCase())||(candidate.url&&lead.url===candidate.url)||(candidate.source_url&&lead.source_url===candidate.source_url&&lead.name.toLowerCase()===candidate.name.toLowerCase()));
  }
  function emailAddress(value){
    const found=String(value||'').match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}/i);
    return found?found[0].slice(0,254):'';
  }
  function displayTime(value){const date=new Date(value);return Number.isNaN(date.getTime())?clean(value,100):date.toLocaleString();}
  async function mailRequest(body,onResult,statusElement){
    const epoch=workspaceEpoch;
    const result=await endpoint(body);
    if(epoch!==workspaceEpoch)return;
    if(result.pending===true){showMailConfirmation(result,onResult,statusElement,epoch);return;}
    if(result.cancelled===true){outreach?.cancelled(body.request_id);statusElement.textContent='Cancelled. Nothing was sent.';return;}
    await onResult(result);
  }
  function showMailConfirmation(result,onResult,statusElement,epoch){
    let dialog=$('mk-mail-confirmation');
    if(!dialog){dialog=elem('dialog',undefined,'mk-dialog');dialog.id='mk-mail-confirmation';dialog.setAttribute('aria-labelledby','mk-mail-confirmation-title');document.body.append(dialog);}
    dialog.replaceChildren();
    const form=elem('form'),head=elem('div',undefined,'mk-dialog-head');
    const title=elem('h2','Mailbox confirmation');title.id='mk-mail-confirmation-title';head.append(title);form.append(head);
    const supplied=result.provider_confirmation||{},forms=Array.isArray(supplied.forms)?supplied.forms:[];
    const provider=clean(supplied.provider,100);
    form.append(elem('p',(provider?provider+': ':'')+'Your mailbox provider needs a response before this request can continue.','mk-muted'));
    const selections=[];let supported=forms.length>0;
    for(const item of forms){
      const group=elem('section');if(item.message)group.append(elem('p',clean(item.message,6000)));
      const schema=item.schema||{},required=Array.isArray(schema.required)?schema.required:[],properties=schema.properties||{};
      if(!item.id||!required.length)supported=false;
      for(const field of required){
        const definition=properties[field]||{},choices=Array.isArray(definition.enum)?definition.enum:[];
        if(!choices.length){supported=false;continue;}
        const label=elem('label',definition.title||field),select=elem('select');select.required=true;
        select.append(new Option('Choose a response',''));
        choices.forEach((choice,index)=>select.append(new Option(String(definition.enumNames?.[index]??choice),String(index))));
        label.append(select);group.append(label);selections.push({formId:item.id,field,choices,select});
      }
      form.append(group);
    }
    const expiresAt=result.expires_at||supplied.expires_at;
    if(expiresAt)form.append(elem('p','Request expires '+displayTime(expiresAt)+'.','mk-muted'));
    const status=elem('p',supported?'Choose the response supplied by your mailbox provider.':'This page cannot display the requested confirmation. Cancel and check the mailbox connection in Studio.','mk-muted');status.setAttribute('role','status');form.append(status);
    const actions=elem('div',undefined,'mk-dialog-actions'),cancel=elem('button','Cancel request','mk-button mk-outline'),submit=elem('button','Continue','mk-button');
    cancel.type='button';submit.type='submit';submit.disabled=!supported;actions.append(cancel,submit);form.append(actions);dialog.append(form);
    const request={request_id:result.request_id,epoch,forms,onResult,statusElement};pendingMailConfirmation=request;
    const respond=async cancelled=>{
      if(pendingMailConfirmation!==request||epoch!==workspaceEpoch)return;
      const responses={};
      for(const item of forms)responses[item.id]=cancelled?{action:'cancel'}:{action:'accept',content:{}};
      if(!cancelled){
        for(const selection of selections){
          if(selection.select.value===''){selection.select.reportValidity();return;}
          responses[selection.formId].content[selection.field]=selection.choices[Number(selection.select.value)];
        }
      }
      submit.disabled=true;cancel.disabled=true;status.textContent=cancelled?'Cancelling the mailbox request…':'Submitting your response to the mailbox provider…';
      try{
        const reply=await endpoint({action:'email_confirm',request_id:request.request_id,responses});
        if(epoch!==workspaceEpoch)return;
        if(cancelled&&reply.cancelled!==true)throw Error('The mailbox did not confirm cancellation. Check the request status before trying again.');
        pendingMailConfirmation=null;dialog.close();
        if(reply.cancelled===true){outreach?.cancelled(request.request_id);statusElement.textContent='Cancelled. Nothing was sent.';return;}
        if(reply.pending===true){showMailConfirmation(reply,onResult,statusElement,epoch);return;}
        await onResult(reply);
      }catch(error){
        if(epoch!==workspaceEpoch)return;
        // Once the dialog has closed, the reason belongs on the page.
        (dialog.open?status:statusElement).textContent=error.message;submit.disabled=!supported;cancel.disabled=false;
      }
    };
    form.addEventListener('submit',event=>{event.preventDefault();void respond(false);});
    cancel.addEventListener('click',()=>void respond(true));
    dialog.oncancel=event=>{event.preventDefault();void respond(true);};
    statusElement.textContent='Your mailbox provider is waiting for a response.';
    if(!dialog.open)dialog.showModal();
  }
  async function endpoint(body){
    const opt={method:body?'POST':'GET',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{}};
    if(body)opt.body=JSON.stringify(body);
    const r=await window.PureAdminAuth.fetch('/api/customer-config?marketing=admin',opt);
    const payload=await r.json().catch(()=>({error:'Unable to read server response.'}));
    if(!window.PureAdminAuth.authenticated){showLogin('Sign in to continue.');throw Error('Sign in to continue.');}
    if(!r.ok)throw Error(payload.error||'Marketing endpoint unavailable.');
    return payload;
  }
  function showApp(){loggedIn=true;$('mk-login').hidden=true;$('mk-app').hidden=false;render();notice('');}
  function showLogin(message){
    loggedIn=false;remoteReady=false;clearTimeout(syncTimer);workspaceEpoch++;workspaceOpening=null;pendingMailConfirmation=null;
    outreach?.reset();assistant?.reset();$('mk-mail-confirmation')?.close();
    $('mk-app').hidden=true;$('mk-login').hidden=false;
    if(message){$('mk-login-error').hidden=false;$('mk-login-error').textContent=message;}
  }
  async function loadWorkspace(){
    const ticket=workspaceEpoch;
    try{
      const status=await endpoint();
      if(ticket!==workspaceEpoch||!window.PureAdminAuth.authenticated)return;
      engine=status.engine||engine;mailbox=status.email||mailbox;instagram=status.instagram||instagram;
      outreach?.status(status.outreach);
      visibility?.status(status.outreach);
      assistant?.status(status.outreach);
      const cached=data;
      const remote=status.workspace;
      if(remote&&Array.isArray(remote.leads)&&Array.isArray(remote.messages)){
        data={leads:remote.leads.map(normalize),messages:remote.messages,style:remote.style||original.style,...(remote.outreach?{outreach:remote.outreach}:{})};
      }
      revision=Number(status.revision)||0;
      remoteReady=true;synced=true;
      try{localStorage.setItem(key,JSON.stringify(data));}catch{}
      $('mk-login-error').hidden=true;$('mk-sync-status').textContent='Saved';showApp();
      if(!$('mk-panel-outreach').hidden)outreach?.open();
      // Bring back what this browser could not save last time. After a complete save there is nothing to
      // bring back, and a person who was removed on another device stays removed.
      let pending=true;try{pending=localStorage.getItem(unsaved)!=='no';}catch{}
      const ids=new Set(data.leads.map(x=>x.id)),handles=new Set(data.leads.map(x=>String(x.handle||'').toLowerCase()).filter(Boolean)),messageIds=new Set(data.messages.map(x=>x.id));
      const localOnly=pending?cached.leads.filter(x=>!ids.has(x.id)&&!(x.handle&&handles.has(String(x.handle).toLowerCase()))):[];
      const localMessages=pending?cached.messages.filter(x=>x.id&&!messageIds.has(x.id)):[];
      if(localOnly.length||localMessages.length){
        data.leads.push(...localOnly);data.messages.push(...localMessages);
        save();render();notice('Brought back what only this browser had: people '+localOnly.length+', messages '+localMessages.length+'.');
      }else mark('no');
      // The email that says someone needs you links straight to the assistant.
      if(location.hash==='#assistant'){switchPanel('assistant');history.replaceState(null,'',location.pathname+location.search);}
      // Meta sends the owner back here after they sign in.
      const back=new URLSearchParams(location.search),result=back.get('instagram');
      if(result){history.replaceState(null,'',location.pathname);switchPanel('assistant');assistant?.connected(result,back.get('code'));}
    }catch(err){showLogin(err.message);}
  }

  function login(){
    if(workspaceOpening)return workspaceOpening;
    const task=loadWorkspace().finally(()=>{if(workspaceOpening===task)workspaceOpening=null;});
    workspaceOpening=task;return task;
  }

  function find(id){return data.leads.find(x=>x.id===id);}
  function render(){if(loggedIn)outreach?.render();}

  function switchPanel(name){
    $('mk-section-select').value=name;
    for(const panel of ['outreach','assistant','visibility'])$('mk-panel-'+panel).hidden=panel!==name;
    if(name==='outreach')outreach?.open();
    if(name==='assistant')assistant?.open();
    if(name==='visibility')visibility?.render();
  }

  const outreach=window.MoleculeOutreach?.mount({$,elem,clean,fmt,uid,today,safeURL,normalize,endpoint,flush,save,render,find,switchPanel,mailRequest,emailAddress,displayTime,
    discoveredMatch,data:()=>data,engine:()=>engine,mailbox:()=>mailbox,epoch:()=>workspaceEpoch});
  const assistant=window.MoleculeAssistant?.mount({$,elem,clean,fmt,uid,endpoint,flush,save,data:()=>data,engine:()=>engine,instagram:()=>instagram,epoch:()=>workspaceEpoch});
  const visibility=window.MoleculeVisibility?.mount({$,elem,clean,fmt,safeURL,endpoint,save,switchPanel,data:()=>data,engine:()=>engine,epoch:()=>workspaceEpoch,recruit:pages=>outreach.recruit(pages)});
  window.PureAdminAuth.bindForm({
    form:$('mk-login-form'), heading:$('mk-login-heading'), description:$('mk-login-description'),
    status:$('mk-login-status'), error:$('mk-login-error'),
    workspace:'marketing', onAuthenticated:login
  });
  $('mk-logout').addEventListener('click',async()=>{
    try{await window.PureAdminAuth.logout();showLogin('Logged out.');}
    catch(err){notice(err.message,true);}
  });
  window.addEventListener('pure-admin-auth-change',event=>{if(!event.detail.authenticated)showLogin();else if(!loggedIn)login();});
  $('mk-section-select').addEventListener('change',event=>switchPanel(event.currentTarget.value));
})();
