'use strict';
const {assertAdmin,passwordMatches:matches}=require('./admin-auth');
const {isAllowedOrigin}=require('./checkout-security');
const platform=require('./admin-marketing-platform');
const engine=require('./marketing-ai-engine');
const outreach=require('./affiliate-outreach');
const error=(res,status,message)=>res.status(status).json({error:message});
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
      const ctx={...deps,env,db,actor,fetchImpl};
      const [current,capabilities,daily,posts]=await Promise.all([platform.getStatus(db,env),engine.status(ctx),require('./marketing-daily').overview(ctx),require('./social-posts').overview(ctx)]);
      return res.status(200).json({...current,...capabilities,ai_enabled:capabilities.engine.available,daily,posts_overview:posts,
        outreach:await outreach.overview(ctx,current.workspace)});
    }
    if(!isAllowedOrigin(req.headers?.origin,env.SITE_URL))return error(res,403,'Origin not allowed.');
    if(String(req.headers?.['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json')return error(res,415,'JSON required.');
    const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body||{});
    if(Buffer.byteLength(raw,'utf8')>platform.MAX_WORKSPACE_BYTES+20000)return error(res,413,'Marketing request too large.');
    let body;try{body=JSON.parse(raw);}catch{return error(res,400,'Invalid JSON.');}
    if(!body||typeof body!=='object'||Array.isArray(body))return error(res,400,'A JSON object is required.');
    const db=deps.db||require('./inventory-db').inventoryDb();
    const context={...deps,env,db,actor,fetchImpl};
    if(body.action==='affiliate_find')return res.status(200).json(await outreach.find(body,context));
    if(body.action==='affiliate_write')return res.status(200).json(await outreach.compose(body,context));
    if(body.action==='post_write')return res.status(200).json(await require('./post-writer').write(body,context));
    if(body.action==='affiliate_send')return res.status(200).json(await outreach.send(body,context));
    if(body.action==='affiliate_stop')return res.status(200).json(await outreach.stop(body,context));
    if(body.action==='affiliate_unstop')return res.status(200).json(await outreach.unstop(body,context));
    if(body.action==='affiliate_voice')return res.status(200).json(await outreach.voice(context));
    if(body.action==='visibility_check')return res.status(200).json(await require('./ai-visibility').check(body,context));
    if(body.action==='affiliate_joined')return res.status(200).json(await outreach.joined(context));
    // The work that runs without the owner: what it did, and the few things only the owner can decide.
    const daily=()=>require('./marketing-daily'),posts=()=>require('./social-posts');
    if(body.action==='daily_overview')return res.status(200).json(await daily().overview(context));
    if(body.action==='daily_approve')return res.status(200).json(await daily().approve(body,context));
    if(body.action==='daily_cancel')return res.status(200).json(await daily().cancel(body,context));
    if(body.action==='daily_change')return res.status(200).json(await daily().change(body,context));
    if(body.action==='posts_overview')return res.status(200).json(await posts().overview(context));
    if(body.action==='posts_change')return res.status(200).json(await posts().change(body,context));
    if(body.action==='mailbox_choose')return res.status(200).json(await engine.chooseMailbox(body,context));
    const assistant=()=>require('./affiliate-autopilot');
    if(body.action==='assistant_board')return res.status(200).json(await assistant().board(context));
    if(body.action==='assistant_chat')return res.status(200).json(await assistant().chat(body,context));
    if(body.action==='assistant_change')return res.status(200).json(await assistant().change(body,context));
    if(body.action==='assistant_try')return res.status(200).json(await assistant().rehearse(body,context));
    if(body.action==='assistant_connection')return res.status(200).json(await assistant().connection(context));
    if(body.action==='assistant_file')return res.status(200).json(await require('./affiliate-files').upload(body,context));
    if(['email_inbox','email_thread','email_send'].includes(body.action))return res.status(200).json(await engine.email(body.action,body,context));
    if(body.action==='email_pending')return res.status(200).json(await engine.pendingEmail(body,context));
    if(body.action==='email_confirm')return res.status(200).json(await engine.confirmEmail(body,context));
    if(body.action==='save_workspace')return res.status(200).json(await platform.saveWorkspace(db,body));
    if(body.action==='instagram_connect')return res.status(200).json(await platform.connectUrl(db,env));
    if(body.action==='instagram_disconnect')return res.status(200).json(await platform.disconnect(db));
    // Nobody who was stopped or is on the do-not-contact list is written to, by hand either.
    if(body.action==='instagram_send')await assistant().byHand(body,context);
    if(body.action==='instagram_send')return res.status(200).json(await platform.sendReply(db,body,env,fetchImpl));
    return error(res,400,'Unknown marketing action.');
  }catch(e){
    const known=[400,403,404,409,413,415,429,502,503].includes(e.status);
    // The page tells some refusals apart by their code.
    return res.status(known?e.status:503).json({error:known?e.message:'Marketing service unavailable.',...(known&&/^[A-Z_]{3,40}$/.test(e.code||'')?{code:e.code}:{})});
  }
}
module.exports=handle;
module.exports.matches=matches;
