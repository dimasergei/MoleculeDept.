'use strict';
const brand = require('../config/brand.json');
const {randomBytes,createHash,createCipheriv,createDecipheriv,timingSafeEqual}=require('node:crypto');
const {inventoryDb}=require('./inventory-db');
const {configuredOrigin,isAllowedOrigin}=require('./checkout-security');
const ORIGIN=brand.origin;
// Where Meta sends the owner back. Meta refuses a domain its app settings do not
// list. Instagram was last connected on November 14 and 16, when this address
// was altapurelabs.com, so that is the one Meta is known to accept. It forwards
// here with the answer intact. Once the Meta app lists moleculedept.com, set
// INSTAGRAM_CALLBACK_ORIGIN to https://www.moleculedept.com.
const ACCEPTED='https://altapurelabs.com';
const OWN_ORIGINS=[ACCEPTED,'https://www.altapurelabs.com','https://getpurelabs.com','https://www.getpurelabs.com','https://moleculedept.com','https://www.moleculedept.com'];
const callbackFor=env=>{
  const asked=typeof env?.INSTAGRAM_CALLBACK_ORIGIN==='string'?env.INSTAGRAM_CALLBACK_ORIGIN.trim().replace(/\/$/,''):'';
  return (OWN_ORIGINS.includes(asked)?asked:ACCEPTED)+'/api/instagram/callback';
};
const IG_VERSION='v27.0';
const IG_GRAPH='https://graph.facebook.com/';
const MAX_WORKSPACE_BYTES=1200000;
const safe=(v,n=1000)=>typeof v==='string'?v.slice(0,n):'';
const fail=(status,message)=>Object.assign(Error(message),{status});
const only=(result)=>{if(result.error)throw fail(503,'Marketing database is unavailable.');return result.data;};
const h=v=>createHash('sha256').update(String(v)).digest('hex');
const isId=v=>typeof v==='string'&&/^\d{5,30}$/.test(v);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const table='ap_marketing_workspaces';
const mediaHost=hostname=>['fbcdn.net','cdninstagram.com','fbsbx.com'].some(domain=>hostname===domain||hostname.endsWith('.'+domain));
function mediaItems(message){
  const items=[];
  const add=(kind,value)=>{
    if(typeof value!=='string'||value.length>4096)return;
    try{
      const u=new URL(value);
      if(u.protocol!=='https:'||u.username||u.password||items.some(item=>item.url===u.href))return;
      items.push({type:['image','video','audio'].includes(kind)?kind:'file',url:u.href});
    }catch{}
  };
  const attachments=Array.isArray(message?.attachments?.data)?message.attachments.data:
    Array.isArray(message?.attachments)?message.attachments:[];
  for(const attachment of attachments.slice(0,12)){
    const type=String(attachment?.type||'').toLowerCase();
    add('image',attachment?.image_data?.url||attachment?.image_data?.animated_gif_url||attachment?.image_data?.preview_url||attachment?.image_data?.animated_gif_preview_url);
    add('video',attachment?.video_data?.url);
    add('file',attachment?.file_url);
    add(type==='image'||type==='video'||type==='audio'?type:'file',attachment?.payload?.url||attachment?.url);
  }
  // Story links can point to a page rather than image bytes; keep them as links.
  add('file',message?.story?.link||message?.story?.url);
  return items.slice(0,12);
}
async function inlineImage(item,fetchImpl){
  if(item.type!=='image')return item;
  const url=new URL(item.url);
  if(!mediaHost(url.hostname))return item;
  const maxBytes=450000;
  try{
    const response=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(6500)});
    const mime=String(response.headers?.get?.('content-type')||'').split(';')[0].toLowerCase();
    if(!response.ok||!['image/jpeg','image/png','image/webp','image/gif','image/avif'].includes(mime)||Number(response.headers?.get?.('content-length')||0)>maxBytes)return item;
    let bytes;
    if(response.body?.getReader){
      const chunks=[];let size=0;const reader=response.body.getReader();
      while(true){
        const {value,done}=await reader.read();if(done)break;
        size+=value.byteLength;
        if(size>maxBytes){await reader.cancel();return item;}
        chunks.push(Buffer.from(value));
      }
      bytes=Buffer.concat(chunks);
    }else bytes=Buffer.from(await response.arrayBuffer());
    if(!bytes.length||bytes.length>maxBytes)return item;
    return {...item,data_url:`data:${mime};base64,${bytes.toString('base64')}`};
  }catch{return item;}
}

