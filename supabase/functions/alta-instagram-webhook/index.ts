// Meta Instagram webhooks; this public endpoint requires Meta HMAC signatures on every POST.
// Set INSTAGRAM_APP_SECRET and INSTAGRAM_WEBHOOK_VERIFY_TOKEN as Supabase Edge Function secrets.
const headers={'content-type':'text/plain; charset=utf-8','cache-control':'no-store'};
function plain(body:string,status=200){return new Response(body,{status,headers});}
async function signatureValid(body:ArrayBuffer,signature:string,secret:string){
  const value=signature.match(/^sha256=([a-fA-F0-9]{64})$/)?.[1];
  if(!value||!secret)return false;
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const raw=new Uint8Array(await crypto.subtle.sign('HMAC',key,body));
  const expected=Array.from(raw,b=>b.toString(16).padStart(2,'0')).join('');
  let diff=0;for(let i=0;i<64;i++)diff|=expected.charCodeAt(i)^value.toLowerCase().charCodeAt(i);
  return diff===0;
}
function attachmentMetadata(message:any){
  const items:{type:string,url:string}[]=[];
  const add=(kind:string,value:unknown)=>{
    if(typeof value!=='string'||value.length>4096)return;
    try{
      const url=new URL(value);
      if(url.protocol!=='https:'||url.username||url.password||items.some(x=>x.url===url.href))return;
      items.push({type:['image','video','audio'].includes(kind)?kind:'file',url:url.href});
    }catch{/* Ignore malformed URLs from message payloads. */}
  };
  const attachments=Array.isArray(message?.attachments)?message.attachments:[];
  for(const attachment of attachments.slice(0,12)){
    add(String(attachment?.type||'').toLowerCase(),attachment?.payload?.url||attachment?.url);
  }
  add('file',message?.story?.link||message?.story?.url);
  return items.slice(0,12);
}
const ID=/^\d{5,30}$/;
const short=(value:unknown,max:number)=>typeof value==='string'?value.slice(0,max):'';
// Where a message came from: a reply to a story, an ad, or a start link (ig.me/m/name?ref=…).
function origin(event:any){
  const referral=event?.message?.referral||event?.referral,context:Record<string,unknown>={};
  if(event?.message?.reply_to?.story)context.story=true;
  if(referral?.source==='ADS'||referral?.ad_id)context.ad=short(String(referral.ad_id||'ad'),60);
  if(short(referral?.ref,100))context.ref=short(referral.ref,100);
  if(event?.message?.is_echo)context.echo=true;
  return context;
}
// Public comments. Only the assistant's start words matter, and it checks those later.
function commentRow(igId:string,change:any){
  const value=change?.value,id=String(value?.id||''),from=String(value?.from?.id||'');
  if(change?.field!=='comments'||!ID.test(igId)||!/^\d{5,40}$/.test(id)||!ID.test(from)||from===igId||!short(value?.text,1))return null;
  return {comment_id:id,ig_user_id:igId,participant_id:from,username:short(value.from.username,80),media_id:short(String(value.media?.id||''),60),
    body:short(value.text,500),commented_at:new Date().toISOString()};
}
Deno.serve(async(request:Request)=>{
  const secret=Deno.env.get('INSTAGRAM_APP_SECRET')||'';
  const verify=Deno.env.get('INSTAGRAM_WEBHOOK_VERIFY_TOKEN')||'';
  if(!secret||!verify)return plain('Instagram webhook is not configured',503);
  if(request.method==='GET'){
    const u=new URL(request.url);
    const mode=u.searchParams.get('hub.mode'),token=u.searchParams.get('hub.verify_token'),challenge=u.searchParams.get('hub.challenge');
    if(mode!=='subscribe'||token!==verify||!challenge||challenge.length>512)return plain('Verification failed',403);
    return plain(challenge);
  }
  if(request.method!=='POST')return plain('Method not allowed',405);
  let raw:ArrayBuffer;
  try{raw=await request.arrayBuffer();}catch{return plain('Invalid payload',400);}
  if(raw.byteLength>1000000)return plain('Payload too large',413);
  if(!await signatureValid(raw,request.headers.get('x-hub-signature-256')||'',secret))return plain('Invalid signature',403);
  let payload:any;
  try{payload=JSON.parse(new TextDecoder().decode(raw));}catch{return plain('Invalid JSON',400);}
  if(payload?.object!=='instagram'||!Array.isArray(payload.entry))return plain('Ignored',200);
  const rows:any[]=[],comments:any[]=[];
  for(const entry of payload.entry.slice(0,50)){
    const igId=String(entry?.id||'');
    if(!/^\d{5,30}$/.test(igId))continue;
    for(const change of (Array.isArray(entry.changes)?entry.changes:[]).slice(0,50)){const row=commentRow(igId,change);if(row)comments.push(row);}
    for(const event of (Array.isArray(entry.messaging)?entry.messaging:[]).slice(0,50)){
      const mid=String(event?.message?.mid||'');
      const sender=String(event?.sender?.id||''),recipient=String(event?.recipient?.id||'');
      if(!mid||mid.length>512||!/^\d{5,30}$/.test(sender)||!/^\d{5,30}$/.test(recipient))continue;
      // Someone took their message back.
      if(event.message?.is_deleted)continue;
      const incoming=sender!==igId,participant=incoming?sender:recipient;
      const attachments=attachmentMetadata(event.message);
      const text=typeof event.message.text==='string'?event.message.text.slice(0,4000):
         event.message?.attachments?'[Media attachment]':'[Message]';
      const stamp=Number(event.timestamp),date=Number.isFinite(stamp)&&stamp>1000000000000?new Date(stamp):new Date();
      rows.push({provider_message_id:mid,ig_user_id:igId,participant_id:participant,
        direction:incoming?'incoming':'outgoing',body:text,attachments,context:origin(event),message_at:date.toISOString()});
    }
  }
  if(!rows.length&&!comments.length)return plain('OK');
  const url=Deno.env.get('SUPABASE_URL')||'',serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
  if(!url||!serviceKey)return plain('Webhook storage unavailable',503);
  const insert=(table:string,key:string,body:any[])=>{
    const u=new URL('/rest/v1/'+table,url);u.searchParams.set('on_conflict',key);
    return fetch(u,{method:'POST',headers:{
      apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':'application/json',
      Prefer:'resolution=ignore-duplicates,return=minimal'
    },body:JSON.stringify(body)});
  };
  try{
    if(comments.length&&!(await insert('ap_marketing_ig_comments','comment_id',comments)).ok)return plain('Comment storage unavailable',503);
    if(!rows.length)return plain('OK');
    if(!(await insert('ap_marketing_ig_messages','provider_message_id',rows)).ok)return plain('Message storage unavailable',503);
    // An inbox sync can insert a message before its webhook arrives. Preserve
    // attachments and where it came from even when the insert was a duplicate.
    for(const row of rows.filter(x=>x.attachments.length||x.direction==='incoming'&&Object.keys(x.context).length)){
      const update=new URL('/rest/v1/ap_marketing_ig_messages',url);
      update.searchParams.set('provider_message_id','eq.'+row.provider_message_id);
      update.searchParams.set('ig_user_id','eq.'+row.ig_user_id);
      const result=await fetch(update,{method:'PATCH',headers:{
        apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':'application/json',
        Prefer:'return=minimal'
      },body:JSON.stringify({...(row.attachments.length?{attachments:row.attachments}:{}),...(row.direction==='incoming'&&Object.keys(row.context).length?{context:row.context}:{})})});
      if(!result.ok)return plain('Attachment storage unavailable',503);
    }
    return plain('OK');
  }catch{return plain('Message storage unavailable',503);}
});
