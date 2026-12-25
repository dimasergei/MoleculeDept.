'use strict';
const {assertAdmin,passwordMatches:matches}=require('./admin-auth');
const {isAllowedOrigin}=require('./checkout-security');
const platform=require('./admin-marketing-platform');
const engine=require('./marketing-ai-engine');
const outreach=require('./affiliate-outreach');
const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const error=(res,status,message)=>res.status(status).json({error:message});
function draftInput(body){
  return {name:text(body.name,150),handle:text(body.handle,80),platform:text(body.platform,30),
    niche:text(body.niche,180),notes:text(body.notes,1500),
    type:['intro','followup','reply'].includes(body.type)?body.type:'intro',
    context:text(body.context,1500),style:text(body.style,2000)};
}
async function handle(req,res,deps={}){
  const env=deps.env||process.env,fetchImpl=deps.fetchImpl||fetch;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  let actor;
  try{actor=await assertAdmin(req,{...deps,env});}
  catch(e){return error(res,[401,403].includes(e.status)?e.status:503,[401,403].includes(e.status)?e.message:'Admin authentication is temporarily unavailable.');}
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return error(res,405,'Method not allowed.');}
  try{
    if(req.method==='GET'){
      const db=deps.db||require('./inventory-db').inventoryDb();
      const [current,capabilities]=await Promise.all([platform.getStatus(db,env),engine.status({...deps,env,db,actor,fetchImpl})]);
      return res.status(200).json({...current,...capabilities,ai_enabled:capabilities.engine.available,
        outreach:await outreach.overview({...deps,env,db,actor,fetchImpl},current.workspace)});
    }
    if(!isAllowedOrigin(req.headers?.origin,env.SITE_URL))return error(res,403,'Origin not allowed.');
    if(String(req.headers?.['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json')return error(res,415,'JSON required.');
    const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body||{});
    if(Buffer.byteLength(raw,'utf8')>1220000)return error(res,413,'Marketing request too large.');
    let body;try{body=JSON.parse(raw);}catch{return error(res,400,'Invalid JSON.');}
    if(!body||typeof body!=='object'||Array.isArray(body))return error(res,400,'A JSON object is required.');
    if(body.action==='draft')return res.status(200).json(await engine.draft(body,{...deps,env,actor,fetchImpl}));
    const db=deps.db||require('./inventory-db').inventoryDb();
    const context={...deps,env,db,actor,fetchImpl};
    if(body.action==='affiliate_find')return res.status(200).json(await outreach.find(body,context));
    if(body.action==='affiliate_write')return res.status(200).json(await outreach.compose(body,context));
    if(body.action==='affiliate_send')return res.status(200).json(await outreach.send(body,context));
    if(body.action==='affiliate_stop')return res.status(200).json(await outreach.stop(body,context));
    if(body.action==='affiliate_voice')return res.status(200).json(await outreach.voice(context));
    if(body.action==='visibility_check')return res.status(200).json(await require('./ai-visibility').check(body,context));
    if(body.action==='affiliate_joined')return res.status(200).json(await outreach.joined(context));
    const assistant=()=>require('./affiliate-autopilot');
    if(body.action==='assistant_board')return res.status(200).json(await assistant().board(context));
    if(body.action==='assistant_chat')return res.status(200).json(await assistant().chat(body,context));
    if(body.action==='assistant_change')return res.status(200).json(await assistant().change(body,context));
    if(body.action==='assistant_try')return res.status(200).json(await assistant().rehearse(body,context));
    if(body.action==='assistant_connection')return res.status(200).json(await assistant().connection(context));
    if(body.action==='assistant_file')return res.status(200).json(await require('./affiliate-files').upload(body,context));
    if(body.action==='discover')return res.status(200).json(await engine.discover(body,context));
    if(['email_inbox','email_thread','email_send'].includes(body.action))return res.status(200).json(await engine.email(body.action,body,context));
    if(body.action==='email_confirm')return res.status(200).json(await engine.confirmEmail(body,context));
    if(body.action==='save_workspace')return res.status(200).json(await platform.saveWorkspace(db,body));
    if(body.action==='instagram_connect')return res.status(200).json(await platform.connectUrl(db,env));
    if(body.action==='instagram_disconnect')return res.status(200).json(await platform.disconnect(db));
    if(body.action==='instagram_sync')return res.status(200).json(await platform.syncInbox(db,env,fetchImpl));
    if(body.action==='instagram_media')return res.status(200).json(await platform.mediaForMessage(db,body,env,fetchImpl));
    if(body.action==='instagram_send')return res.status(200).json(await platform.sendReply(db,body,env,fetchImpl));
    return error(res,400,'Unknown marketing action.');
  }catch(e){
    return error(res,[400,403,404,409,413,415,429,502,503].includes(e.status)?e.status:503,
      [400,403,404,409,413,415,429,502,503].includes(e.status)?e.message:'Marketing service unavailable.');
  }
}
module.exports=handle;
module.exports.matches=matches;
module.exports.draftInput=draftInput;