function origin(env){const value=configuredOrigin(env.SITE_URL||ORIGIN);if(!isAllowedOrigin(value,ORIGIN))throw fail(503,'Marketing service site configuration mismatch.');return value;}
function isConfigured(env){return /^\d{6,30}$/.test(env.INSTAGRAM_APP_ID||'')&&/^\d{6,30}$/.test(env.INSTAGRAM_CONFIG_ID||'')&&Boolean(env.INSTAGRAM_APP_SECRET);}
function cryptoKey(env){
  const source=env.INSTAGRAM_TOKEN_ENCRYPTION_KEY||env.PARTNER_BANK_ENCRYPTION_KEY||'';
  if(!/^[a-f0-9]{64}$/i.test(source))throw fail(503,'Instagram token encryption is not configured.');
  return createHash('sha256').update('AltaPure:Instagram:Token:v1').update(Buffer.from(source,'hex')).digest();
}
function encrypt(token,env){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',cryptoKey(env),iv);
  const raw=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
  return [iv.toString('hex'),cipher.getAuthTag().toString('hex'),raw.toString('hex')].join(':');
}
function decrypt(box,env){
  const [iv,tag,data]=String(box||'').split(':');
  if(!/^[a-f0-9]{24}$/i.test(iv||'')||!/^[a-f0-9]{32}$/i.test(tag||'')||!/^[a-f0-9]*$/i.test(data||''))throw fail(503,'Stored Instagram connection is invalid.');
  const d=createDecipheriv('aes-256-gcm',cryptoKey(env),Buffer.from(iv,'hex'));
  d.setAuthTag(Buffer.from(tag,'hex'));return Buffer.concat([d.update(Buffer.from(data,'hex')),d.final()]).toString('utf8');
}
function validWorkspace(p){
  if(!p||typeof p!=='object'||Array.isArray(p)||!Array.isArray(p.leads)||!Array.isArray(p.messages)||p.leads.length>5000||p.messages.length>10000)throw fail(400,'Invalid marketing workspace format.');
  if(p.leads.some(x=>!x||typeof x!=='object'||typeof x.id!=='string'||!x.id||typeof x.name!=='string'||x.name.length>150))throw fail(400,'Invalid creator record.');
  if(p.messages.some(x=>!x||typeof x!=='object'||typeof x.lead_id!=='string'||typeof x.text!=='string'||x.text.length>4000))throw fail(400,'Invalid conversation history.');
  const clone={leads:p.leads,messages:p.messages,style:safe(p.style,2000)};
  if(p.outreach!==undefined){
    if(!p.outreach||typeof p.outreach!=='object'||Array.isArray(p.outreach))throw fail(400,'Invalid outreach settings.');
    clone.outreach=require('./affiliate-outreach').settings(p.outreach);
  }
  const size=Buffer.byteLength(JSON.stringify(clone),'utf8');
  if(size>MAX_WORKSPACE_BYTES)throw fail(413,'Marketing workspace is too large. Export a backup and reduce the number of records.');
  return clone;
}
async function workspace(db){
  let row=only(await db.from(table).select('workspace_id,revision,payload,updated_at').eq('workspace_id','main').maybeSingle());
  if(!row){
    only(await db.from(table).upsert({workspace_id:'main',payload:{leads:[],messages:[],style:''}},{onConflict:'workspace_id'}));
    row=only(await db.from(table).select('workspace_id,revision,payload,updated_at').eq('workspace_id','main').single());
  }
  return row;
}
async function saveWorkspace(db,body){
  const revision=body.revision;
  if(!Number.isSafeInteger(revision)||revision<0)throw fail(400,'Supply a valid workspace revision.');
  const payload=validWorkspace(body.payload);
  const updated=only(await db.from(table).update({payload,revision:revision+1,updated_at:new Date().toISOString()}).eq('workspace_id','main').eq('revision',revision).select('revision,updated_at').maybeSingle());
  if(!updated)throw fail(409,'Workspace changed in another browser. Refresh before overwriting.');
  return {revision:updated.revision,updated_at:updated.updated_at};
}
async function account(db){
  return only(await db.from('ap_marketing_ig_auth').select('ig_user_id,username,token_expires_at,webhook_subscribed,updated_at').order('updated_at',{ascending:false}).limit(1).maybeSingle());
}
function igPublic(acc,env){
  return {connected:Boolean(acc),username:acc?.username||null,ig_user_id:acc?.ig_user_id||null,
    token_expires_at:acc?.token_expires_at||null,webhook_subscribed:acc?.webhook_subscribed===true,
    credentials_configured:isConfigured(env),webhook_url:'https://mqtitxfsdphqbsxhwdma.supabase.co/functions/v1/alta-instagram-webhook',
    callback_url:callbackFor(env),can_send: Boolean(acc&&isConfigured(env))};
}
async function messages(db,igid){
  if(!igid)return [];
  return only(await db.from('ap_marketing_ig_messages').select('id,provider_message_id,participant_id,direction,body,attachments,message_at').eq('ig_user_id',igid).order('message_at',{ascending:false}).limit(200))||[];
}
async function getStatus(db,env){
  const [state,acc]=await Promise.all([workspace(db),account(db)]);
  return {authenticated:true,ai_enabled:Boolean(env.OPENAI_API_KEY),revision:state.revision,workspace:state.payload,updated_at:state.updated_at,instagram:igPublic(acc,env),instagram_messages:await messages(db,acc?.ig_user_id)};
}
async function connectUrl(db,env){
  if(!isConfigured(env))throw fail(503,'Add INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET to the Vercel production environment first.');
  cryptoKey(env);
  origin(env);
  const token=randomBytes(32).toString('hex');
  only(await db.from('ap_marketing_ig_oauth_states').insert({state_hash:h(token),expires_at:new Date(Date.now()+10*60000).toISOString()}));
  const url=new URL('https://www.facebook.com/dialog/oauth');
  url.searchParams.set('client_id',env.INSTAGRAM_APP_ID);
  url.searchParams.set('config_id',env.INSTAGRAM_CONFIG_ID);
  url.searchParams.set('redirect_uri',callbackFor(env));
  url.searchParams.set('response_type','code');
  url.searchParams.set('display','popup');
  url.searchParams.set('override_default_response_type','true');
  url.searchParams.set('prompt','login');
  url.searchParams.set('state',token);
  // The owner needs this when Meta refuses the domain: it is what the app has to allow.
  return {authorization_url:url.toString(),callback:callbackFor(env)};
}
async function jsonFetch(url,opts,fetchImpl,timeoutMs=14000){
  const resp=await fetchImpl(url,{...opts,signal:AbortSignal.timeout(timeoutMs)});
  if(!resp.ok){
    // Meta's own code says why: 190 is an expired login, 4, 17, 32 and 613 are rate limits.
    let detail={};try{detail=(await resp.json())?.error||{};}catch{}
    const said=safe(detail.message,200);
    throw Object.assign(fail(502,'Instagram API request was not accepted (HTTP '+resp.status+').'+(said?' '+said:'')),{upstream:resp.status,meta_code:Number(detail.code)||0,meta_subcode:Number(detail.error_subcode)||0,meta_message:said});
  }
  return resp.json();
}
async function access(db,env){
  const acc=await account(db);if(!acc)throw fail(409,'Connect Instagram first.');
  const secured=only(await db.from('ap_marketing_ig_auth').select('ciphertext').eq('ig_user_id',acc.ig_user_id).single());
  return {acc,token:decrypt(secured.ciphertext,env)};
}
const graph=(token,path,fetchImpl,body)=>jsonFetch(IG_GRAPH+IG_VERSION+'/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})},fetchImpl);
// Ask Meta to report messages, and comments only when the owner uses them.
async function subscribe(igId,token,fetchImpl,comments=false){
  for(const fields of [comments&&'messages,messaging_referral,comments','messages,messaging_referral','messages'].filter(Boolean)){
    try{const sub=await jsonFetch(IG_GRAPH+IG_VERSION+'/'+igId+'/subscribed_apps',{method:'POST',body:new URLSearchParams({subscribed_fields:fields,access_token:token})},fetchImpl);if(sub.success===true)return fields.split(',');}catch{/* A missing permission rejects the whole list, so try a shorter one. */}
  }
  return [];
}
// A login lasts about 60 days. Swap it for a new one in time, so nobody has to notice.
async function renew(db,env,fetchImpl){
  const acc=await account(db),left=Date.parse(acc?.token_expires_at||'')-Date.now();
  if(!acc||!isConfigured(env)||!(left<25*86400000)||left<=0)return null;
  const {token}=await access(db,env);
  const grant=await jsonFetch(IG_GRAPH+IG_VERSION+'/oauth/access_token',{method:'POST',body:new URLSearchParams({grant_type:'fb_exchange_token',client_id:env.INSTAGRAM_APP_ID,client_secret:env.INSTAGRAM_APP_SECRET,set_token_expires_in_60_days:'true',fb_exchange_token:token})},fetchImpl);
  if(typeof grant.access_token!=='string'||!grant.access_token)throw fail(502,'Meta did not return a new login.');
  const expires=new Date(Date.now()+(Number(grant.expires_in)||60*86400)*1000).toISOString();
  only(await db.from('ap_marketing_ig_auth').update({ciphertext:encrypt(grant.access_token,env),token_expires_at:expires,updated_at:new Date().toISOString()}).eq('ig_user_id',acc.ig_user_id));
  return {token_expires_at:expires};
}
// What works right now, asked from Meta itself.
async function checkConnection(db,env,fetchImpl,{comments=false}={}){
  const {acc,token}=await access(db,env),out={username:acc.username,token_expires_at:acc.token_expires_at,login:false,reads_messages:false,subscribed:[],permissions:null};
  try{const me=await graph(token,acc.ig_user_id+'?fields=username',fetchImpl);out.login=Boolean(me.username||me.id);}catch(error){out.error=error.meta_code===190?'Instagram signed us out. Connect it again.':error.message;return out;}
  try{await graph(token,acc.ig_user_id+'/conversations?platform=instagram&fields=id&limit=1',fetchImpl);out.reads_messages=true;}catch{/* Reported as false. */}
  try{const list=await graph(token,'me/permissions',fetchImpl);if(Array.isArray(list.data))out.permissions=list.data.filter(row=>row.status==='granted').map(row=>safe(row.permission,80));}catch{/* Some logins do not list them. */}
  out.subscribed=await subscribe(acc.ig_user_id,token,fetchImpl,comments);
  const live=out.subscribed.length>0;if(live!==(acc.webhook_subscribed===true))only(await db.from('ap_marketing_ig_auth').update({webhook_subscribed:live}).eq('ig_user_id',acc.ig_user_id));
  return out;
}
const record=(db,acc,participant,id,body,context)=>db.from('ap_marketing_ig_messages').upsert({provider_message_id:String(id),ig_user_id:acc.ig_user_id,participant_id:participant,direction:'outgoing',body,context,message_at:new Date().toISOString()},{onConflict:'provider_message_id'});
async function sendFile(db,body,env,fetchImpl){
  const {acc,token}=await access(db,env),recipient=safe(body.recipient_id,40),url=new URL(body.url);
  if(!isId(recipient)||url.protocol!=='https:'||!['image','audio','video','file'].includes(body.type))throw fail(400,'Choose a file with a public https address.');
  const data=await graph(token,acc.ig_user_id+'/messages',fetchImpl,{recipient:{id:recipient},message:{attachment:{type:body.type,payload:{url:url.href}}}});
  if(!data.message_id)throw fail(502,'Instagram did not confirm the file.');
  await record(db,acc,recipient,data.message_id,'[Media attachment]',{by:'assistant',file:safe(body.name,80)});
  return {sent:true,message_id:String(data.message_id)};
}
// The one message Instagram allows after a public comment, within seven days.
async function privateReply(db,body,env,fetchImpl){
  const {acc,token}=await access(db,env),comment=safe(body.comment_id,100),message=safe(body.message,1000).trim();
  if(!/^\d{5,40}$/.test(comment)||!message)throw fail(400,'Choose a comment to answer.');
  const data=await graph(token,acc.ig_user_id+'/messages',fetchImpl,{recipient:{comment_id:comment},message:{text:message}});
  if(!data.message_id)throw fail(502,'Instagram did not confirm the message.');
  const recipient=isId(String(data.recipient_id||''))?String(data.recipient_id):safe(body.participant_id,40);
  if(isId(recipient))await record(db,acc,recipient,data.message_id,message,{by:'assistant',comment});
  return {sent:true,message_id:String(data.message_id),participant_id:recipient};
}
async function oauthCallback(req,res,deps={}){
  const env=deps.env||process.env,db=deps.db||inventoryDb(),fetchImpl=deps.fetchImpl||fetch;
  const base=origin(env);
  const loc=new URL(req.url||'',base);
  const code=loc.searchParams.get('code'),state=loc.searchParams.get('state');
  if(!code||!state||!(/^[a-f0-9]{64}$/.test(state)))return res.status(400).json({error:'Invalid Instagram authorization response.'});
  const row=only(await db.from('ap_marketing_ig_oauth_states').select('state_hash,expires_at').eq('state_hash',h(state)).maybeSingle());
  if(!row||Date.parse(row.expires_at)<Date.now())return res.status(403).json({error:'Instagram authorization expired. Restart from Marketing.'});
  only(await db.from('ap_marketing_ig_oauth_states').delete().eq('state_hash',h(state)));
  if(!isConfigured(env))return res.status(503).json({error:'Instagram OAuth credentials are not configured.'});
  try{
    const exchange=new URL(IG_GRAPH+IG_VERSION+'/oauth/access_token');
    exchange.search=new URLSearchParams({client_id:env.INSTAGRAM_APP_ID,client_secret:env.INSTAGRAM_APP_SECRET,
      redirect_uri:callbackFor(env),code}).toString();
    const grant=await jsonFetch(exchange,{method:'GET'},fetchImpl);
    if(!grant.access_token)throw fail(502,'Meta did not return an access token.');
    const token=grant.access_token;
    const assigned=new URL(IG_GRAPH+IG_VERSION+'/me/assigned_instagram_accounts');
    assigned.search=new URLSearchParams({fields:'id,username',limit:'100'}).toString();
    const accounts=await jsonFetch(assigned,{method:'GET',headers:{Authorization:'Bearer '+token}},fetchImpl);
    const selected=(Array.isArray(accounts.data)?accounts.data:[]).find(x=>String(x.id)==='17841478098427620');
    if(!selected)throw fail(403,'The authorized Meta business did not share the selected Instagram account.');
    const igId=String(selected.id);
    if(!isId(igId))throw fail(502,'Meta returned an invalid Instagram account ID.');
    const username=safe(selected.username,120)||'Instagram professional account';
    // Meta Unified Login token lifetime depends on configuration. Avoid
    // asserting a non-expiring grant; keep the existing nullable expiry column.
    const expires=Number(grant.expires_in)||60*24*3600;
    only(await db.from('ap_marketing_ig_auth').upsert({ig_user_id:igId,username,ciphertext:encrypt(token,env),token_expires_at:new Date(Date.now()+expires*1000).toISOString(),webhook_subscribed:false,updated_at:new Date().toISOString()},{onConflict:'ig_user_id'}));
    // Reporting remains unverified until permissions and app review complete.
    const subscribed=(await subscribe(igId,token,fetchImpl)).length>0;
    if(subscribed)only(await db.from('ap_marketing_ig_auth').update({webhook_subscribed:true,updated_at:new Date().toISOString()}).eq('ig_user_id',igId));
    res.setHeader('Location',base+'/admin-marketing.html?instagram='+(subscribed?'connected':'connected_webhook_pending'));
    return res.status(302).end();
  }catch(e){
    res.setHeader('Location',base+'/admin-marketing.html?instagram=connection_failed');
    return res.status(302).end();
  }
}
async function disconnect(db){
  const acc=await account(db);
  if(!acc)return {disconnected:true};
  only(await db.from('ap_marketing_ig_auth').delete().eq('ig_user_id',acc.ig_user_id));
  return {disconnected:true};
}
async function sendReply(db,body,env,fetchImpl){
  const acc=await account(db);if(!acc)throw fail(409,'Connect Instagram before replying.');
  const recipient=safe(body.recipient_id,40),message=safe(body.message,1200).trim();
  if(!isId(recipient)||!message||message.length>1000)throw fail(400,'Choose an existing conversation and a reply of at most 1,000 characters.');
  const last=only(await db.from('ap_marketing_ig_messages').select('message_at').eq('ig_user_id',acc.ig_user_id).eq('participant_id',recipient).eq('direction','incoming').order('message_at',{ascending:false}).limit(1).maybeSingle());
  if(!last||Date.now()-Date.parse(last.message_at)>24*3600000)throw fail(409,'Manual replies require a recent inbound Instagram message. This conversation is outside the standard messaging window.');
  const secured=only(await db.from('ap_marketing_ig_auth').select('ciphertext').eq('ig_user_id',acc.ig_user_id).single());
  const u=IG_GRAPH+IG_VERSION+'/'+acc.ig_user_id+'/messages';
  const data=await jsonFetch(u,{method:'POST',headers:{Authorization:'Bearer '+decrypt(secured.ciphertext,env),'Content-Type':'application/json'},body:JSON.stringify({recipient:{id:recipient},message:{text:message}})},fetchImpl);
  if(!data.message_id)throw fail(502,'Instagram did not confirm the message.');
  const kept=await record(db,acc,recipient,data.message_id,message,{by:body.by==='assistant'?'assistant':'owner'});
  // The message is out. Losing our own copy must not look like a failed send.
  if(kept.error)console.error('Instagram message sent but not recorded.');
  return {sent:true,message_id:data.message_id};
}
// With `since`, only conversations that changed after it are read again.
async function syncInbox(db,env,fetchImpl,{since}={}){
  const acc=await account(db);if(!acc)throw fail(409,'Connect Instagram first.');
  const sec=only(await db.from('ap_marketing_ig_auth').select('ciphertext').eq('ig_user_id',acc.ig_user_id).single());
  const token=decrypt(sec.ciphertext,env);
  const path=IG_GRAPH+IG_VERSION;
  const url=new URL(path+'/'+acc.ig_user_id+'/conversations');
  url.search=new URLSearchParams({platform:'instagram',fields:'id,participants,updated_time',limit:'20',access_token:token}).toString();
  const list=await jsonFetch(url,{method:'GET'},fetchImpl);
  let recorded=0;
  const media={};
  const mediaDiagnostics={found:0,resolved:0,unavailable:0};
  const collectMedia=(msg)=>{
    const id=String(msg?.id||'');
    if(!id||id.length>512)return false;
    const items=mediaItems(msg);
    if(items.length)media[id]=items;
    return items.length>0;
  };
  const profiles={};
  const addProfile=(person)=>{
    const id=String(person?.id||''),username=safe(person?.username,80).replace(/^@/,'');
    if(isId(id)&&/^[a-zA-Z0-9._]{1,30}$/.test(username))profiles[id]={username,name:safe(person?.name,120)};
  };
  let detailBudget=8;
  const after=Date.parse(since||'')-300000,changed=new Set();
  for(const conv of (list.data||[]).slice(0,20)){
    if(!conv?.id||after>0&&Date.parse(conv.updated_time)<after)continue;
    for(const p of (conv.participants?.data||[]))changed.add(String(p?.id||''));
    for(const p of (conv.participants?.data||[]))addProfile(p);
    const cu=new URL(path+'/'+encodeURIComponent(conv.id));
    cu.search=new URLSearchParams({fields:'messages{id,message,from,to,created_time,attachments{type,payload,file_url,image_data,video_data}}',access_token:token}).toString();
    let item;
    try{item=await jsonFetch(cu,{method:'GET'},fetchImpl);}
    catch{
      // The supported attachment subfields vary with the Meta endpoint and
      // app permissions. Keep the conversation when one variant is rejected.
      cu.search=new URLSearchParams({fields:'messages{id,message,from,to,created_time,attachments{file_url,image_data,video_data}}',access_token:token}).toString();
      try{item=await jsonFetch(cu,{method:'GET'},fetchImpl);}
      catch{
        cu.search=new URLSearchParams({fields:'messages{id,message,from,to,created_time}',access_token:token}).toString();
        try{item=await jsonFetch(cu,{method:'GET'},fetchImpl);}catch{continue;}
      }
    }
    let conversationDetails=0;
    for(const msg of (item.messages?.data||[]).slice(0,25)){
      if(!msg.message||msg.attachments?.data?.length){
        mediaDiagnostics.found++;
        // The conversation edge can omit attachment details. Fetch the
        // documented individual Message node using the existing app token.
        if(collectMedia(msg)){mediaDiagnostics.resolved++;}
        else if(detailBudget>0&&conversationDetails<2){
        detailBudget--;conversationDetails++;
        const detailUrl=new URL(path+'/'+encodeURIComponent(String(msg.id)));
        detailUrl.search=new URLSearchParams({fields:'id,message,attachments{file_url,image_data,video_data}',access_token:token}).toString();
        try{
          const detail=await jsonFetch(detailUrl,{method:'GET'},fetchImpl,4000);
          if(collectMedia(detail))mediaDiagnostics.resolved++;
          else mediaDiagnostics.unavailable++;
        }catch{mediaDiagnostics.unavailable++;}
        }else mediaDiagnostics.unavailable++;
      }
      addProfile(msg.from);
      for(const p of (msg.to?.data||[]))addProfile(p);
      const sender=String(msg.from?.id||''),receiver=Array.isArray(msg.to?.data)?String(msg.to.data[0]?.id||''):'';
      const incoming=sender!==acc.ig_user_id;
      const participant=incoming?sender:receiver;
      if(!msg.id||!isId(participant))continue;
      const attachments=media[String(msg.id)]||[];
      const m={provider_message_id:String(msg.id),ig_user_id:acc.ig_user_id,participant_id:participant,direction:incoming?'incoming':'outgoing',body:safe(msg.message,4000)||'[Media attachment]',message_at:msg.created_time||new Date().toISOString()};
      if(attachments.length)m.attachments=attachments;
      // When Meta omits an older attachment, do not erase metadata previously
      // saved from the signed webhook or a successful Message lookup.
      only(await db.from('ap_marketing_ig_messages').upsert(m,{onConflict:'provider_message_id',ignoreDuplicates:!attachments.length}));
      recorded++;
    }
  }
  // Resolve Instagram-scoped sender IDs through the authorized messaging API.
  // Failure for one user must not prevent the rest of the inbox from syncing.
  const recent=await messages(db,acc.ig_user_id);
  const participantIds=[...new Set(recent.map(x=>x.participant_id).filter(id=>isId(id)&&(!(after>0)||changed.has(id))))].slice(0,40);
  const failures={};
  await Promise.all(Array.from({length:Math.min(4,participantIds.length)},async(_,worker)=>{
    for(let i=worker;i<participantIds.length;i+=4){
      const id=participantIds[i];
      if(profiles[id])continue;
      const profileUrl=new URL(path+'/'+id);
      profileUrl.search=new URLSearchParams({fields:'username,name'}).toString();
      try{
        const response=await jsonFetch(profileUrl,{method:'GET',headers:{Authorization:'Bearer '+token}},fetchImpl);
        const username=safe(response.username,120).replace(/^@/,'');
        const name=safe(response.name,120);
        if(username&&/^[a-zA-Z0-9._]{1,30}$/.test(username))profiles[id]={username,name};
      }catch(e){
        const code=String(e?.message||'').match(/HTTP (\d{3})/)?.[1]||'unavailable';
        failures[code]=(failures[code]||0)+1;
      }
    }
  }));
  return {synced:true,processed:recorded,messages:recent,participant_profiles:profiles,media,media_diagnostics:mediaDiagnostics,profile_lookup:{resolved:Object.keys(profiles).length,unresolved:participantIds.filter(id=>!profiles[id]).length,failures}};
}

async function mediaForMessage(db,body,env,fetchImpl){
  const acc=await account(db);
  if(!acc)throw fail(409,'Connect Instagram first.');
  const messageId=String(body?.message_id||'');
  if(!/^[A-Za-z0-9_:-]{8,512}$/.test(messageId))throw fail(400,'Invalid Instagram message ID.');
  const existing=only(await db.from('ap_marketing_ig_messages').select('provider_message_id,body,attachments').eq('ig_user_id',acc.ig_user_id).eq('provider_message_id',messageId).maybeSingle());
  if(!existing)throw fail(403,'Message is not in the connected inbox.');
  const sec=only(await db.from('ap_marketing_ig_auth').select('ciphertext').eq('ig_user_id',acc.ig_user_id).single());
  const token=decrypt(sec.ciphertext,env);
  const url=new URL(IG_GRAPH+IG_VERSION+'/'+encodeURIComponent(messageId));
  url.search=new URLSearchParams({fields:'id,attachments{type,payload,file_url,image_data,video_data},story',access_token:token}).toString();
  let response,code='ok';
  try{
    response=await jsonFetch(url,{method:'GET'},fetchImpl,6500);
  }catch(e){
    url.search=new URLSearchParams({fields:'id,attachments{file_url,image_data,video_data}',access_token:token}).toString();
    try{response=await jsonFetch(url,{method:'GET'},fetchImpl,6500);}
    catch(error){code=String(error.message||e.message||'').match(/HTTP (\d{3})/)?.[1]||'unavailable';}
  }
  const fresh=mediaItems(response);
  if(fresh.length)only(await db.from('ap_marketing_ig_messages').update({attachments:fresh}).eq('ig_user_id',acc.ig_user_id).eq('provider_message_id',messageId));
  const media=fresh.length?fresh:(Array.isArray(existing.attachments)?existing.attachments:[]).flatMap(item=>mediaItems({attachments:[item]}));
  // Meta CDN links expire. Refresh from the Message API each time, then inline
  // small trusted images so browser privacy settings cannot block the preview.
  // Four inlined previews are bounded to under 2.4 MB of image data in JSON;
  // the remaining attachments retain their clickable URLs.
  const resolved=await Promise.all(media.slice(0,12).map((item,index)=>index<4?inlineImage(item,fetchImpl):item));
  return {message_id:messageId,media:resolved,status:fresh.length?'available':media.length?'cached_url':code==='ok'?'no_media_url':code,attachment_count:media.length};
}
module.exports={workspace,saveWorkspace,getStatus,connectUrl,oauthCallback,disconnect,sendReply,sendFile,privateReply,renew,checkConnection,syncInbox,mediaForMessage,encrypt,decrypt,validWorkspace,mediaItems};
