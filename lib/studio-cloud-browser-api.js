'use strict';
const { randomUUID } = require('node:crypto');
const { assertAdmin, ownerHash } = require('./admin-auth');
const { createStudioStore } = require('./studio-store');
const browser = require('./studio-cloud-browser');
const { problem } = require('./studio-network');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ACTIONS = new Set(['browser_status','browser_frame','browser_probe','browser_takeover','browser_input','browser_resume','browser_close']);
const TERMINAL = new Set(['completed','failed','cancelled']);
function input(req) {
  if (String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') throw problem('JSON_REQUIRED','Send a JSON browser request.',415);
  let raw, value;
  try { raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}); } catch { throw problem('INVALID_REQUEST','This browser request is invalid.'); }
  if (Buffer.byteLength(raw) > 20000) throw problem('REQUEST_TOO_LARGE','This browser input is too large.',413);
  try { value = JSON.parse(raw); } catch { throw problem('INVALID_REQUEST','This browser request is invalid.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw problem('INVALID_REQUEST','This browser request is invalid.');
  return value;
}
async function wakeBrowserRun(session, store) {
  if (session?.state !== 'active' || !UUID.test(session?.run_id || '') || !UUID.test(session?.thread_id || '')) return false;
  const saved = await store.getRunState({runId:session.run_id});
  if (saved.run?.thread_id !== session.thread_id || saved.run.cancel_requested || saved.run.status !== 'waiting' || saved.checkpoint?.browser_wait !== true || saved.checkpoint?.pending_approval || saved.checkpoint?.pending_tool?.kind !== 'browser') return false;
  const claim = await store.claimRun({runId:session.run_id,workerId:randomUUID()});
  if (!claim.claimed) return false;
  const checkpoint = claim.checkpoint || {};
  if (claim.run?.thread_id !== session.thread_id || checkpoint.browser_wait !== true || checkpoint.pending_approval || checkpoint.pending_tool?.kind !== 'browser' || claim.run?.cancel_requested) {
    await store.checkpointRun({runId:session.run_id,leaseToken:claim.lease_token,leaseEpoch:claim.lease_epoch,state:claim.run?.cancel_requested?'cancelled':'waiting',checkpoint}); return false;
  }
  checkpoint.wait_reason = null; delete checkpoint.browser_wait;
  // An in-flight receipt must keep its original started step. The ledger's
  // waiting + pending_tool state is runnable without permitting a new effect.
  await store.checkpointRun({runId:session.run_id,leaseToken:claim.lease_token,leaseEpoch:claim.lease_epoch,state:'waiting',checkpoint,
    events:[{type:'waiting',payload:{reason:'execution_window',message:'Control returned to Studio. Continuing the browser task.',retryable:true}}]});
  return true;
}
async function handle(req, res, params, deps = {}) {
  res.setHeader('Cache-Control','private, no-store'); res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('Vary','Cookie');
  try {
    const env = deps.env || process.env, actor = deps.actor || await assertAdmin(req,deps);
    if (actor.method !== 'session' || actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' || actor.impersonating || actor.owner_hash !== ownerHash(env)) throw problem('ACCESS_DENIED','Sign in to your ADMIN workspace to use the browser.',403);
    const action = params.get('studio');
    if (!ACTIONS.has(action)) throw problem('UNKNOWN_ACTION','Choose a supported browser action.',404);
    const read = ['browser_status','browser_frame'].includes(action);
    if (req.method !== (read?'GET':'POST')) throw problem('METHOD_NOT_ALLOWED',read?'Use GET for this browser view.':'Use POST for browser controls.',405);
    if (read && ([...params.keys()].some(key => !['studio','thread_id'].includes(key)) || params.getAll('thread_id').length !== 1 || params.getAll('studio').length !== 1)) throw problem('INVALID_REQUEST','This browser view contains unsupported fields.');
    const value = read ? {thread_id:params.get('thread_id')} : input(req);
    const fields = action === 'browser_input' ? ['thread_id','operation','args','request_id'] : ['thread_id'];
    if (Object.keys(value).some(key => !fields.includes(key)) || !UUID.test(value.thread_id || '')) throw problem('INVALID_REQUEST','Choose a valid conversation for this browser.');
    const db = deps.db || require('./inventory-db').inventoryDb(), store = deps.browserStore || createStudioStore({db,ownerHash:actor.owner_hash});
    const service = deps.cloudBrowser || browser.createCloudBrowser({...deps,db,actor,env});
    const thread_id = value.thread_id.toLowerCase();
    if (action === 'browser_status') return res.status(200).json(await service.status({thread_id}));
    if (action === 'browser_frame') return res.status(200).json(await service.frame({thread_id}));
    if (action === 'browser_probe') return res.status(200).json(await service.probe({thread_id}));
    if (action === 'browser_takeover') return res.status(200).json(await service.handoff({thread_id}));
    if (action === 'browser_input') {
      if (!UUID.test(value.request_id || '') || typeof value.operation !== 'string' || !value.args || typeof value.args !== 'object' || Array.isArray(value.args)) throw problem('INVALID_REQUEST','Use a valid browser input and request identifier.');
      // Private fields go directly to the browser, never to conversation history.
      return res.status(200).json(await service.humanInput({thread_id,operation:value.operation,args:value.args,request_id:value.request_id}));
    }
    if (action === 'browser_resume') {
      const result = await service.resume({thread_id}), queued = result.session?.thread_id === thread_id && await wakeBrowserRun(result.session,store);
      return res.status(200).json({...result,queued});
    }
    const current = await service.status({thread_id}), session = current.session;
    if (UUID.test(session?.run_id || '')) {
      const saved = await store.getRunState({runId:session.run_id});
      if (saved.run?.thread_id === thread_id && !TERMINAL.has(saved.run.status)) await store.cancelRun({runId:session.run_id,requestId:randomUUID()});
    }
    return res.status(200).json(await service.close({thread_id,run_id:session?.run_id,reason:'owner_closed'}));
  } catch (error) {
    if (!error.studioSafe && [401,403].includes(error.status)) return res.status(error.status).json({error:'Sign in to your ADMIN workspace to use the browser.',code:error.status===401?'UNAUTHORIZED':'ACCESS_DENIED'});
    return res.status(error.studioSafe?error.status:503).json({error:error.studioSafe?error.message:'The cloud browser is temporarily unavailable.',code:error.studioSafe?error.code:'BROWSER_UNAVAILABLE'});
  }
}
module.exports = {ACTIONS,handle,wakeBrowserRun};
