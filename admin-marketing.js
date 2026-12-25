(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const filterToggle = $('mk-filter-toggle');
  const prospectFilters = $('mk-prospect-filters');
  const key = 'altapure_marketing_workspace_v1';
  const stages = ['New','Qualified','Drafted','Contacted','Replied','Negotiating','Partner','Dormant'];
  const fields = ['name','handle','platform','followers','views','stage','email','followup','url','niche','notes'];
  const clean = (value,max=1000) => String(value ?? '').trim().slice(0,max);
  const today = () => new Date().toLocaleDateString('en-CA');
  const fmt = n => Number(n || 0).toLocaleString();
  const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'm-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  const safeURL = value => { try {const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:'';}catch{return '';} };
  const original = {leads:[],messages:[],style:'Direct and professional. Ask whether the creator is open to a long-term collaboration; do not imply we reviewed content we have not seen. No unverified claims.'};
  let data = read(), selected='',draftId='', aiAvailable=false, loggedIn=false;
  let revision=0,remoteReady=false,syncTimer=null,syncRunning=false,syncQueued=false;
  let workspaceOpening=null,workspaceEpoch=0;
  let instagram={connected:false,credentials_configured:false},igMessages=[];
  let engine={available:false,search_available:false},mailbox={connected:false,sending_enabled:false};
  let discoveryResults=[],discovering=false,emailThreads=[],emailThread=null,emailLoading=false,emailOpening=0;
  let draftSendRequest=null,replySendRequest=null,emailSending=false,pendingMailConfirmation=null;
  let igMedia={};
  let igMediaStatus={};
  const igMediaChecked=new Set();
  let igMediaLoading=false;
  const igProfileKey='altapure_ig_participant_names_v1';
  let igProfiles={};
  try{const saved=JSON.parse(localStorage.getItem(igProfileKey)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))igProfiles=saved;}catch{}
  function rememberIgProfiles(items){
    if(!items||typeof items!=='object'||Array.isArray(items))return;
    for(const [id,profile] of Object.entries(items)){
      if(/^\d{5,30}$/.test(id)&&/^[a-zA-Z0-9._]{1,30}$/.test(profile?.username||''))igProfiles[id]={username:profile.username,name:clean(profile.name,120)};
    }
    try{localStorage.setItem(igProfileKey,JSON.stringify(igProfiles));}catch{}
  }
  function participantLabel(id){const profile=igProfiles[id];return profile?.username?'@'+profile.username:'Instagram user '+id;}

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
  function save(){
    try{
      localStorage.setItem(key,JSON.stringify(data));
      if(remoteReady)queueCloudSave();
      return true;
    }catch{notice('Could not save browser backup. Export JSON and check browser storage.',true);return false;}
  }
  function queueCloudSave(){
    syncQueued=true;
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
        $('mk-sync-status').textContent='Cloud saved';
        $('mk-crm-state').textContent='Synced';
      }
    }catch(err){
      $('mk-sync-status').textContent='Cloud sync needs attention';
      $('mk-crm-state').textContent='Sync error';
      notice(err.message+' Local backup is preserved. Do not clear this browser until synced.',true);
    }finally{
      syncRunning=false;
    }
  }
  // Send only from records the server already holds.
  async function flush(){
    clearTimeout(syncTimer);
    while(syncRunning)await new Promise(resolve=>setTimeout(resolve,60));
    await persistCloud();
    if(syncQueued||$('mk-sync-status').textContent!=='Cloud saved'&&$('mk-sync-status').textContent!=='Connected to Supabase')throw Error('The prospect list is not saved yet. Check the connection and try again.');
  }
  function notice(message,error=false){const el=$('mk-alert');el.textContent=message||'';el.style.color='#111111';el.style.fontWeight=error?'800':'600';}
  function elem(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;}
  function sourceLabel(value){try{return new URL(value).hostname.replace(/^www\./,'');}catch{return 'Source';}}
  function sourceLink(lead){
    const url=safeURL(lead.source_url);if(!url)return null;
    const link=elem('a',lead.source_title||sourceLabel(url),'mk-discovery-source');
    link.href=url;link.target='_blank';link.rel='noopener noreferrer';return link;
  }
  function discoveredMatch(candidate){
    return data.leads.find(lead=>(candidate.email&&lead.email.toLowerCase()===candidate.email.toLowerCase())||(candidate.url&&lead.url===candidate.url)||(candidate.source_url&&lead.source_url===candidate.source_url&&lead.name.toLowerCase()===candidate.name.toLowerCase()));
  }
  function addDiscovered(candidate,openDraft=false){
    let lead=discoveredMatch(candidate);
    if(!lead){
      if(!candidate.name||!safeURL(candidate.source_url)){notice('This result needs a public source before it can be saved.',true);return;}
      if(data.leads.length>=5000){notice('The workspace has reached 5,000 prospects. Export or remove old records before adding more.',true);return;}
      lead=normalize({...candidate,id:uid(),stage:'New',platform:candidate.platform||'Other'});
      data.leads.push(lead);
      if(!save())return;
      render();notice('Added '+lead.name+' to prospects with its source.');
    }
    renderDiscovery();if(openDraft)draft(lead.id);
  }
  function renderDiscovery(){
    const root=$('mk-discovery-results');root.replaceChildren();
    for(const lead of discoveryResults){
      const card=elem('article',undefined,'mk-discovery-result');
      card.append(elem('h3',lead.name||'Business result'));
      if(lead.niche)card.append(elem('p',lead.niche,'mk-muted'));
      if(lead.source_excerpt)card.append(elem('p',lead.source_excerpt,'mk-muted'));
      const evidence=sourceLink(lead);if(evidence)card.append(evidence);
      const contact=elem('div',undefined,'mk-discovery-meta');
      contact.append(elem('span',lead.email||'No public email found'));
      if(lead.email)contact.append(elem('span',lead.contact_verified?'Email found on source':'Contact needs verification'));
      card.append(contact);
      const actions=elem('div',undefined,'mk-dialog-actions');
      const exists=discoveredMatch(lead);
      const saveButton=elem('button',exists?'Saved':'Save prospect','mk-button mk-outline');saveButton.type='button';saveButton.disabled=Boolean(exists)||!evidence;saveButton.addEventListener('click',()=>addDiscovered(lead));
      const draftButton=elem('button',exists?'Draft outreach':'Save & draft','mk-button');draftButton.type='button';draftButton.disabled=!evidence;draftButton.addEventListener('click',()=>addDiscovered(lead,true));
      actions.append(saveButton,draftButton);card.append(actions);root.append(card);
    }
  }
  function renderDraftEvidence(lead){
    const root=$('mk-draft-evidence');root.replaceChildren();
    const source=sourceLink(lead);if(source)root.append(source);
    if(lead.source_excerpt)root.append(elem('p',lead.source_excerpt,'mk-muted'));
    if(lead.email)root.append(elem('p',lead.contact_verified?'Contact was found in the linked public source.':'Verify the contact and business fit before sending.','mk-muted'));
  }
  function applyEngineStatus(status){
    engine=status.engine||{available:status.ai_enabled===true,search_available:false};
    mailbox=status.email||{connected:false,sending_enabled:false};
    aiAvailable=engine.available===true;
    const configured=Array.isArray(engine.providers)?engine.providers.filter(provider=>provider.configured):[];
    $('mk-engine-status').textContent=aiAvailable?'Automatic AI':'AI not connected';
    $('mk-engine-status').title=configured.map(provider=>provider.name||provider.id).join(', ');
    $('mk-ai-state').textContent=aiAvailable?'Automatic selection from configured Studio providers':(engine.reason||'Not configured — editable templates available');
    $('mk-find-leads').disabled=discovering||!aiAvailable||engine.search_available!==true;
    $('mk-discovery-help').textContent=!aiAvailable?(engine.reason||'Connect an AI provider in Studio to find and qualify prospects.'):engine.search_available!==true?'Connect web search in Studio to find sourced prospects.':'Uses your configured Studio providers and '+(engine.search_name||'web search')+'. No message is sent during discovery.';
    renderMailboxStatus();
  }
  function modelLabel(result){return [clean(result.provider,80),clean(result.model,150)].filter(Boolean).join(' · ');}
  async function discoverLeads(event){
    event.preventDefault();if(discovering)return;
    const location=clean($('mk-discovery-location').value,180),business_type=clean($('mk-discovery-business').value,180),query=clean($('mk-discovery-query').value,500);
    if(!location||!business_type){$('mk-discovery-status').textContent='Enter a location and the type of prospect you want to find.';return;}
    const epoch=workspaceEpoch;discovering=true;$('mk-find-leads').disabled=true;$('mk-find-leads').textContent='Finding leads…';
    $('mk-discovery-status').textContent='Searching public sources and checking prospect details…';
    try{
      const result=await endpoint({action:'discover',location,business_type,query,limit:8});
      if(epoch!==workspaceEpoch)return;
      discoveryResults=(Array.isArray(result.leads)?result.leads:[]).filter(lead=>lead&&clean(lead.name,150)&&safeURL(lead.source_url)).slice(0,30).map(normalize);
      renderDiscovery();
      const notes=(Array.isArray(result.notes)?result.notes:[]).map(note=>clean(note,300)).filter(Boolean).join(' ');
      $('mk-discovery-status').textContent=(discoveryResults.length?discoveryResults.length+' sourced results. Choose which prospects to keep.':'No sourced prospects were returned. Try a broader location or a more specific business type.')+(notes?' '+notes:'');
      $('mk-engine-status').title=modelLabel(result)||$('mk-engine-status').title;
    }catch(error){if(epoch===workspaceEpoch)$('mk-discovery-status').textContent=error.message;}
    finally{discovering=false;if(epoch===workspaceEpoch){$('mk-find-leads').textContent='Find leads';$('mk-find-leads').disabled=!aiAvailable||engine.search_available!==true;}}
  }
  function emailAddress(value){
    const found=String(value||'').match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}/i);
    return found?found[0].slice(0,254):'';
  }
  function renderMailboxStatus(){
    const connected=mailbox.connected===true;
    $('mk-email-status').textContent=connected?('Connected'+(mailbox.account?' · '+clean(mailbox.account,254):'')+(mailbox.sending_enabled?'':' · Read access')):(mailbox.reason||'No mailbox connected.');
    $('mk-mail-settings-status').textContent=connected?(mailbox.sending_enabled?'Connected for reading and reviewed sending':'Connected for reading only'):(mailbox.reason||'Not connected');
    $('mk-email-connect').hidden=connected;
    $('mk-email-refresh').disabled=!connected||emailLoading;
    updateEmailActions();
  }
  function updateEmailActions(){
    const canSend=mailbox.connected===true&&mailbox.sending_enabled===true&&!emailSending&&!pendingMailConfirmation;
    const draftEmail=emailAddress($('mk-draft-recipient').value);
    const draftValid=Boolean(draftEmail)&&draftEmail===$('mk-draft-recipient').value.trim()&&Boolean($('mk-draft-subject').value.trim())&&Boolean($('mk-draft-output').value.trim());
    $('mk-send-email').disabled=!canSend||!draftValid;
    $('mk-draft-mail-status').textContent=mailbox.connected?(mailbox.sending_enabled?'The recipient, subject, and message above will be sent when you choose Send reviewed email.':(mailbox.reason||'This mailbox has read access only. Enable sending in Studio to send here.')):(mailbox.reason||'Connect a mailbox in Studio to send reviewed email here.');
    const replyEmail=emailAddress($('mk-email-reply-to').value);
    const replyValid=Boolean(replyEmail)&&replyEmail===$('mk-email-reply-to').value.trim()&&Boolean($('mk-email-reply-subject').value.trim())&&Boolean($('mk-email-reply').value.trim());
    $('mk-email-send').disabled=!canSend||!emailThread||!replyValid;
    $('mk-email-draft').disabled=!aiAvailable||!emailThread||emailSending;
  }
  function displayTime(value){const date=new Date(value);return Number.isNaN(date.getTime())?clean(value,100):date.toLocaleString();}
  async function mailRequest(body,onResult,statusElement){
    const epoch=workspaceEpoch;
    const result=await endpoint(body);
    if(epoch!==workspaceEpoch)return;
    if(result.pending===true){showMailConfirmation(result,onResult,statusElement,epoch);return;}
    if(result.cancelled===true){clearCancelledSend(body.request_id);statusElement.textContent='Mailbox request cancelled.';updateEmailActions();return;}
    await onResult(result);
  }
  function clearCancelledSend(requestId){
    outreach?.cancelled(requestId);
    if(draftSendRequest?.payload.request_id===requestId)draftSendRequest=null;
    if(replySendRequest?.payload.request_id===requestId)replySendRequest=null;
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
    const request={request_id:result.request_id,epoch,forms,onResult,statusElement};pendingMailConfirmation=request;updateEmailActions();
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
        if(reply.cancelled===true){clearCancelledSend(request.request_id);statusElement.textContent='Mailbox request cancelled.';updateEmailActions();return;}
        if(reply.pending===true){showMailConfirmation(reply,onResult,statusElement,epoch);return;}
        await onResult(reply);updateEmailActions();
      }catch(error){if(epoch===workspaceEpoch){status.textContent=error.message;submit.disabled=!supported;cancel.disabled=false;}}
    };
    form.addEventListener('submit',event=>{event.preventDefault();void respond(false);});
    cancel.addEventListener('click',()=>void respond(true));
    dialog.oncancel=event=>{event.preventDefault();void respond(true);};
    statusElement.textContent='Your mailbox provider is waiting for a response.';
    if(!dialog.open)dialog.showModal();
  }
  function renderEmailThreads(){
    const root=$('mk-email-threads');root.replaceChildren();
    if(!emailThreads.length){root.append(elem('p','No messages returned. Refresh to check for new mail.','mk-muted'));return;}
    for(const thread of emailThreads){
      const button=elem('button',undefined,'mk-email-thread');button.type='button';button.setAttribute('aria-pressed',String(thread.id===emailThread?.id));
      button.append(elem('strong',thread.subject||'No subject'),elem('span',thread.from||''),elem('span',thread.snippet||''));
      if(thread.date)button.append(elem('small',displayTime(thread.date)));
      if(thread.unread)button.append(elem('small','Unread'));
      button.addEventListener('click',()=>void openEmailThread(thread.id));root.append(button);
    }
  }
  async function loadEmailInbox(){
    if(emailLoading||mailbox.connected!==true)return;
    const epoch=workspaceEpoch;emailLoading=true;renderMailboxStatus();$('mk-email-status').textContent='Reading the connected mailbox…';
    try{
      await mailRequest({action:'email_inbox'},result=>{
        if(epoch!==workspaceEpoch)return;
        emailThreads=(Array.isArray(result.threads)?result.threads:[]).filter(thread=>typeof thread.id==='string').slice(0,100);
        renderEmailThreads();$('mk-email-status').textContent=emailThreads.length+' conversations loaded'+(mailbox.account?' · '+clean(mailbox.account,254):'')+'.'+(result.truncated?' This is a shortened inbox view. Open your mailbox for the complete list.':'');
      },$('mk-email-status'));
    }catch(error){if(epoch===workspaceEpoch)$('mk-email-status').textContent=error.message;}
    finally{emailLoading=false;if(epoch===workspaceEpoch)$('mk-email-refresh').disabled=mailbox.connected!==true;}
  }
  async function refreshConnections(){
    const epoch=workspaceEpoch,button=$('mk-refresh-connections');button.disabled=true;
    try{
      const status=await endpoint();if(epoch!==workspaceEpoch)return;
      applyEngineStatus(status);instagram=status.instagram||{connected:false};igMessages=Array.isArray(status.instagram_messages)?status.instagram_messages:[];renderInstagram();notice('AI, search, email, and Instagram connection status refreshed.');
    }catch(error){if(epoch===workspaceEpoch)notice(error.message,true);}
    finally{if(epoch===workspaceEpoch)button.disabled=false;}
  }
  async function openEmailThread(id){
    const epoch=workspaceEpoch,ticket=++emailOpening;emailThread=null;replySendRequest=null;
    $('mk-email-detail').replaceChildren(elem('p','Loading conversation…','mk-muted'));$('mk-email-compose').hidden=true;updateEmailActions();
    try{
      await mailRequest({action:'email_thread',thread_id:id},result=>{
        if(epoch!==workspaceEpoch||ticket!==emailOpening)return;
        if(!result.thread||!Array.isArray(result.thread.messages))throw Error('The mailbox did not return this conversation.');
        emailThread=result.thread;renderEmailThreads();renderEmailThread();
      },$('mk-email-status'));
    }catch(error){if(epoch===workspaceEpoch&&ticket===emailOpening)$('mk-email-detail').replaceChildren(elem('p',error.message,'mk-muted'));}
  }
  function renderEmailThread(){
    const root=$('mk-email-detail');root.replaceChildren();if(!emailThread)return;
    root.append(elem('h3',emailThread.subject||'No subject'));
    if(emailThread.truncated){
      const note=elem('p','This conversation is shortened. Review the full conversation in your mailbox before replying.','mk-info');
      const url=safeURL(emailThread.url);
      if(url){const link=elem('a','Open original conversation');link.href=url;link.target='_blank';link.rel='noopener noreferrer';note.append(document.createTextNode(' '),link);}
      root.append(note);
    }
    for(const message of emailThread.messages){
      const article=elem('article',undefined,'mk-entry');article.append(elem('strong',clean(message.from,500)),elem('small','To: '+clean(Array.isArray(message.to)?message.to.join(', '):message.to,500)+(message.date?' · '+displayTime(message.date):'')),elem('p',clean(message.body,50000)));root.append(article);
    }
    const account=emailAddress(mailbox.account).toLowerCase();
    const incoming=[...emailThread.messages].reverse().find(message=>emailAddress(message.from)&&(message.outgoing===false||(message.outgoing!==true&&account&&emailAddress(message.from).toLowerCase()!==account)));
    $('mk-email-reply-to').value=incoming?emailAddress(incoming.from):'';
    $('mk-email-reply-subject').value=/^re:/i.test(emailThread.subject||'')?clean(emailThread.subject,200):'Re: '+clean(emailThread.subject||'Your message',196);
    $('mk-email-reply').value='';$('mk-email-reply-status').textContent='Review the recipient and reply before sending.';
    $('mk-email-compose').hidden=false;updateEmailActions();
  }
  async function draftEmailReply(){
    if(!emailThread||!aiAvailable)return;
    const epoch=workspaceEpoch,id=emailThread.id,button=$('mk-email-draft');button.disabled=true;$('mk-email-reply-status').textContent='Drafting a response from this conversation…';
    const contact=$('mk-email-reply-to').value,lead=data.leads.find(item=>item.email.toLowerCase()===contact.toLowerCase());
    const context=(emailThread.truncated?'Partial conversation: earlier or longer messages were omitted.\n\n':'')+emailThread.messages.slice(-4).map(message=>clean(message.from,250)+': '+clean(message.body,1500)).join('\n\n').slice(-5800);
    try{
      const result=lead?.affiliate&&outreach?await outreach.answer(lead,context):await endpoint({action:'draft',name:lead?.name||contact||'Correspondent',email:contact,type:'reply',context,style:data.style,notes:lead?.notes||'',source_url:lead?.source_url||'',subject:$('mk-email-reply-subject').value});
      if(epoch!==workspaceEpoch||emailThread?.id!==id)return;
      $('mk-email-reply').value=result.draft||'';if(result.subject)$('mk-email-reply-subject').value=clean(result.subject,200);
      replySendRequest=null;$('mk-email-reply-status').textContent=result.status_text||'Reply draft ready for your review. It has not been sent.';
    }catch(error){if(epoch===workspaceEpoch&&emailThread?.id===id)$('mk-email-reply-status').textContent=error.message;}
    finally{if(epoch===workspaceEpoch)updateEmailActions();}
  }
  function sendPayload(to,subject,body,thread_id,previous){
    const content={to:clean(to,254),subject:clean(subject,200),body:clean(body,6000),...(thread_id?{thread_id}:{}),reviewed:true};
    const fingerprint=JSON.stringify(content);
    return previous?.fingerprint===fingerprint?previous:{fingerprint,payload:{action:'email_send',...content,request_id:uid()}};
  }
  function recordEmailSend(lead,payload,result){
    if(!lead)return;
    const receipt=typeof result.receipt==='string'?result.receipt:result.receipt?.id||result.receipt?.message_id||'';
    data.messages.push({id:uid(),lead_id:lead.id,type:'outbound',channel:'email',confirmed:true,provider_receipt:clean(receipt,300),text:clean(payload.subject+'\n\n'+payload.body,4000),at:new Date().toISOString()});
    lead.draft=payload.body;lead.draft_subject=payload.subject;if(lead.email.toLowerCase()!==payload.to.toLowerCase())lead.contact_verified=false;lead.email=payload.to;
    if(['New','Qualified','Drafted'].includes(lead.stage))lead.stage='Contacted';lead.updated=new Date().toISOString();save();render();
  }
  async function sendDraftEmail(){
    if($('mk-send-email').disabled||emailSending)return;
    const lead=find(draftId);if(!lead)return;
    const epoch=workspaceEpoch;
    draftSendRequest=sendPayload($('mk-draft-recipient').value,$('mk-draft-subject').value,$('mk-draft-output').value,null,draftSendRequest);
    const request=draftSendRequest;emailSending=true;updateEmailActions();$('mk-draft-status').textContent='Sending your reviewed email…';
    try{
      await mailRequest(request.payload,result=>{
        if(epoch!==workspaceEpoch)return;
        if(result.sent!==true)throw Error('The mailbox has not confirmed this email was sent.');
        recordEmailSend(lead,request.payload,result);draftSendRequest=null;$('mk-draft-dialog').close();notice('Mailbox confirmed email sent to '+request.payload.to+'.');
      },$('mk-draft-status'));
    }catch(error){if(epoch===workspaceEpoch)$('mk-draft-status').textContent=error.message+' The send request is preserved; do not resend outside this page unless you verify its status.';}
    finally{emailSending=false;if(epoch===workspaceEpoch)updateEmailActions();}
  }
  async function sendEmailReply(){
    if($('mk-email-send').disabled||emailSending||!emailThread)return;
    const epoch=workspaceEpoch,id=emailThread.id;
    replySendRequest=sendPayload($('mk-email-reply-to').value,$('mk-email-reply-subject').value,$('mk-email-reply').value,id,replySendRequest);
    const request=replySendRequest;emailSending=true;updateEmailActions();$('mk-email-reply-status').textContent='Sending your reviewed reply…';
    try{
      await mailRequest(request.payload,result=>{
        if(epoch!==workspaceEpoch)return;
        if(result.sent!==true)throw Error('The mailbox has not confirmed this reply was sent.');
        const lead=data.leads.find(item=>item.email.toLowerCase()===request.payload.to.toLowerCase());
        if(lead?.reply_pending){delete lead.reply_pending;if(lead.stage==='Replied')lead.stage='Negotiating';}
        recordEmailSend(lead,request.payload,result);
        replySendRequest=null;
        if(emailThread?.id===id){$('mk-email-reply').value='';$('mk-email-reply-status').textContent='Mailbox confirmed your reply was sent. Refresh the inbox to read new messages.';}
        notice('Mailbox confirmed reply sent to '+request.payload.to+'.');
      },$('mk-email-reply-status'));
    }catch(error){if(epoch===workspaceEpoch)$('mk-email-reply-status').textContent=error.message+' Retrying here uses the same send request.';}
    finally{emailSending=false;if(epoch===workspaceEpoch)updateEmailActions();}
  }
  async function endpoint(body,path='/api/customer-config?marketing=admin'){
    const opt={method:body?'POST':'GET',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{}};
    if(body)opt.body=JSON.stringify(body);
    const r=await window.PureAdminAuth.fetch(path,opt);
    const payload=await r.json().catch(()=>({error:'Unable to read server response.'}));
    if(!window.PureAdminAuth.authenticated){showLogin('Sign in to continue.');throw Error('Sign in to continue.');}
    if(!r.ok)throw Error(payload.error||'Marketing endpoint unavailable.');
    return payload;
  }
  function showApp(){loggedIn=true;$('mk-login').hidden=true;$('mk-app').hidden=false;$('mk-style').value=data.style;render();notice('');}
  function showLogin(message){loggedIn=false;assistant?.reset();remoteReady=false;clearTimeout(syncTimer);workspaceEpoch++;workspaceOpening=null;emailOpening++;emailThread=null;emailThreads=[];discoveryResults=[];draftSendRequest=null;replySendRequest=null;pendingMailConfirmation=null;emailSending=false;$('mk-discovery-results').replaceChildren();$('mk-email-threads').replaceChildren();$('mk-email-detail').replaceChildren();$('mk-email-compose').hidden=true;$('mk-draft-dialog').close();$('mk-mail-confirmation')?.close();$('mk-app').hidden=true;$('mk-login').hidden=false;if(message){$('mk-login-error').hidden=false;$('mk-login-error').textContent=message;}}
  async function loadWorkspace(){
    const ticket=workspaceEpoch;
    try{
      const status=await endpoint();
      if(ticket!==workspaceEpoch||!window.PureAdminAuth.authenticated)return;
      applyEngineStatus(status);
      outreach?.status(status.outreach);
      visibility?.status(status.outreach);
      assistant?.status(status.outreach);
      const cached=data;
      const remote=status.workspace;
      if(remote&&Array.isArray(remote.leads)&&Array.isArray(remote.messages)){
        data={leads:remote.leads.map(normalize),messages:remote.messages,style:remote.style||original.style,...(remote.outreach?{outreach:remote.outreach}:{})};
      }
      revision=Number(status.revision)||0;
      instagram=status.instagram||{connected:false};
      igMessages=Array.isArray(status.instagram_messages)?status.instagram_messages:[];
      remoteReady=true;
      try{localStorage.setItem(key,JSON.stringify(data));}catch{}
      $('mk-login-error').hidden=true;showApp();
      if(!$('mk-panel-outreach').hidden)outreach?.open();
      $('mk-sync-status').textContent='Connected to Supabase';
      $('mk-crm-state').textContent='Synced';
      const existingIds=new Set(data.leads.map(x=>x.id));
      const existingHandles=new Set(data.leads.map(x=>String(x.handle||'').toLowerCase()).filter(Boolean));
      const localOnly=cached.leads.filter(x=>!existingIds.has(x.id)&&!(x.handle&&existingHandles.has(String(x.handle).toLowerCase())));
      const existingMessageIds=new Set(data.messages.map(x=>x.id));
      const localMessages=cached.messages.filter(x=>x.id&&!existingMessageIds.has(x.id));
      if(localOnly.length||localMessages.length){
        // Preserve previous browser-only CRM work even if the cloud has been seeded.
        data.leads.push(...localOnly);data.messages.push(...localMessages);
        save();render();notice('Recovered '+localOnly.length+' previous creator records and '+localMessages.length+' conversation notes into the shared CRM.');
      }
      // The email that says someone needs you links straight to the assistant.
      if(location.hash==='#assistant'){switchPanel('assistant');history.replaceState(null,'',location.pathname+location.search);}
      const result=new URLSearchParams(location.search).get('instagram');
      if(result){switchPanel('instagram');notice(result==='connected'?'Instagram connected. Inbox synchronization is ready.':'Instagram connection status: '+result.replaceAll('_',' '));history.replaceState(null,'',location.pathname);}
    }catch(err){showLogin(err.message);}
  }

  function login(){
    if(workspaceOpening)return workspaceOpening;
    const task=loadWorkspace().finally(()=>{if(workspaceOpening===task)workspaceOpening=null;});
    workspaceOpening=task;return task;
  }

  function find(id){return data.leads.find(x=>x.id===id);}
  function render(){
    if(!loggedIn)return;
    const due=data.leads.filter(x=>x.followup && x.followup<=today() && x.stage!=='Dormant');
    $('mk-total').textContent=fmt(data.leads.length);
    $('mk-contacted').textContent=fmt(data.leads.filter(x=>['Contacted','Replied','Negotiating','Partner'].includes(x.stage)).length);
    $('mk-replied').textContent=fmt(data.leads.filter(x=>['Replied','Negotiating','Partner'].includes(x.stage)).length);
    $('mk-due').textContent=fmt(due.length);
    renderLeads();renderConversations();renderStages();renderInstagram();outreach?.render();
  }
  function renderLeads(){
    const q=$('mk-search').value.trim().toLowerCase(),stage=$('mk-filter').value;
    const leads=data.leads.filter(p=>(!stage||p.stage===stage)&&(!q||[p.name,p.handle,p.niche,p.notes,p.email].some(v=>String(v||'').toLowerCase().includes(q))));
    const sort=$('mk-sort').value;
    const filterCount = Number(Boolean(stage)) + Number(sort !== 'followup');
    filterToggle.textContent = filterCount ? `Filters (${filterCount})` : 'Filters';
    filterToggle.classList.toggle('ap-filter-active', Boolean(filterCount));
    leads.sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):sort==='followers'?b.followers-a.followers:sort==='recent'?(b.updated||'').localeCompare(a.updated||''):((a.followup||'9999-12-31').localeCompare(b.followup||'9999-12-31')));
    const tbody=$('mk-leads');
    tbody.replaceChildren();
    if(!leads.length){
      const row=elem('tr');
      const message=elem('td',data.leads.length?'No matching prospects.':'Find leads above, add a prospect, or import a CSV.','mk-prospect-empty');
      message.colSpan=6;
      row.append(message);
      tbody.append(row);
    }
    for(const lead of leads){
      const row=elem('tr',undefined,'mk-prospect');
      const name=lead.name||'Unnamed';
      const contact=lead.handle||lead.email;
      const count=lead.followers>0?fmt(lead.followers):'—';

      const identity=elem('td',undefined,'mk-prospect-identity');
      identity.append(elem('span',name,'mk-name'));
      if(contact){
        const handle=elem('small',contact,'mk-secondary mk-prospect-contact');
        handle.title=contact;
        identity.append(handle);
      }

      const platform=elem('td',lead.platform,'mk-prospect-platform');
      const followers=elem('td',count,'mk-prospect-followers');
      const mobileMeta=elem('span',undefined,'mk-prospect-meta');
      mobileMeta.append(elem('span',lead.platform));if(lead.followers>0)mobileMeta.append(elem('span',count+' followers'));
      identity.append(mobileMeta);
      if(lead.source_url){
        const source=elem('a','Source: '+sourceLabel(lead.source_url),'mk-prospect-source');
        source.href=lead.source_url;source.target='_blank';source.rel='noopener noreferrer';identity.append(source);
      }

      const stageCell=elem('td',undefined,'mk-prospect-stage');
      stageCell.append(elem('span',lead.stage,'mk-stage-label'));
      const followUp=elem('td',undefined,'mk-prospect-followup');
      if(lead.followup){
        const due=lead.followup<=today()&&lead.stage!=='Dormant';
        const date=elem('time',lead.followup);
        date.dateTime=lead.followup;
        followUp.append(elem('span',due?'Follow-up due':'Follow-up','mk-followup-label'),date);
        followUp.classList.toggle('is-due',due);
      }else{
        followUp.classList.add('is-empty');
        followUp.textContent='—';
      }

      const actions=elem('td',undefined,'mk-prospect-actions');
      const buttons=elem('div',undefined,'mk-actions');
      for(const [label,action] of [['Edit',()=>edit(lead.id)],['Draft',()=>draft(lead.id)]]){
        const button=elem('button',label);
        button.type='button';
        button.setAttribute('aria-label',label+' '+name);
        button.addEventListener('click',action);
        buttons.append(button);
      }
      if(lead.url){
        const profile=elem('a','Profile');
        profile.href=lead.url;
        profile.target='_blank';
        profile.rel='noopener noreferrer';
        profile.setAttribute('aria-label','Open '+name+' profile in a new tab');
        buttons.append(profile);
      }
      actions.append(buttons);
      row.append(identity,platform,followers,stageCell,followUp,actions);
      tbody.append(row);
    }
    $('mk-count').textContent=leads.length+' of '+data.leads.length+' records';
  }
  function renderConversations(){
    const select=$('mk-conversation-select'),prior=select.value||selected;
    select.replaceChildren();
    if(!data.leads.length){select.append(new Option('No prospects yet',''));$('mk-conversation-timeline').replaceChildren();return;}
    for(const x of [...data.leads].sort((a,b)=>a.name.localeCompare(b.name)))select.append(new Option(x.name||x.handle||x.id,x.id));
    select.value=data.leads.some(x=>x.id===prior)?prior:data.leads[0].id;
    selected=select.value;
    const root=$('mk-conversation-timeline');root.replaceChildren();
    const records=data.messages.filter(m=>m.lead_id===selected).slice(-100);
    if(!records.length){root.append(elem('p','No messages logged for this creator.','mk-muted'));return;}
    for(const m of records){
      const article=elem('article',undefined,'mk-entry');
      const h=elem('strong',m.channel==='email'&&m.confirmed?'Email sent':({inbound:'Received',outbound:'Sent manually',note:'Internal note'})[m.type]||'Note');
      const time=elem('small',new Date(m.at).toLocaleString());
      const p=elem('p',clean(m.text,4000));article.append(h,time,p);root.append(article);
    }
  }
  function renderStages(){
    const root=$('mk-stage-bars');root.replaceChildren();
    const max=Math.max(1,...stages.map(s=>data.leads.filter(p=>p.stage===s).length));
    for(const stage of stages){
      const count=data.leads.filter(p=>p.stage===stage).length, row=elem('div',undefined,'mk-stage-row'),
        label=elem('strong',stage),track=elem('div',undefined,'mk-stage-track'),bar=elem('div',undefined,'mk-stage-fill'),value=elem('span',count);
      bar.style.width=(count/max*100)+'%';track.append(bar);row.append(label,track,value);root.append(row);
    }
  }
  function edit(id=''){
    const lead=find(id);
    $('mk-editor-title').textContent=lead?'Edit prospect':'Add prospect';
    $('mk-id').value=lead?.id||'';
    for(const f of fields){const input=$('mk-'+f);if(input)input.value=lead?.[f]??(['stage'].includes(f)?'New':f==='platform'?'Instagram':'');}
    $('mk-delete').hidden=!lead;
    $('mk-profile-details').open=false;
    $('mk-editor').showModal();
  }
  $('mk-profile-details').addEventListener('invalid',event=>{event.currentTarget.open=true;},true);
  function saveLead(ev){
    ev.preventDefault();
    const id=$('mk-id').value,existing=find(id);
    const input={...existing,id:id||uid(),created:existing?.created||new Date().toISOString(),updated:new Date().toISOString(),draft:existing?.draft||''};
    for(const f of fields)input[f]=$('mk-'+f).value;
    if(existing&&existing.email.toLowerCase()!==input.email.toLowerCase()){input.contact_verified=false;delete existing.contact_confirmed;input.contact_confirmed=false;}
    const row=normalize(input);if(!row.name){notice('Creator name is required.',true);return;}
    if(existing){Object.assign(existing,row);}else data.leads.push(row);
    if(save()){render();$('mk-editor').close();notice('Prospect saved.');}
  }
  function template(lead,type,context){
    const greet=lead.name?('Hi '+lead.name.split(' ')[0]+','):'Hi,';
    const reference=context?'\n\n'+context.trim()+'\n':'';
    const outro='\n\nBest,\nMolecule Dept.\nsupport@moleculedept.com';
    if(type==='followup')return greet+'\n\nFollowing up on my note about a possible partnership with Molecule Dept. Would you be open to sharing your media kit or the best contact for collaboration inquiries?'+reference+outro;
    if(type==='reply')return greet+'\n\nThanks for getting back to us. I would be glad to discuss a possible collaboration and learn what placements work best for your audience. Could you share your media kit, audience geography and standard deliverables?'+reference+outro;
    return greet+'\n\nI’m reaching out from Molecule Dept. We’re exploring a small number of ongoing creator collaborations, and I’d like to see whether there could be a fit with your content.'+reference+'\n\nAre you currently considering brand partnerships? If so, could you share your media kit or business contact?'+outro;
  }
  function draft(id){
    const lead=find(id);if(!lead)return;
    if(outreach?.focus(lead))return;
    draftId=id;draftSendRequest=null;
    $('mk-draft-target').textContent=[lead.name,lead.handle,lead.platform].filter(Boolean).join(' · ');
    $('mk-draft-recipient').value=lead.email||'';$('mk-draft-subject').value=lead.draft_subject||'Molecule Dept. partnership inquiry';renderDraftEvidence(lead);
    $('mk-draft-type').value='intro';$('mk-draft-context').value='';$('mk-draft-output').value=lead.draft||'';
    $('mk-generate').disabled=!aiAvailable;
    $('mk-generate').textContent=aiAvailable?'Generate AI draft':'AI draft unavailable';
    $('mk-draft-status').textContent=aiAvailable?'AI drafting available. Review all output before sending.':'AI service not configured. Use the editable template.';
    updateEmailActions();
    $('mk-draft-dialog').showModal();
  }
  function manualTemplate(){const lead=find(draftId);if(!lead)return;$('mk-draft-output').value=template(lead,$('mk-draft-type').value,$('mk-draft-context').value);$('mk-draft-status').textContent='Editable template generated locally; no message sent.';updateEmailActions();}
  async function generate(e){
    e.preventDefault();
    const lead=find(draftId);if(!lead)return;
    if(!aiAvailable){manualTemplate();return;}
    const button=$('mk-generate'),epoch=workspaceEpoch,id=draftId;button.disabled=true;$('mk-draft-status').textContent='Generating with automatic model selection…';
    try{
      const response=await endpoint({action:'draft',name:lead.name,handle:lead.handle,email:lead.email,niche:lead.niche,notes:lead.notes,platform:lead.platform,type:$('mk-draft-type').value,context:$('mk-draft-context').value,style:data.style,source_url:lead.source_url,source_title:lead.source_title,source_excerpt:lead.source_excerpt,subject:$('mk-draft-subject').value});
      if(epoch!==workspaceEpoch||id!==draftId)return;
      $('mk-draft-output').value=response.draft||'';
      if(response.subject)$('mk-draft-subject').value=clean(response.subject,200);
      $('mk-draft-status').textContent='AI draft ready for your review. It has not been sent.';
      $('mk-draft-status').title=modelLabel(response);
    }catch(error){if(epoch===workspaceEpoch&&id===draftId)$('mk-draft-status').textContent=error.message+' You can use the template instead.';}
    finally{if(epoch===workspaceEpoch&&id===draftId){button.disabled=!aiAvailable;updateEmailActions();}}
  }
  function saveDraft(){
    const lead=find(draftId);if(!lead)return;
    lead.draft=clean($('mk-draft-output').value,6000);
    lead.draft_subject=clean($('mk-draft-subject').value,200);
    if(['New','Qualified'].includes(lead.stage))lead.stage='Drafted';
    lead.updated=new Date().toISOString();
    if(save()){render();notice('Draft saved to prospect. Nothing was sent.');$('mk-draft-dialog').close();}
  }
  async function copyDraft(){
    const value=$('mk-draft-output').value;
    if(!value){$('mk-draft-status').textContent='No text to copy.';return;}
    try{await navigator.clipboard.writeText(value);$('mk-draft-status').textContent='Copied. Send manually after review.';}
    catch{$('mk-draft-output').focus();$('mk-draft-output').select();$('mk-draft-status').textContent='Select and copy the text manually.';}
  }
  function download(name,body,contentType){
    const url=URL.createObjectURL(new Blob([body],{type:contentType})),a=elem('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  function cell(value){let s=String(value??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
  function exportCSV(){
    const columns=['name','handle','platform','followers','views','stage','email','followup','url','niche','notes','source_url','source_title','source_excerpt','discovered_at'];
    const csv=[columns.join(','),...data.leads.map(x=>columns.map(f=>cell(x[f])).join(','))].join('\r\n');
    download('marketing-prospects.csv','\ufeff'+csv,'text/csv;charset=utf-8');
  }
  function parseCSV(raw){
    const rows=[];let row=[],current='',inQuotes=false;
    for(let i=0;i<raw.length;i++){
      const c=raw[i];
      if(c==='"'){if(inQuotes&&raw[i+1]==='"'){current+='"';i++;}else inQuotes=!inQuotes;}
      else if(c===','&&!inQuotes){row.push(current);current='';}
      else if((c==='\n'||c==='\r')&&!inQuotes){if(c==='\r'&&raw[i+1]==='\n')i++;row.push(current);if(row.some(s=>s.trim()))rows.push(row);row=[];current='';}
      else current+=c;
    }
    row.push(current);if(row.some(s=>s.trim()))rows.push(row);
    return rows;
  }
  function importCSV(raw){
    const rows=parseCSV(raw.replace(/^\ufeff/,''));if(rows.length<2)throw Error('CSV must have a header and at least one creator.');
    const headers=rows.shift().map(s=>s.trim().toLowerCase().replace(/[^a-z0-9]/g,''));
    const aliases={name:['name','creator','creatorname','full name','account'].map(s=>s.replace(/[^a-z0-9]/g,'')),handle:['handle','username','instagram','ig','instagramhandle'],platform:['platform','primaryplatform','channel'],followers:['followers','followercount','subscribers','audience'],views:['views','averageviews','avgviews','medianviews'],email:['email','businessemail','contactemail'],url:['url','profile','profileurl','contacturl','link'],niche:['niche','category','audienceniche'],notes:['notes','researchnotes','qualificationnotes'],stage:['stage','status'],followup:['followup','nextfollowup'],source_url:['sourceurl'],source_title:['sourcetitle'],source_excerpt:['sourceexcerpt'],discovered_at:['discoveredat']};
    const ix=Object.fromEntries(Object.entries(aliases).map(([f,a])=>[f,headers.findIndex(h=>a.includes(h))]));
    if(ix.name===-1&&ix.handle===-1)throw Error('CSV needs a Name/Creator or Handle column.');
    let added=0;
    for(const row of rows.slice(0,5000)){
      const v={};
      for(const [f,index] of Object.entries(ix))v[f]=index>=0?row[index]||'':'';
      if(!v.name&&!v.handle)continue;
      v.name=v.name||v.handle;
      if(v.followup&&!/^\d{4}-\d{2}-\d{2}$/.test(v.followup))v.followup='';
      if(!v.platform) v.platform='Instagram';
      const candidate=normalize(v);
      const already=data.leads.some(x=>(candidate.handle&&x.handle.toLowerCase()===candidate.handle.toLowerCase())||(candidate.url&&x.url===candidate.url));
      if(!already){data.leads.push(candidate);added++;}
    }
    if(!save())return;render();notice('Imported '+added+' new prospects. Existing matching handles/URLs were skipped.');
  }
  async function fileText(file){if(!file||file.size>5_000_000)throw Error('Choose a file smaller than 5 MB.');return file.text();}

  function renderInstagram(){
    const connected=instagram?.connected===true,configured=instagram?.credentials_configured===true;
    $('mk-ig-connection-badge').textContent=connected?'Connected: @'+(instagram.username||'Instagram'):'Not connected';
    $('mk-ig-settings-status').textContent=connected?'@'+(instagram.username||'Instagram'):'Not connected';
    $('mk-ig-conversation-status').textContent=connected?'Connected: @'+(instagram.username||'Instagram'):'Not connected';
    $('mk-ig-status').textContent=connected?
      '@'+(instagram.username||'Instagram')+(instagram.webhook_subscribed?' · Webhook subscribed':' · Webhook subscription pending'):
      'Connect an Instagram professional account to see messages';
    $('mk-ig-setup-state').textContent=configured?
      'Meta OAuth app credentials detected. Connect your professional account; verify the webhook callback and permissions in Meta Developer Dashboard.':
      'Meta app credentials not yet configured. Add INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET in Vercel Production. Set INSTAGRAM_APP_SECRET and INSTAGRAM_WEBHOOK_VERIFY_TOKEN as Supabase Edge Function secrets for webhook verification. Then open Connect Instagram.';
    $('mk-ig-connect').disabled=!configured;
    $('mk-ig-sync').disabled=!connected;
    $('mk-ig-disconnect').disabled=!connected;
    $('mk-ig-callback').textContent=instagram.callback_url||'Registered URL unavailable';
    $('mk-ig-webhook').textContent=instagram.webhook_url||'https://mqtitxfsdphqbsxhwdma.supabase.co/functions/v1/alta-instagram-webhook';
    const select=$('mk-ig-thread'),prior=select.value;
    const participants=[...new Set(igMessages.map(x=>x.participant_id).filter(Boolean))];
    select.replaceChildren();
    if(!connected)select.append(new Option('Connect Instagram first',''));
    else if(!participants.length)select.append(new Option('No synced conversations yet',''));
    else for(const id of participants)select.append(new Option(participantLabel(id),id));
    if(prior&&participants.includes(prior))select.value=prior;
    const id=select.value;
    const events=igMessages.filter(x=>x.participant_id===id).sort((a,b)=>new Date(a.message_at)-new Date(b.message_at));
    const root=$('mk-ig-messages');root.replaceChildren();
    if(!events.length)root.append(elem('p','No conversation selected. Sync the Instagram inbox or wait for a new incoming DM.','mk-muted'));
    for(const item of events){
      const el=elem('article',undefined,'mk-entry'),
        title=elem('strong',item.direction==='incoming'?participantLabel(item.participant_id):'Molecule Dept.'),
        date=elem('small',new Date(item.message_at).toLocaleString()),
        body=elem('p',item.body||'[Media message]'),
        id=item.provider_message_id,
        attachments=igMedia[id]||[],
        placeholder=!item.body||/^\[Media (attachment|message)\]$/i.test(item.body),
        hasAttachment=Boolean(item.attachments?.length)||placeholder;
      if(attachments.length&&placeholder)body.textContent='';
      else if(placeholder)body.textContent=igMediaStatus[id]&&igMediaStatus[id]!=='available'?
        'Attachment preview unavailable from Meta ('+igMediaStatus[id]+').' : 'Loading attachment…';
      el.append(title,date,body);
      const retry=()=>{
        igMediaChecked.delete(id);delete igMedia[id];delete igMediaStatus[id];renderInstagram();
      };
      for(const media of attachments){
        try{
          const u=new URL(media.url);
          if(u.protocol!=='https:'||u.username||u.password)continue;
          if(media.type==='image'){
            const link=document.createElement('a');link.href=u.href;link.target='_blank';link.rel='noopener noreferrer';
            const img=document.createElement('img');img.src=/^data:image\/(?:jpeg|png|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(media.data_url||'')?media.data_url:u.href;
            img.alt='Instagram image attachment';img.loading='lazy';img.referrerPolicy='no-referrer';img.className='mk-ig-media-image';
            img.addEventListener('error',()=>{link.replaceChildren(elem('span','Preview unavailable — open attachment'));const button=elem('button','Retry preview','mk-button mk-outline');button.type='button';button.addEventListener('click',retry);el.append(button);});
            link.append(img);el.append(link);
          }else if(media.type==='video'||media.type==='audio'){
            const player=document.createElement(media.type);player.src=u.href;player.controls=true;player.preload='metadata';player.className='mk-ig-media-player';el.append(player);
            const link=elem('a','Open attachment in a new tab');link.href=u.href;link.target='_blank';link.rel='noopener noreferrer';el.append(link);
          }else{
            const link=document.createElement('a');link.href=u.href;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open Instagram attachment';el.append(link);
          }
        }catch{}
      }
      if(hasAttachment&&!attachments.length&&igMediaChecked.has(id)){
        const button=elem('button','Retry attachment','mk-button mk-outline');button.type='button';button.addEventListener('click',retry);el.append(button);
      }
      root.append(el);
    }
    const latest=events.filter(x=>x.direction==='incoming').at(-1);
    const canReply=connected&&Boolean(latest)&&Date.now()-Date.parse(latest.message_at)<24*3600000;
    $('mk-ig-reply').disabled=!canReply;
    $('mk-ig-send').disabled=!canReply;
    $('mk-ig-draft').disabled=!canReply||!aiAvailable;
    $('mk-ig-reply').placeholder=canReply?'Write a manual reply…':'Reply available only during the standard messaging window after an inbound DM';
    if(connected)void loadSelectedMedia(events);
  }
  async function loadSelectedMedia(events){
    if(igMediaLoading)return;
    const candidates=events.filter(m=>(Boolean(m.attachments?.length)||!m.body||/^\[Media (attachment|message)\]$/i.test(m.body||''))&&!igMedia[m.provider_message_id]?.length&&!igMediaChecked.has(m.provider_message_id)).slice(-12).reverse();
    if(!candidates.length)return;
    igMediaLoading=true;
    const selected=$('mk-ig-thread').value;
    try{
      for(const item of candidates){
        igMediaChecked.add(item.provider_message_id);
        try{
          const result=await endpoint({action:'instagram_media',message_id:item.provider_message_id});
          igMediaStatus[item.provider_message_id]=result.status||'unavailable';
          if(Array.isArray(result.media)&&result.media.length)igMedia[item.provider_message_id]=result.media;
        }catch(err){igMediaStatus[item.provider_message_id]='lookup_failed';notice('Instagram media lookup: '+err.message,true);}
      }
    }finally{
      igMediaLoading=false;
      if($('mk-ig-thread').value===selected)renderInstagram();
    }
  }
  async function refreshInstagram(sync=false){
    try{
      $('mk-ig-status').textContent=sync?'Syncing recent Instagram conversations…':'Refreshing account status…';
      if(sync){
        const result=await endpoint({action:'instagram_sync'});
        rememberIgProfiles(result.participant_profiles);
        igMedia={};igMediaStatus={};
        igMediaChecked.clear();
        const mediaStatus=result.media_diagnostics;
        if(mediaStatus?.unavailable)notice('Instagram media: '+mediaStatus.resolved+' attachments resolved; '+mediaStatus.unavailable+' unavailable from Meta. Older media may have expired.',true);
        const lookup=result.profile_lookup;
        if(lookup&&lookup.unresolved)notice('Instagram usernames: '+lookup.resolved+' resolved, '+lookup.unresolved+' unavailable. Lookup HTTP status counts: '+JSON.stringify(lookup.failures||{}),true);
      }
      const status=await endpoint();
      instagram=status.instagram||{connected:false};
      igMessages=Array.isArray(status.instagram_messages)?status.instagram_messages:[];
      renderInstagram();if(!sync)notice('Instagram account and messages refreshed.');
    }catch(err){notice(err.message,true);renderInstagram();}
  }

  async function loadMobileFunnel(){
    const status=$('mk-mobile-status'), table=$('mk-mobile-results'), rows=$('mk-mobile-rows');
    if(!status||!table||!rows)return;
    const epoch=workspaceEpoch;
    status.textContent='Loading checkout activity…';table.hidden=true;rows.replaceChildren();
    const groups=[['iphone_safari','iPhone Safari'],['android_chrome','Android Chrome'],
      ['instagram_in_app','Instagram in-app'],['facebook_in_app','Facebook in-app'],
      ['other_in_app','Other in-app / webview'],['other_mobile','Other mobile / tablet'],['desktop_browser','Desktop browser']];
    try{
      const result=await endpoint(undefined,'/api/customer-config?mobile_funnel=report');
      if(epoch!==workspaceEpoch)return;
      if(!Array.isArray(result.rows))throw Error('Checkout activity report unavailable.');
      let incomplete=false,hasCounts=false;
      for(const [browser,label] of groups){
        const count=result.rows.find(row=>row.browser===browser);
        if(!count)incomplete=true;
        else if(Number(count.carts)||Number(count.checkouts)||Number(count.paid))hasCounts=true;
        const row=elem('tr'), name=elem('th',label);
        name.scope='row';row.append(name);
        for(const field of ['carts','checkouts','paid'])row.append(elem('td',count?fmt(count[field]):'—'));
        rows.append(row);
      }
      table.hidden=false;status.textContent=incomplete?'Some browser groups are not available yet; their counts show —.':hasCounts?'':'No recorded checkout activity in this period.';
    }catch(err){if(epoch===workspaceEpoch)status.textContent=err.message;}
  }

  function switchPanel(name){
    $('mk-section-select').value=name;
    $('mk-pipeline-overview').hidden=name!=='pipeline';
    for(const panel of ['outreach','assistant','visibility','pipeline','conversations','email','instagram','insights','settings'])$('mk-panel-'+panel).hidden=panel!==name;
    if(name==='outreach')outreach?.open();
    if(name==='assistant')assistant?.open();
    if(name==='visibility')visibility?.render();
    if(name==='insights')void loadMobileFunnel();
    if(name==='email'&&!emailThreads.length)void loadEmailInbox();
  }

  const outreach=window.MoleculeOutreach?.mount({$,elem,clean,fmt,uid,today,safeURL,normalize,notice,endpoint,flush,save,render,find,edit,switchPanel,openEmailThread,mailRequest,emailAddress,sourceLink,displayTime,
    discoveredMatch,draftReply:draftEmailReply,data:()=>data,engine:()=>engine,mailbox:()=>mailbox,epoch:()=>workspaceEpoch,thread:()=>emailThread});
  const assistant=window.MoleculeAssistant?.mount({$,elem,clean,fmt,uid,endpoint,flush,save,data:()=>data,engine:()=>engine,epoch:()=>workspaceEpoch});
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
  $('mk-discovery-form').addEventListener('submit',discoverLeads);
  $('mk-refresh-connections').addEventListener('click',()=>void refreshConnections());
  $('mk-email-refresh').addEventListener('click',()=>void loadEmailInbox());
  $('mk-email-draft').addEventListener('click',()=>void draftEmailReply());
  $('mk-email-send').addEventListener('click',()=>void sendEmailReply());
  $('mk-send-email').addEventListener('click',()=>void sendDraftEmail());
  for(const id of ['mk-draft-recipient','mk-draft-subject','mk-draft-output','mk-email-reply-to','mk-email-reply-subject','mk-email-reply'])$(id).addEventListener('input',updateEmailActions);
  $('mk-draft-recipient').addEventListener('input',()=>{const lead=find(draftId);if(lead)renderDraftEvidence({...lead,email:$('mk-draft-recipient').value,contact_verified:lead.contact_verified&&lead.email.toLowerCase()===$('mk-draft-recipient').value.trim().toLowerCase()});});
  $('mk-add-button').addEventListener('click',()=>edit());
  $('mk-lead-form').addEventListener('submit',saveLead);
  $('mk-editor-close').addEventListener('click',()=>$('mk-editor').close());
  $('mk-delete').addEventListener('click',()=>{
    const id=$('mk-id').value,lead=find(id);
    if(lead&&confirm('Delete '+lead.name+' and related notes? This cannot be undone.')){
      data.leads=data.leads.filter(x=>x.id!==id);
      data.messages=data.messages.filter(x=>x.lead_id!==id);
      if(save()){render();$('mk-editor').close();notice('Prospect deleted.');}
    }
  });
  filterToggle.addEventListener('click', () => {
    prospectFilters.hidden = !prospectFilters.hidden;
    filterToggle.setAttribute('aria-expanded', String(!prospectFilters.hidden));
  });
  for(const id of ['mk-search','mk-filter','mk-sort'])$(id).addEventListener(id==='mk-search'?'input':'change',renderLeads);
  $('mk-conversation-select').addEventListener('change',()=>{selected=$('mk-conversation-select').value;renderConversations();});
  $('mk-message-form').addEventListener('submit',e=>{
    e.preventDefault();const lead_id=$('mk-conversation-select').value,text=clean($('mk-message-text').value,4000);
    if(!lead_id||!text)return;
    data.messages.push({id:uid(),lead_id,type:$('mk-message-type').value,text,at:new Date().toISOString()});
    const lead=find(lead_id);
    if(lead&&$('mk-message-type').value==='inbound'&&!['Partner','Negotiating'].includes(lead.stage))lead.stage='Replied';
    if(lead&&$('mk-message-type').value==='outbound'&&['New','Qualified','Drafted'].includes(lead.stage))lead.stage='Contacted';
    if(lead)lead.updated=new Date().toISOString();
    if(save()){$('mk-message-text').value='';render();notice('Conversation event recorded manually.');}
  });
  $('mk-draft-close').addEventListener('click',()=>$('mk-draft-dialog').close());
  $('mk-draft-form').addEventListener('submit',generate);
  $('mk-template').addEventListener('click',manualTemplate);
  $('mk-copy').addEventListener('click',copyDraft);
  $('mk-mark-drafted').addEventListener('click',saveDraft);
  $('mk-learn-voice').addEventListener('click',async event=>{
    const button=event.currentTarget,status=$('mk-voice-status');button.disabled=true;status.textContent='Reading your past replies…';
    try{const result=await endpoint({action:'affiliate_voice'});$('mk-style').value=clean(result.style,2000);status.textContent='Learned from '+fmt(result.samples)+' of your messages. Read it, change what you like, then save.';}
    catch(error){status.textContent=error.message;}
    finally{button.disabled=false;}
  });
  $('mk-save-settings').addEventListener('click',()=>{data.style=clean($('mk-style').value,2000);if(save())notice('Brand voice saved for future drafting.');});
  $('mk-export-csv').addEventListener('click',exportCSV);
  $('mk-export-json').addEventListener('click',()=>download('marketing-backup.json',JSON.stringify(data,null,2),'application/json'));
  $('mk-import-button').addEventListener('click',()=>$('mk-import-csv').click());
  $('mk-import-csv').addEventListener('change',async e=>{
    try{importCSV(await fileText(e.target.files?.[0]));}catch(err){notice(err.message,true);}finally{e.target.value='';}
  });
  $('mk-import-json').addEventListener('change',async e=>{
    try{
      const raw=JSON.parse(await fileText(e.target.files?.[0]));
      if(!Array.isArray(raw.leads))throw Error('Backup must contain a leads array.');
      if(!confirm('Restore this backup? It will replace all browser-local marketing data.'))return;
      data={leads:raw.leads.slice(0,5000).map(normalize),messages:Array.isArray(raw.messages)?raw.messages.slice(-10000):[],style:clean(raw.style,2000)||original.style,...(raw.outreach&&typeof raw.outreach==='object'?{outreach:raw.outreach}:{})};
      if(save()){render();notice('Backup restored.');}
    }catch(err){notice(err.message,true);}finally{e.target.value='';}
  });

  $('mk-ig-thread').addEventListener('change',renderInstagram);
  $('mk-ig-connect').addEventListener('click',async()=>{
    try{
      const result=await endpoint({action:'instagram_connect'});
      if(result.authorization_url)location.assign(result.authorization_url);
    }catch(err){notice(err.message,true);}
  });
  $('mk-ig-sync').addEventListener('click',()=>refreshInstagram(true));
  $('mk-ig-disconnect').addEventListener('click',async()=>{
    if(!confirm('Disconnect this Instagram account and delete its stored inbox history?'))return;
    try{await endpoint({action:'instagram_disconnect'});await refreshInstagram();notice('Instagram disconnected.');}catch(err){notice(err.message,true);}
  });
  $('mk-ig-draft').addEventListener('click',async()=>{
    const id=$('mk-ig-thread').value,button=$('mk-ig-draft'),status=$('mk-ig-draft-status');if(!id||button.disabled)return;
    const events=igMessages.filter(x=>x.participant_id===id).sort((a,b)=>new Date(a.message_at)-new Date(b.message_at)).slice(-10);
    const context=events.map(item=>(item.direction==='incoming'?'Them: ':'Us: ')+clean(item.body,500)).join('\n').slice(-5800);
    button.disabled=true;status.textContent='Writing a reply from this conversation…';
    try{
      const result=await endpoint({action:'affiliate_write',step:'reply',channel:'dm',name:participantLabel(id),platform:'Instagram',context,style:data.style,settings:data.outreach});
      if($('mk-ig-thread').value!==id)return;
      $('mk-ig-reply').value=clean(result.message,1000);
      status.textContent=outreach?outreach.explain(result):'Draft ready. Nothing was sent.';
    }catch(error){status.textContent=error.message;}
    finally{button.disabled=$('mk-ig-reply').disabled||!aiAvailable;}
  });
  $('mk-ig-send').addEventListener('click',async()=>{
    const recipient_id=$('mk-ig-thread').value,message=$('mk-ig-reply').value.trim();
    if(!recipient_id||!message)return;
    if(!confirm('Send this exact reply through the connected Instagram account?'))return;
    $('mk-ig-send').disabled=true;
    try{
      await endpoint({action:'instagram_send',recipient_id,message});
      $('mk-ig-reply').value='';await refreshInstagram();notice('Instagram confirmed the reply was sent.');
    }catch(err){notice(err.message,true);renderInstagram();}
  });
})();
