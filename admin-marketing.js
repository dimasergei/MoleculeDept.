// The Marketing page: signing in, the saved list of people, the mailbox, and on top what ran today, what needs the
// owner and the two switches. The daily run on the server does the work. While it is on, this page starts none of its own.
// Each section is its own file, loaded before this one, and works on the list kept here.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const key = 'altapure_marketing_workspace_v1', unsaved = key+'_unsaved', agreed = key+'_saved';
  const stages = ['New','Qualified','Drafted','Contacted','Replied','Negotiating','Partner','Dormant'];
  const fields = ['name','handle','platform','followers','views','stage','email','followup','url','niche','notes'];
  const clean = (value,max=1000) => String(value ?? '').trim().slice(0,max);
  const today = () => new Date().toLocaleDateString('en-CA');
  const fmt = n => Number(n || 0).toLocaleString();
  const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'm-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  const safeURL = value => { try {const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:'';}catch{return '';} };
  const original = {leads:[],messages:[],style:'Direct and professional. Ask whether the creator is open to a long-term collaboration; do not imply we reviewed content we have not seen. No unverified claims.'};
  const lower=value=>String(value||'').toLowerCase();
  // The name someone goes by, however it is written: @name, or u/name on Reddit.
  const nameOf=lead=>lower(lead.handle).replace(/^(?:@|u\/)/,'');
  let data = read(), loggedIn=false;
  // What the server held when this browser last agreed with it: who was on the list, when each person was
  // last changed, and the settings.
  let base = readBase();
  let revision=0,remoteReady=false,syncTimer=null,syncRunning=false,syncQueued=false,synced=false;
  let workspaceOpening=null,workspaceEpoch=0;
  let instagram={connected:false},engine={available:false,search_available:false},mailbox={connected:false,sending_enabled:false};
  let pendingMailConfirmation=null;
  // What the daily run and the Instagram posts say about today. An older server says nothing, and then the page works by hand.
  let daily=null,feed=null,nowBusy=false,listOf='',looked=0,timer=null;const unnamed=new Set();
  const unread=()=>Boolean(daily)&&!daily.day;
  // A state that could not be read counts as on, so nothing is ever done twice.
  const automatic=()=>Boolean(daily)&&(daily.on===true||unread());

  function read(){
    try{
      const raw=JSON.parse(localStorage.getItem(key)||'null');
      if(!raw || typeof raw !== 'object')return structuredClone(original);
      return {
        leads:Array.isArray(raw.leads)?raw.leads.slice(0,5000).map(normalize):[],
        messages:Array.isArray(raw.messages)?raw.messages.slice(-10000).filter(m=>m && typeof m==='object'):[],
        style:clean(raw.style,2000)||original.style,
        ...(raw.outreach&&typeof raw.outreach==='object'?{outreach:raw.outreach}:{}),
        ...(Array.isArray(raw.posts)?{posts:raw.posts.filter(row=>row?.id)}:{})
      };
    }catch{return {leads:[],messages:[],style:original.style};}
  }
  function normalize(input){
    const v={id:clean(input.id||uid(),100),updated:clean(input.updated||new Date().toISOString(),40),created:clean(input.created||new Date().toISOString(),40)};
    for(const f of fields)v[f]=clean(input[f],f==='notes'?3000:f==='url'?1000:254);
    v.followers=Math.max(0,Math.min(1000000000,Number(v.followers)||0));
    v.views=Math.max(0,Math.min(1000000000,Number(v.views)||0));
    v.stage=stages.includes(v.stage)?v.stage:'New';
    v.platform=['Instagram','TikTok','YouTube','X','Reddit','Other'].includes(v.platform)?v.platform:'Other';
    v.url=safeURL(v.url);
    if(input.profile_url)v.profile_url=safeURL(input.profile_url);
    // People on X and Reddit were once saved as Other. Their profile says where they belong, so the rules of
    // that place hold for them and they are known when they are found again.
    const own=v.platform==='Other'||['X','Reddit'].includes(v.platform)&&!v.handle?window.MoleculeOutreach?.whose(v.profile_url||v.url):null;
    if(own){
      v.platform=own.platform;
      if(own.handle){v.handle=own.handle;v.profile_url=own.url;}
      // A name taken from the link of a community or a search is nobody’s.
      else if(nameOf(v)===lower(own.page))v.handle='';
    }
    v.draft=clean(input.draft,6000);
    v.draft_subject=clean(input.draft_subject,200);
    v.source_url=safeURL(input.source_url);
    v.source_title=clean(input.source_title,250);
    v.source_excerpt=clean(input.source_excerpt,1500);
    v.discovered_at=clean(input.discovered_at,40);
    v.contact_verified=input.contact_verified===true;
    // Affiliate outreach: fit, place in the sequence, replies and joining.
    for(const [name,max] of [['channel',10],['fit_notes',300],['risk',20],['last_sent_at',40],['reply_thread',200],['reply_snippet',500],['reply_intent',30],['reply_note',300],['replied_at',40],['joined_at',40],['partner_code',40],['stopped_by',10],['stopped_at',40],['unstopped_at',40]])if(input[name])v[name]=clean(input[name],max);
    for(const name of ['affiliate','risk_ok','do_not_contact','reply_pending','contact_confirmed','stop_unsaved'])if(input[name]===true)v[name]=true;
    if(Number.isFinite(Number(input.fit_score))&&input.fit_score!==''&&input.fit_score!=null)v.fit_score=Math.max(0,Math.min(100,Math.round(Number(input.fit_score))));
    if(Number(input.step)>0)v.step=Math.min(3,Math.floor(Number(input.step)));
    return v;
  }
  const mark=value=>{try{localStorage.setItem(unsaved,value);}catch{}};
  function readBase(){
    try{const raw=JSON.parse(localStorage.getItem(agreed)||'null');return raw&&typeof raw==='object'&&Array.isArray(raw.ids)?raw:null;}catch{return null;}
  }
  function keepBase(from){
    base={ids:from.leads.map(row=>clean(row?.id,100)),marks:Object.fromEntries(from.leads.filter(row=>row?.id&&row.updated).map(row=>[clean(row.id,100),clean(row.updated,40)])),style:from.style||original.style,...(from.outreach?{outreach:JSON.parse(JSON.stringify(from.outreach))}:{})};
    // A note that could not be written is removed. An old one would pass off old settings as new ones.
    try{localStorage.setItem(agreed,JSON.stringify(base));}catch{try{localStorage.removeItem(agreed);}catch{}}
  }
  const text=value=>JSON.stringify(value);
  // The same person in two copies, apart from the time stamps.
  const alike=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].every(name=>['updated','created'].includes(name)||text(a[name])===text(b[name]));
  // stopped_by says who put them on the list: owner, no (a plain “no”) or them (their own request). When nothing
  // says so, it counts as their own request.
  const stopFor=(lead,{stopped_by,stopped_at,stop_unsaved}={})=>{
    const at=new Date().toISOString();Object.assign(lead,{do_not_contact:true,stage:'Dormant',followup:'',stopped_at:stopped_at||at,updated:at});
    for(const name of ['reply_pending','stopped_by','stop_unsaved'])delete lead[name];
    if(stopped_by)lead.stopped_by=stopped_by;if(stop_unsaved)lead.stop_unsaved=true;
  };
  // Off the list again. The time is kept, so an older copy cannot put the mark back. It is never earlier than the
  // mark it ends, whatever the clock of this device says.
  const unstopFor=(lead,at)=>{
    const now=new Date().toISOString(),stopped=Date.parse(lead.stopped_at)||0;for(const name of ['do_not_contact','stopped_by','stopped_at','stop_unsaved','reply_intent','reply_note'])delete lead[name];
    Object.assign(lead,{unstopped_at:at||new Date(Math.max(Date.parse(now),stopped+1)).toISOString(),updated:now});
  };
  // One copy of a person takes over the do-not-contact mark of the other. An “off the list” ends only a mark that is
  // older than it, and one the owner or a plain “no” set. Their own request ends only when the other copy is the one
  // both sides last agreed on (seen): then the server had this very mark when it let them go. That speaks for the
  // mark of the other copy alone, never for the one here.
  const markFrom=(lead,other,seen=false)=>{
    const ours=row=>['owner','no'].includes(row.stopped_by),ended=(row,copy,known)=>Boolean(copy.unstopped_at)&&(known||ours(row))&&copy.unstopped_at>(row.stopped_at||!known&&row.updated||'');
    if(lead.do_not_contact&&other.do_not_contact){if(ours(other)||!ours(lead))return false;stopFor(lead,other);return true;}
    if(other.do_not_contact){if(ended(other,lead,seen))return false;stopFor(lead,other);return true;}
    if(lead.do_not_contact&&ended(lead,other,false)){unstopFor(lead,other.unstopped_at);return true;}
    return false;
  };
  // Answered since, on another device or by the daily run. A question that has its answer is not asked again. A follow-up
  // that left without knowing of it is no answer, and that leaves them at “Contacted”.
  const settled=(lead,other)=>!lead.reply_pending&&['Negotiating','Partner'].includes(lead.stage)&&String(lead.last_sent_at||'')>String(other.replied_at||'');
  // An answer that only one copy knows of goes with the copy that wins, or it would never be shown.
  const answerFor=(lead,other)=>{
    if(other.reply_pending!==true||lead.do_not_contact||!(String(other.replied_at||'')>String(lead.replied_at||'')))return false;
    if(settled(lead,other))return false;
    Object.assign(lead,{reply_pending:true,replied_at:other.replied_at,followup:'',updated:new Date().toISOString()});
    for(const name of ['reply_thread','reply_snippet'])if(other[name])lead[name]=other[name];else delete lead[name];
    if(['Contacted','Dormant'].includes(lead.stage))lead.stage='Replied';
    return true;
  };
  // The copy here wins, but the daily run wrote or answered in the meantime. That work is kept, or it would be done twice.
  const workFor=(lead,other)=>{
    if(lead.do_not_contact)return;
    if(lead.reply_pending&&settled(other,lead)){
      delete lead.reply_pending;Object.assign(lead,{last_sent_at:other.last_sent_at,draft:'',draft_subject:''});if(lead.stage==='Replied')lead.stage=other.stage;
    }
    const unsent=row=>!row.step&&!row.reply_pending&&['New','Qualified','Drafted'].includes(row.stage);
    if(unsent(lead)&&unsent(other)&&!lead.draft&&other.draft)for(const name of ['affiliate','draft','draft_subject','stage','risk','fit_score','fit_notes'])if(other[name]!==undefined)lead[name]=other[name];
  };
  // The same profile found through another page is the same person. Someone who asked us to stop must not come back as new.
  const sameProfile=(lead,other)=>Boolean(other.handle)&&other.platform!=='Other'&&lead.platform===other.platform&&nameOf(lead)===nameOf(other);
  // The same person in two records that were made apart. One address behind two profiles is an agency, not one person.
  const twins=(a,b)=>sameProfile(a,b)||!(a.handle&&b.handle&&a.platform!=='Other'&&b.platform!=='Other')&&Boolean(a.email&&lower(a.email)===lower(b.email)||a.url&&a.url===b.url||a.source_url&&a.source_url===b.source_url&&lower(a.name)===lower(b.name));
  // Two different addresses cannot be kept in one record.
  const apart=(a,b)=>Boolean(a.email&&b.email)&&lower(a.email)!==lower(b.email);
  // Make one record of two. The one that is further along speaks, the other fills what is missing, and a mark
  // or an answer from either stays.
  function absorb(into,from){
    const rank=row=>({Replied:1,Negotiating:2,Partner:3})[row.stage]||0,ahead=rank(from)-rank(into)||(from.step||0)-(into.step||0)||(from.updated>into.updated?1:-1);
    const {id,created}=into,win={...(ahead>0?from:into)},lose={...(ahead>0?into:from)};
    for(const name of Object.keys(into))delete into[name];
    Object.assign(into,win,{id,created});
    for(const name of ['handle','email','url','niche','profile_url','source_url','source_title','source_excerpt','fit_score','fit_notes','risk','partner_code','joined_at','replied_at','last_sent_at','unstopped_at'])if(!into[name]&&lose[name]){into[name]=lose[name];if(name==='email')into.contact_verified=lose.contact_verified===true;}
    if(lose.notes&&!into.notes.includes(lose.notes))into.notes=clean([into.notes,lose.notes].filter(Boolean).join('\n'),3000);
    if(!markFrom(into,lose))answerFor(into,lose);
  }
  // Someone on X or Reddit who is on the list twice, once from before those platforms had a name here, becomes
  // one. The lowest id stays, so every device keeps the same record. The answer says which ids went where.
  function joinTwins(list){
    const homes=new Map(),moved=new Map();
    for(const lead of [...list.leads].sort((a,b)=>a.id<b.id?-1:1)){
      if(!['X','Reddit'].includes(lead.platform)||!lead.handle)continue;
      const key=lead.platform+' '+nameOf(lead),same=homes.get(key)||[],home=same.find(row=>row.id!==lead.id&&!apart(row,lead));homes.set(key,same);
      if(home){absorb(home,lead);moved.set(lead.id,home.id);}else same.push(lead);
    }
    for(const same of homes.values())for(const lead of same)for(const other of same)if(lead!==other)markFrom(lead,other);
    if(moved.size){list.leads=list.leads.filter(row=>!moved.has(row.id));list.messages=list.messages.map(row=>moved.has(row?.lead_id)?{...row,lead_id:moved.get(row.lead_id)}:row);}
    return moved;
  }
  // Take in the server's list without losing what only this browser has. Where both copies hold the same
  // person, the one that is further along wins, then the newer one. A do-not-contact mark from either side
  // stays, and so does an answer. People who are on screen keep their records, so an open card goes on working.
  // live: the owner is working right now, so a person they removed stays removed and their switch counts.
  function takeIn(raw,live){
    const stamps=new Map(),remote={...raw,leads:raw.leads.map(normalize)};
    for(const row of raw.leads)if(!stamps.has(clean(row.id,100)))stamps.set(clean(row.id,100),clean(row.updated,40));
    // Both sides are put in order first, so the same person has the same id on both.
    const there=joinTwins(remote),local=joinTwins(data);for(const id of there.values())stamps.set(id,remote.leads.find(row=>row.id===id).updated);
    const known=new Set(base?.ids||[]),mine=new Map(data.leads.map(row=>[row.id,row])),gone=new Set(),taken=new Set(),leads=[],kept={people:0,messages:0,changes:0,posts:0,settings:false};
    for(const next of remote.leads){
      const own=mine.get(next.id);mine.delete(next.id);
      // The same person twice in the saved list counts once.
      if(taken.has(next.id))continue;taken.add(next.id);
      if(!own){
        // Removed here a moment ago. Someone who asked us to stop stays, or the next search would find them again.
        if(live&&known.has(next.id)&&!next.do_not_contact&&!local.has(next.id)){gone.add(next.id);kept.changes++;}else leads.push(next);
        continue;
      }
      // Someone this browser has not changed since then simply takes the server's record, whatever the clocks say.
      const mark=base?.marks?.[next.id],untouched=Boolean(mark)&&own.updated===mark;
      const ahead=!untouched&&((own.step||0)!==(next.step||0)?(own.step||0)>(next.step||0):own.updated>stamps.get(next.id));
      if(ahead){if(!alike(own,next))kept.changes++;if(!markFrom(own,next,Boolean(mark)&&stamps.get(next.id)===mark)&&!answerFor(own,next))workFor(own,next);}
      else{
        const was={...own};
        for(const name of Object.keys(own))delete own[name];
        Object.assign(own,next);if(markFrom(own,was,untouched)||answerFor(own,was))kept.changes++;
      }
      leads.push(own);
    }
    for(const own of mine.values()){
      // The server had them and no longer does: removed on another device.
      if(known.has(own.id)&&!own.do_not_contact&&!there.has(own.id)){gone.add(own.id);continue;}
      // Found on two devices. The same name on another platform is someone else, and both stay.
      const twin=leads.find(row=>twins(row,own));
      if(twin&&!apart(twin,own)){const was={...twin};absorb(twin,own);data.messages=data.messages.map(row=>row?.lead_id===own.id?{...row,lead_id:twin.id}:row);if(!alike(was,twin))kept.changes++;continue;}
      if(twin){markFrom(own,twin);if(markFrom(twin,own))kept.changes++;}
      leads.push(own);kept.people++;
    }
    const seen=new Set(remote.messages.map(row=>row?.id).filter(Boolean)),extra=data.messages.filter(row=>row&&row.id&&!seen.has(row.id)&&!gone.has(row.lead_id));
    kept.messages=extra.length;
    data.leads=leads.slice(0,5000);data.messages=[...remote.messages.filter(row=>!gone.has(row?.lead_id)),...extra].slice(-10000);
    // Settings: a rule goes with this browser only when it was changed here since the two last agreed.
    const before=base?.outreach||{},here=data.outreach||{},rules={...(remote.outreach||{})};
    if(base)for(const name of new Set([...Object.keys(here),...Object.keys(before)])){
      // A copy from an earlier visit never turns the assistant on or off. And where nothing says what a rule
      // was before, the server's value stands: the one here may be no more than the usual starting value.
      if(name==='autopilot'&&!live||text(here[name])===text(before[name])||!(name in before)&&name in rules)continue;
      if(text(here[name])!==text(rules[name]))kept.settings=true;
      if(here[name]===undefined)delete rules[name];else rules[name]=here[name];
    }
    if(remote.outreach||Object.keys(rules).length)data.outreach=rules;else delete data.outreach;
    const style=remote.style||original.style;
    if(!base||data.style===base.style)data.style=style;else if(data.style!==style)kept.settings=true;
    // Posts from both copies stay, the newer text of the same one wins, and the last 20 are kept.
    const theirs=Array.isArray(remote.posts)?remote.posts:[],written=new Map(theirs.map(row=>[row.id,row]));
    for(const row of data.posts||[])if(!written.has(row.id)||String(row.updated)>String(written.get(row.id).updated))written.set(row.id,row);
    const posts=[...written.values()].sort((x,y)=>String(y.at).localeCompare(String(x.at))).slice(0,20);
    kept.posts=posts.filter(row=>!theirs.includes(row)).length;
    if(posts.length)data.posts=posts;else delete data.posts;
    return kept;
  }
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
      let clashes=0;
      while(syncQueued){
        syncQueued=false;
        const snapshot=JSON.parse(JSON.stringify(data));
        let reply;
        try{reply=await endpoint({action:'save_workspace',revision,payload:snapshot});}
        catch(err){
          // Another device saved first. Take in what it changed, keep what changed here, and save again.
          if(err.status!==409||++clashes>3)throw err;
          const ticket=workspaceEpoch,now=await endpoint(),remote=now.workspace;
          if(ticket!==workspaceEpoch||!remote||!Array.isArray(remote.leads)||!Array.isArray(remote.messages))throw err;
          takeIn(remote,true);keepBase(remote);revision=Number(now.revision)||0;
          try{localStorage.setItem(key,JSON.stringify(data));}catch{}
          syncQueued=true;render();continue;
        }
        revision=reply.revision;keepBase(snapshot);
        if(!syncQueued){synced=true;mark('no');$('mk-sync-status').textContent='Saved';}
      }
    }catch(err){
      $('mk-sync-status').textContent='Not saved';
      notice((err.status===409?'Another device keeps saving this list, so your changes are not saved yet.':err.message)+' This browser still has your changes. Do not clear it until they are saved.',true);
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
    return data.leads.find(lead=>sameProfile(lead,candidate)||(candidate.email&&lead.email.toLowerCase()===candidate.email.toLowerCase())||(candidate.url&&lead.url===candidate.url)||(candidate.source_url&&lead.source_url===candidate.source_url&&lead.name.toLowerCase()===candidate.name.toLowerCase()));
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
    if(result.pending===true){showMailConfirmation(result,onResult,statusElement,epoch,/_send$/.test(body.action));return;}
    if(result.cancelled===true){outreach?.cancelled(body.request_id);statusElement.textContent='Cancelled. Nothing was sent.';return;}
    await onResult(result);
  }
  function showMailConfirmation(result,onResult,statusElement,epoch,sends){
    let dialog=$('mk-mail-confirmation');
    if(!dialog){dialog=elem('dialog',undefined,'mk-dialog');dialog.id='mk-mail-confirmation';dialog.setAttribute('aria-labelledby','mk-mail-confirmation-title');document.body.append(dialog);}
    dialog.replaceChildren();
    const form=elem('form'),head=elem('div',undefined,'mk-dialog-head');
    const title=elem('h2','Google asks you');title.id='mk-mail-confirmation-title';head.append(title);form.append(head);
    const supplied=result.provider_confirmation||{},forms=Array.isArray(supplied.forms)?supplied.forms:[];
    const provider=clean(supplied.provider,100),account=clean(supplied.account,254);
    form.append(elem('p',(provider?provider+': ':'')+(account?'the mailbox '+account+' ':'your mailbox ')+'waits for your answer. Nothing goes on until you choose. The choices below are Google’s own, and nothing is chosen for you.','mk-muted'));
    const selections=[];let supported=forms.length>0,always=[];
    for(const item of forms){
      const group=elem('section');if(item.message)group.append(elem('p',clean(item.message,6000)));
      const schema=item.schema||{},required=Array.isArray(schema.required)?schema.required:[],properties=schema.properties||{};
      if(!item.id||!required.length)supported=false;
      for(const field of required){
        const definition=properties[field]||{},choices=Array.isArray(definition.enum)?definition.enum:[];
        if(!choices.length){supported=false;continue;}
        const box=elem('fieldset',undefined,'mk-choices');box.append(elem('legend',definition.title||field));
        const options=choices.map((choice,index)=>{
          const label=elem('label',undefined,'mk-choice'),input=elem('input'),name=String(definition.enumNames?.[index]??choice);
          Object.assign(input,{type:'radio',required:true,name:'mk-choice-'+selections.length,value:String(index)});
          if(/ALWAYS/i.test(String(choice))&&!/DENY/i.test(String(choice)))always.push([String(choice),name]);
          label.append(input,elem('span',name));box.append(label);return input;
        });
        group.append(box);selections.push({formId:item.id,field,choices,options});
      }
      form.append(group);
    }
    // Of several, the one for this one kind of request is meant.
    const lasting=always.find(([choice])=>choice==='ALLOW_TOOL_ALWAYS')||always[0];
    if(lasting)form.append(elem('p','“'+lasting[1]+'” covers all later '+(sends?'sends':'requests of this kind')+' for 90 days, so Google does not ask each time.','mk-choice-note'));
    const expiresAt=result.expires_at||supplied.expires_at;
    if(expiresAt)form.append(elem('p','This question stays open until '+displayTime(expiresAt)+'.','mk-muted'));
    const status=elem('p',supported?'Choose one, then Continue.':'This page cannot display the requested confirmation. Cancel and check the mailbox connection in Studio.','mk-muted');status.setAttribute('role','status');form.append(status);
    const actions=elem('div',undefined,'mk-dialog-actions'),cancel=elem('button','Cancel request','mk-button mk-outline'),submit=elem('button','Continue','mk-button');
    cancel.type='button';submit.type='submit';submit.disabled=!supported;actions.append(cancel,submit);form.append(actions);dialog.append(form);
    const request={request_id:result.request_id,epoch,forms,onResult,statusElement};pendingMailConfirmation=request;
    let failed='';
    const respond=async cancelled=>{
      if(pendingMailConfirmation!==request||epoch!==workspaceEpoch)return;
      // The request already ended with an error, so there is nothing left to cancel. The dialog just closes.
      if(cancelled&&failed){pendingMailConfirmation=null;dialog.close();statusElement.textContent=failed;return;}
      const responses={};
      for(const item of forms)responses[item.id]=cancelled?{action:'cancel'}:{action:'accept',content:{}};
      if(!cancelled){
        for(const selection of selections){
          const picked=selection.options.find(input=>input.checked);
          if(!picked){selection.options[0].reportValidity();return;}
          responses[selection.formId].content[selection.field]=selection.choices[Number(picked.value)];
        }
      }
      submit.disabled=true;cancel.disabled=true;status.textContent=cancelled?'Cancelling the mailbox request…':'Submitting your response to the mailbox provider…';
      try{
        const reply=await endpoint({action:'email_confirm',request_id:request.request_id,responses});
        if(epoch!==workspaceEpoch)return;
        if(cancelled&&reply.cancelled!==true)throw Error('The mailbox did not confirm cancellation. Check the request status before trying again.');
        pendingMailConfirmation=null;dialog.close();
        if(reply.cancelled===true){outreach?.cancelled(request.request_id);statusElement.textContent='Cancelled. Nothing was sent.';return;}
        if(reply.pending===true){showMailConfirmation(reply,onResult,statusElement,epoch,sends);return;}
        await onResult(reply);
      }catch(error){
        if(epoch!==workspaceEpoch)return;
        // Once the dialog has closed, the reason belongs on the page.
        (dialog.open?status:statusElement).textContent=error.message;submit.disabled=!supported;cancel.disabled=false;
        failed=error.message;cancel.textContent='Close';
      }
    };
    form.addEventListener('submit',event=>{event.preventDefault();void respond(false);});
    cancel.addEventListener('click',()=>void respond(true));
    dialog.oncancel=event=>{event.preventDefault();void respond(true);};
    statusElement.textContent='Google is waiting for your answer.';
    if(!dialog.open)dialog.showModal();
  }
  async function endpoint(body){
    const opt={method:body?'POST':'GET',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{}};
    if(body)opt.body=JSON.stringify(body);
    const r=await window.PureAdminAuth.fetch('/api/customer-config?marketing=admin',opt);
    const payload=await r.json().catch(()=>({error:'Unable to read server response.'}));
    if(!window.PureAdminAuth.authenticated){showLogin('Sign in to continue.');throw Error('Sign in to continue.');}
    if(!r.ok)throw Object.assign(Error(payload.error||'Marketing endpoint unavailable.'),{status:r.status});
    return payload;
  }
  function showApp(){loggedIn=true;$('mk-login').hidden=true;$('mk-app').hidden=false;render();notice('');}
  function showLogin(message){
    loggedIn=false;remoteReady=false;clearTimeout(syncTimer);clearTimeout(timer);daily=feed=null;$('mk-now-needs').replaceChildren();sayNow('');workspaceEpoch++;workspaceOpening=null;pendingMailConfirmation=null;
    outreach?.reset();assistant?.reset();posts?.reset();$('mk-mail-confirmation')?.close();
    $('mk-app').hidden=true;$('mk-login').hidden=false;
    if(message){$('mk-login-error').hidden=false;$('mk-login-error').textContent=message;}
  }
  async function loadWorkspace(){
    const ticket=workspaceEpoch;
    try{
      const status=await endpoint();
      if(ticket!==workspaceEpoch||!window.PureAdminAuth.authenticated)return;
      engine=status.engine||engine;mailbox=status.email||mailbox;instagram=status.instagram||instagram;
      daily=status.daily||null;feed=status.posts_overview||null;listOf=daily?.last_run_at||'';looked=Date.now();unnamed.clear();
      outreach?.status(status.outreach);
      visibility?.status(status.outreach);
      assistant?.status(status.outreach);
      posts?.status(status.outreach);
      // Asked before anything here can save: did this browser keep work that it could not save last time?
      let pending=true;try{pending=localStorage.getItem(unsaved)!=='no';}catch{}
      const remote=status.workspace,usable=Boolean(remote&&Array.isArray(remote.leads)&&Array.isArray(remote.messages));
      // Then that work comes back, changes to people who are already on the list included. After a complete
      // save there is nothing to bring back, and a person who was removed on another device stays removed.
      const kept=usable&&pending?takeIn(remote,false):null,brought=Boolean(kept&&(kept.people||kept.messages||kept.changes||kept.posts||kept.settings));
      if(usable&&!pending)data={leads:remote.leads.map(normalize),messages:remote.messages,style:remote.style||original.style,...(remote.outreach?{outreach:remote.outreach}:{}),...(Array.isArray(remote.posts)?{posts:remote.posts}:{})};
      if(usable)keepBase(remote);
      // People saved under an older rule were put right above. That is saved too, or the assistant and the next device would not know.
      const joined=joinTwins(data),healed=joined.size>0||usable&&(data.leads.length<new Set(remote.leads.map(row=>row.id)).size||remote.leads.some(row=>{const now=find(clean(row.id,100));return now&&now.platform!==row.platform&&['X','Reddit'].includes(now.platform);}));
      revision=Number(status.revision)||0;
      remoteReady=true;synced=true;
      try{localStorage.setItem(key,JSON.stringify(data));}catch{}
      $('mk-login-error').hidden=true;$('mk-sync-status').textContent='Saved';
      if(brought||healed)save();else mark('no');
      showApp();
      if(brought)notice('Brought back what only this browser had: people '+kept.people+', messages '+kept.messages+(kept.changes?', changes to people '+kept.changes:'')+(kept.posts?', posts '+kept.posts:'')+(kept.settings?', settings':'')+'.');
      // The queue does its own checks first, as on every load. Then the section on screen opens, so signing in
      // again never leaves it empty. The email that says someone needs you links straight to the assistant,
      // and Meta sends the owner back to it after they sign in.
      outreach?.open();
      const query=new URLSearchParams(location.search),result=query.get('instagram'),linked=location.hash==='#assistant';
      if(linked||result)history.replaceState(null,'',location.pathname+(result?'':location.search));
      for(const name of folds)if(name!=='outreach'&&$('mk-panel-'+name).open)opened(name);
      if(linked||result)switchPanel('assistant');
      if(result)assistant?.connected(result,query.get('code'));
      watch();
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
    renderNow();outreach?.render();
    // New affiliates from those pages are the daily run’s work while it is on.
    $('mk-ai-recruit').hidden=automatic();
    if($('mk-panel-posts').open)posts?.render();else posts?.title();
  }

  // ---- The folded parts below ----
  const folds=['outreach','assistant','posts','rules','visibility'];
  function opened(name){
    if(name==='outreach'||name==='assistant')outreach?.render();
    if(name==='assistant')assistant?.open();
    if(name==='visibility')visibility?.render();
    if(name==='posts')posts?.render();
    // What the daily run saved since this list was read comes in when somebody looks at it.
    if(loggedIn&&automatic()&&listOf!==(daily.last_run_at||''))void reload().catch(()=>{});
  }
  function switchPanel(name){
    const panel=$('mk-panel-'+name);if(!panel.open)panel.open=true;
    if(loggedIn)opened(name);
    panel.querySelector('summary').focus();panel.scrollIntoView?.({block:'start'});
  }

  // ---- What ran today, what needs the owner, and the two switches ----
  function sayNow(text,error=false){const el=$('mk-now-status');el.textContent=text||'';el.classList.toggle('is-error',error);}
  const press=(label,action,outline=true)=>{const el=elem('button',label,'mk-button'+(outline?' mk-outline':''));el.type='button';el.disabled=nowBusy;el.addEventListener('click',action);return el;};
  const studio=label=>{const el=elem('a',label,'mk-button mk-outline');el.href='/admin-studio.html#connections';return el;};
  // “at 3:40 PM” today, and with its day on any other.
  function moment(value){
    const date=new Date(value||NaN);if(Number.isNaN(date.getTime()))return '';
    const hour=date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    return (date.toDateString()===new Date().toDateString()?'today':date.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'}))+' at '+hour;
  }
  async function now(task){
    if(nowBusy)return;const epoch=workspaceEpoch;nowBusy=true;renderNow();
    try{await task();}catch(error){if(epoch===workspaceEpoch)sayNow(error.message,true);}
    finally{nowBusy=false;if(epoch===workspaceEpoch)render();}
  }
  // Ask what happened since. The list itself is read again only when somebody looks at it, or a name is missing.
  async function look(){
    const epoch=workspaceEpoch;looked=Date.now();
    const [run,shown]=await Promise.all([endpoint({action:'daily_overview'}),endpoint({action:'posts_overview'})]);
    if(epoch!==workspaceEpoch)return;
    const other=run.from?.connected!==daily?.from?.connected;daily=run;feed=shown;
    const missing=(run.needs_you||[]).filter(row=>row.lead_id&&!find(row.lead_id)&&!unnamed.has(row.lead_id));
    if(other||missing.length||listOf!==(run.last_run_at||'')&&folds.some(name=>$('mk-panel-'+name).open)){for(const row of missing)unnamed.add(row.lead_id);await reload();}
    if(epoch===workspaceEpoch)render();
  }
  // The list from the server, with what is on screen kept. Nothing is read while a change of the owner is on its way.
  async function reload(){
    if(!remoteReady||syncRunning||syncQueued||!synced)return;
    const epoch=workspaceEpoch,from=revision,status=await endpoint(),remote=status.workspace;
    if(epoch!==workspaceEpoch)return;
    engine=status.engine||engine;mailbox=status.email||mailbox;instagram=status.instagram||instagram;daily=status.daily||daily;feed=status.posts_overview||feed;
    outreach?.status(status.outreach);posts?.status(status.outreach);
    // Saved from here in the meantime: that save has the last word, and the next round reads again.
    if(syncRunning||syncQueued||revision!==from||!remote||!Array.isArray(remote.leads)||!Array.isArray(remote.messages))return;
    takeIn(remote,true);keepBase(remote);revision=Number(status.revision)||0;listOf=daily?.last_run_at||'';
    try{localStorage.setItem(key,JSON.stringify(data));}catch{}
    render();
  }
  // Once a minute while the page is on screen, and at once when the owner comes back to it.
  function watch(){
    clearTimeout(timer);if(!daily)return;
    timer=setTimeout(async()=>{if(loggedIn&&!document.hidden&&!nowBusy)await look().catch(()=>{});if(loggedIn)watch();},60000);
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&loggedIn&&daily&&!nowBusy&&Date.now()-looked>15000)void look().catch(()=>{});});

  // Google's question about an email of the daily run, with Google's own choices.
  const question=row=>now(async()=>{
    sayNow('Opening Google’s question…');
    const pending=await endpoint({action:'email_pending',request_id:row.request_id});
    showMailConfirmation(pending,async()=>{sayNow('Your answer is with Google. The daily run goes on by itself.');await look();},$('mk-now-status'),workspaceEpoch,true);
  });
  const release=(id,name)=>now(async()=>{
    const result=await endpoint({action:'daily_approve',ids:[id]}),no=result.refused?.[0];
    if(no){sayNow(no.why,true);return;}
    sayNow('The email to '+name+(daily?.on?' goes out by itself.':' goes out once the outreach is on.'));await look();
  });
  // Everything only the owner can do. In plain words, with the button that does it.
  function needs(){
    const rows=[],add=(title,why,...actions)=>rows.push({title,why,actions}),kind=daily?.stopped?.kind||'';
    if(unread()){add('Today could not be read',daily.notes?.[0]||'Try again in a moment.',press('Try again',()=>void now(async()=>{await look();sayNow('');})));return rows;}
    if(daily?.on){
      if(kind==='mailbox')add('Connect the outreach mailbox',mailbox.connected?daily.stopped.why:mailbox.reason||daily.stopped.why,studio('Open Studio'));
      if(kind==='access')add('Let the mailbox send by itself',daily.stopped.why,studio('Open Studio'));
      if(kind==='halted')add('Sending has stopped',daily.stopped.why,press('Go on sending',()=>void now(async()=>{daily=await endpoint({action:'daily_change',on:true});sayNow('Sending goes on.');}),false));
      if(String(data.outreach?.address||'').trim().length<12)add('Enter your mailing address','The law asks for it under every first email. Without it nobody new gets an email.',press('Enter the address',()=>{switchPanel('rules');$('mk-out-address').focus();},false));
    }
    // What is about nobody on the list has a title of its own. “Done” tells the daily run that the owner has seen it.
    const seen=row=>press('Done',()=>void now(async()=>{daily=await endpoint({action:'daily_change',seen:row.id});sayNow('Taken off the list of what needs you.');}));
    const everyone=()=>press('Open the list',()=>{switchPanel('outreach');const all=$('mk-out-everyone');for(let el=all;el;el=el.parentElement)if(el.tagName==='DETAILS')el.open=true;all.querySelector('summary').focus();},false);
    for(const row of daily?.needs_you||[]){
      if(row.kind==='credit'){const go=elem('a','Add credit at RunPod','mk-button mk-outline');go.href='https://console.runpod.io/user/billing';go.target='_blank';go.rel='noopener noreferrer';add('Venice and RunPod are out',row.why,go);continue;}
      if(row.kind==='full'){add('The list of people is full',row.why,everyone());continue;}
      if(row.kind==='stranger'){add('Somebody asked us to stop',row.why,everyone(),...(row.id?[seen(row)]:[]));continue;}
      if(row.kind==='post'){add('A post on X is not confirmed',row.why,...(row.id?[seen(row)]:[]));continue;}
      const lead=row.lead_id?find(row.lead_id):null,name=clean(lead?.name,150)||(row.lead_id?'Someone on your list':'Google’s permission');
      const show=label=>press(label,()=>outreach?.show(row.lead_id)),actions=[];
      if(row.kind==='confirm'&&row.request_id)actions.push(press('Answer Google',()=>void question(row),false));
      else if(row.kind==='permission'){if(row.asks&&outreach?.nextEmail())actions.push(press('Send one email and answer Google',()=>void outreach.askGoogle(),false));}
      else if(row.kind==='held')actions.push(press('Let it go out',()=>void release(row.lead_id,name),false),show('Read it'));
      else if(lead)actions.push(show(row.kind==='answer'?'Read and answer':'Read it'));
      add(name,row.why,...actions);
    }
    // A pause that ends by itself needs nobody. This one does.
    if(feed?.on&&!feed.possible&&feed.why&&!/could not be read/.test(feed.why))add('Instagram posts are paused',feed.why,...(/Instagram assistant|Connect again/.test(feed.why)?[press('Open the Instagram assistant',()=>switchPanel('assistant'))]:[]));
    return rows;
  }
  function lastPost(line,last){
    if(!last?.at)return;
    const link=safeURL(last.url),words='Last one '+moment(last.at);line.append(' ');
    if(!link){line.append(words+'.');return;}
    const a=elem('a',words);a.href=link;a.target='_blank';a.rel='noopener noreferrer';line.append(a,'.');
  }
  function renderNow(){
    const at=document.activeElement?.closest?.('#mk-now-needs button,#mk-sender-choices button')?.textContent,known=Boolean(daily)&&!unread(),counts=daily?.counts||{},x=daily?.posting,gram=feed&&!/could not be read/.test(feed.why||'');
    const tell=(id,value)=>{const el=$(id);if(el.textContent!==value)el.textContent=value;};
    tell('mk-now-when',!daily?'':unread()?'Not known right now':!daily.on?'The outreach is off':daily.running?'Working now':daily.next_run_at?'Looks again '+moment(Math.max(Date.parse(daily.next_run_at),Date.now())):'');
    const posted=(gram?feed.today:0)+(known?x?.today||0:0),none='–';
    const numbers=[['Found',known?fmt(counts.found):none],['Written',known?fmt(counts.written):none],['Sent',known?fmt(Math.max(0,(counts.sent||0)-(counts.replied||0))):none],['Answered',known?fmt(counts.replied):none],['Joined',known?fmt(daily.joined_today):none,known&&daily.joined?fmt(daily.joined)+' in all':''],['Posts',gram||known?fmt(posted):none]];
    $('mk-now-numbers').replaceChildren(...numbers.map(([name,value,more])=>{const box=elem('div'),dd=elem('dd',value);if(more)dd.append(' ',elem('small',more));box.append(elem('dt',name),dd);return box;}));
    const rows=needs(),list=$('mk-now-needs');
    if(!rows.length)list.replaceChildren(elem('p',daily?'Nothing needs you.':'Nothing is known yet.','mk-now-none'));
    else{
      const items=rows.map(({title,why,actions})=>{
        const item=elem('li',undefined,'mk-now-need'),words=elem('div');words.append(elem('h3',title),elem('p',why));item.append(words);
        if(actions.length){const box=elem('div',undefined,'mk-out-actions');box.append(...actions);for(const el of actions)el.setAttribute('aria-label',el.textContent+': '+title);item.append(box);}
        return item;
      });
      const shown=elem('ul');shown.append(...items.slice(0,5));list.replaceChildren(shown);
      if(items.length>5){const more=elem('details',undefined,'mk-out-more'),rest=elem('ul');rest.append(...items.slice(5));more.open=list.dataset.more==='yes';more.addEventListener('toggle',()=>{list.dataset.more=more.open?'yes':'';});more.append(elem('summary',(items.length-5)+' more'),rest);list.append(more);}
    }
    const flip=(id,on,usable)=>{const el=$(id);el.setAttribute('aria-checked',String(on));el.disabled=nowBusy||!usable;};
    flip('mk-outreach-switch',known&&daily.on,known);
    tell('mk-outreach-text',!daily?'Not known yet.':unread()?'Not known right now.':daily.on?'On. It finds people, writes, sends and answers by itself.':'Off. Nobody is found, written to or answered.');
    // What is said under “Needs you” or on the switch is not said again.
    const said=new Set(rows.map(row=>row.why)),notes=known&&daily.on?(daily.notes||[]).filter(row=>!said.has(row)&&(row!==daily.stopped?.why||daily.stopped.kind==='limit')&&row!==x?.why).slice(0,3):[];
    $('mk-outreach-notes').replaceChildren(...notes.map(row=>elem('p',row)));
    const posting=Boolean(feed?.on)||known&&x?.on===true;
    flip('mk-posting-switch',posting,Boolean(daily||feed)&&(gram||known));
    tell('mk-posting-text',!daily&&!feed?'Not known yet.':posting?'On. Posts go out by themselves.':'Off. Nothing is posted.');
    const lines=[];
    if(feed){
      const line=elem('p');line.append(elem('strong','Instagram posts: '));
      if(!gram)line.append('not known right now.');
      else{
        line.append(fmt(feed.today)+' of '+fmt(feed.per_day)+' today'+(feed.stories?.today?', and '+fmt(feed.stories.today)+(feed.stories.today===1?' story':' stories'):'')+'.');
        lastPost(line,feed.last);
        if(feed.on&&feed.possible&&feed.next_at)line.append(' Next one '+moment(Math.max(Date.parse(feed.next_at),Date.now()))+'.');
        if(!feed.on)line.append(' Switched off.');else if(!feed.possible)line.append(' Paused. The reason is under “Needs you”.');else if(feed.why)line.append(' '+feed.why);
        if(feed.on&&feed.possible&&feed.stories?.why)line.append(' '+feed.stories.why);
      }
      lines.push(line);
    }
    if(known&&x){
      const line=elem('p');line.append(elem('strong',(x.also?.length?'X, '+x.also.join(', '):'X')+' posts: '),fmt(x.today)+' of '+fmt(x.per_day)+' today.');lastPost(line,x.last);
      if(!x.on)line.append(' Switched off.');else if(x.why)line.append(' '+x.why);lines.push(line);
    }
    $('mk-posting-lines').replaceChildren(...lines);
    const address=mailbox.address||daily?.from?.accepted||mailbox.account||'',ready=mailbox.connected===true,ends=daily?.permission?.ends_at,choices=!ready&&Array.isArray(mailbox.choices)?mailbox.choices:[];
    tell('mk-sender-text',!address?'No mailbox is connected.':ready?'Outreach emails leave from '+address+'.'+(ends?Date.parse(ends)>Date.now()?' Google lets it send without asking until '+new Date(ends).toLocaleDateString([],{dateStyle:'long'})+'.':' Google’s permission to send without asking has ended.':daily?' Google asks once before the first email. Choose “Always allow” there, and it covers all later sends for 90 days.':''):'Outreach emails leave from '+address+' only. It is not connected yet, so no email goes out.');
    $('mk-sender-choices').replaceChildren(...choices.map(row=>{
      const line=elem('div',undefined,'mk-out-row'),name=clean(row.name,120)||'Gmail',go=press('Send from this address',()=>{
        if(!confirm('Is “'+name+'” the connection for '+address+'? Never choose your private mailbox: its Sent folder is opened to check the address.'))return;
        void now(async()=>{sayNow('Checking the address…');await endpoint({action:'mailbox_choose',id:row.id});await reload();await look();sayNow('Outreach emails now leave from '+address+'.');});
      });
      go.setAttribute('aria-label','Send from this address: '+name);line.append(elem('p',name),go);return line;
    }),...(!ready&&daily?.stopped?.kind!=='mailbox'?[studio('Connect it in Studio')]:[]));
    if(at)[...document.querySelectorAll('#mk-now-needs button,#mk-sender-choices button')].find(el=>el.textContent===at)?.focus();
  }
  $('mk-outreach-switch').addEventListener('click',()=>void now(async()=>{
    const on=!daily.on;daily=await endpoint({action:'daily_change',on});
    sayNow(on?'The outreach is on.':'The outreach is off. An email that is leaving right now still goes out.');
  }));
  // One switch for all posts. When one of the two cannot be changed, the page says which.
  $('mk-posting-switch').addEventListener('click',()=>void now(async()=>{
    const on=$('mk-posting-switch').getAttribute('aria-checked')!=='true';
    const [x,gram]=await Promise.allSettled([endpoint({action:'daily_change',posts:on}),endpoint({action:'posts_change',on})]);
    if(x.status==='fulfilled')daily=x.value;if(gram.status==='fulfilled')feed=gram.value;
    const failed=[x.status==='rejected'&&'X: '+x.reason.message,gram.status==='rejected'&&'Instagram: '+gram.reason.message].filter(Boolean);
    sayNow(failed.length?'Not everything was changed. '+failed.join(' '):on?'Posts are on.':'Posts are off.',failed.length>0);
  }));

  const outreach=window.MoleculeOutreach?.mount({$,elem,clean,fmt,uid,today,safeURL,normalize,endpoint,flush,save,render,find,switchPanel,mailRequest,emailAddress,displayTime,
    discoveredMatch,stopFor,unstopFor,automatic,daily:()=>daily,look,opened:name=>$('mk-panel-'+name).open,samePerson:(a,b)=>sameProfile(a,b)||Boolean(a.email)&&lower(a.email)===lower(b.email),data:()=>data,engine:()=>engine,mailbox:()=>mailbox,epoch:()=>workspaceEpoch});
  const assistant=window.MoleculeAssistant?.mount({$,elem,clean,fmt,uid,endpoint,flush,save,saved:()=>base,data:()=>data,engine:()=>engine,instagram:()=>instagram,epoch:()=>workspaceEpoch});
  const visibility=window.MoleculeVisibility?.mount({$,elem,clean,fmt,safeURL,endpoint,save,switchPanel,data:()=>data,engine:()=>engine,epoch:()=>workspaceEpoch,recruit:pages=>outreach.recruit(pages)});
  const posts=window.MoleculePosts?.mount({$,elem,clean,uid,endpoint,save,automatic,daily:()=>daily,data:()=>data,engine:()=>engine,instagram:()=>instagram,epoch:()=>workspaceEpoch});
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
  for(const name of folds)$('mk-panel-'+name).addEventListener('toggle',()=>{if(loggedIn&&$('mk-panel-'+name).open)opened(name);});
})();
