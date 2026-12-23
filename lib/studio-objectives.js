'use strict';
const { createHash } = require('node:crypto');
// Run data, never global prompt/persona or provider configuration.
const states=['pending','in_progress','implemented','tested','verified','blocked','completed'];
function extract(text){const rows=String(text).split(/\n+|(?<=[.!?;])\s+/).map(s=>s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/,'').trim()).filter(s=>s.length>=8);if(rows.length<3||!/(implement|test|verify|deploy|build|mandatory|checklist|audit|requirements)/i.test(text))return null;return {items:rows.map((text,i)=>({id:i+1,text,state:'pending'})),receipts:{},stagnant:0};}
// Only the server writes these records. A device job is independently bound
// to the same idempotency key as the durable step. Never read an assertion of
// success or an arbitrary receipt copied into tool content or a model note.
const digest = value => createHash('sha256').update(value).digest('hex');
const browserWords = /\b(?:chrome|browser|tabs?|page (?:title|heading)|current (?:page|url)|click(?:ed)?|navigate|browse|open (?:a |the )?(?:website|page|site|https?:)|go to https?:)\b/i;
const visibleWords = /\b(?:visible|visibly|foreground|watch|show me the tab)\b/i;
const proposed = /^\s*(?:please\s+)?(?:draft|write (?:a|an|the) (?:draft|guide|script|example|message)|explain|how (?:can|do|would) (?:i|we)|what is (?:a |the )?(?:browser|chrome)\b)/i;
function intent(text) {
  const current = String(text || '').replace(/```[\s\S]*?```|`[^`]*`|"[^"]*"|“[^”]*”|^>.*$/gm,' ');
  if (proposed.test(current)) return {};
  const browser = browserWords.test(current);
  // An explicitly requested cloud browser must not be routed to paired Chrome
  // merely because the owner rules paired Chrome out. Retain positive paired
  // requests, including conflicting explicit requests, rather than overriding
  // the existing foreground and owner-start protections.
  const cloud = /\b(?:cloud browser|cloudflare browser(?: run)?|cloudflare)\b/i.test(current);
  const excludedPaired = /\b(?:do not|don['’]t|never|not|avoid|without|rather than|instead of)\s+(?:(?:use|using|open|opening|the|my|your|native|local|paired|visible|via|with|through)\s+){0,8}(?:chrome|paired browser)\b/gi;
  const pairedText = cloud ? current.replace(excludedPaired, ' ') : current;
  const paired = browser && /\b(?:chrome|paired browser)\b/i.test(pairedText);
  const openTab = /\b(?:open|new|create)\b.{0,30}\btab\b/i.test(current);
  // Asking to open a Chrome tab is itself an explicit foreground action;
  // don't require the user to repeat the word "visible".
  const visible = paired && (visibleWords.test(current) || openTab) &&
    !/\b(?:in the background|hidden|without (?:focus|switching)|do not (?:focus|switch|activate|show))\b/i.test(current);
  const linkOnly = paired && /\bclick\b[^.\n]{0,120}\blink\b/i.test(current) &&
    /\b(?:same[- ]site|navigation (?:link|click))\b/i.test(current) && !/\b(?:never|avoid|do not|don['’]t)\s+click\b/i.test(current);
  const readOnly = /\b(?:read[- ]only|no (?:writes|changes|edits)|(?:do not|don['’]t|never)\b[^.\n]{0,60}\b(?:change|modify|submit|send|publish|write|save))\b/i.test(current);
  return {browser, paired, visible, linkOnly, readOnly, click:/\bclick\b/i.test(current), open:/\b(?:open|navigate|visit)\b/i.test(current)};
}
function surfaceCall(name, args) {
  return name === 'browser_action' || (name === 'computer_action' && /^browser_/.test(args?.operation) && args.operation !== 'browser_accessibility');
}
function destination(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return url.origin + url.pathname;
  } catch { return null; }
}
function targets(text) {
  return [...String(text).matchAll(/https:\/\/[^\s<>"'`]+/gi)].map(m => destination(m[0].replace(/[.,;:!?)\]]+$/, ''))).filter(Boolean);
}
function label(value) {
  // Do not promote page text to assistant markup, instructions or proof.
  return typeof value === 'string' && /^[\p{L}\p{N} .,:’'()&+%–/—-]{1,120}$/u.test(value) &&
    !/(?:https?:|token|secret|password|\d{7,})/i.test(value) ? value.trim() : '';
}
function proof({scope, run, step, tool, args, result, app, denied = false}) {
  const operation = args.operation;
  const receipt = result?.receipt;
  let page = result?.content;
  if (typeof page === 'string') { try { page = JSON.parse(page); } catch { page = null; } }
  const surface = tool === 'browser_action' ? 'Cloud browser' : app === 'chrome' ? 'Paired Chrome' : 'Companion browser';
  const failed = { surface, operation, outcome:denied ? 'blocked' : 'unverified' };
  if (denied || result?.denied || result?.error || result?.truncated || !page || page.error || page.snapshot_error || page.stale ||
      page.status && page.status !== 'completed' || !receipt || !step?.id || !step.idempotency_key || !scope) return failed;
  const time = Date.parse(receipt.completed_at);
  if (!Number.isFinite(time) || !(time >= Date.parse(run.created_at) - 5000) || time > Date.now() + 5000 || time < Date.now() - 900000) return failed;
  if (tool === 'computer_action') {
    if (!args.device_id || receipt.device_id !== args.device_id || receipt.job_id !== args.device_id + ':' + digest(step.idempotency_key)) return failed;
  } else if (tool !== 'browser_action' || !receipt.browser_session_id || receipt.operation !== operation) return failed;
  const url = destination(page.url);
  if (!url || !(page.title || page.heading || page.text)) return failed;
  const open = ['browser_start','browser_open'].includes(operation), click = operation === 'browser_click';
  if (!open && !click && !['browser_snapshot','browser_accessibility'].includes(operation)) return failed;
  if (open && (!args.args?.url || url !== destination(args.args.url))) return failed;
  const request = intent(run.text);
  if (request.paired && surface !== 'Paired Chrome') return failed;
  const visible = surface === 'Paired Chrome' && page.transport === 'chrome_extension' &&
    page.verified === true && page.visible === true && page.active === true && page.focused === true &&
    Number.isInteger(page.index) && page.index >= 0 && Boolean(page.extension_version);
  if (surface === 'Paired Chrome' && (open && page.opened !== true || click && page.clicked !== true)) return failed;
  if ((click || (request.visible && open)) && !visible) return failed;
  if (open && targets(run.text).length && !targets(run.text).includes(url)) return failed;
  // Only public research destinations and their bounded captions are replayed.
  // Private routes and identifiers remain inaccessible to the model checklist.
  const publicPage = /^https:\/\/getpurelabs\.com\/research-tools(?:\/[a-z-]+)?\/?$/.test(url);
  return {scope, step_id:step.id, tool, operation, surface, outcome:'verified', visible, target:digest(url),
    completed_at:receipt.completed_at, title:!!label(page.title), heading:!!label(page.heading),
    ...(publicPage ? {url, caption:label(page.heading) || label(page.title)} : {})};
}
function applies(board, row, evidence) {
  if (board.scope && (board.scope !== evidence.scope || !evidence.step_id)) return false;
  if (/\b(?:publish|published|submit|submitted|sent|send|backlinks?|traffic lift)\b/i.test(row.text)) return false;
  if (/\b(?:scheduled?|recurring)\b/i.test(row.text)) return evidence.tool === 'schedule_task' && evidence.schedule === true;
  if (!browserWords.test(row.text)) return true;
  if (!board.scope || evidence.outcome !== 'verified' || !['computer_action','browser_action'].includes(evidence.tool)) return false;
  if (intent(row.text).paired && evidence.surface !== 'Paired Chrome') return false;
  if (visibleWords.test(row.text) && !evidence.visible) return false;
  if (/\bclick\b/i.test(row.text) && evidence.operation !== 'browser_click') return false;
  if (/\bopen\b/i.test(row.text) && !['browser_start','browser_open'].includes(evidence.operation)) return false;
  if (/\btitle\b/i.test(row.text) && !evidence.title || /\bheading\b/i.test(row.text) && !evidence.heading) return false;
  const links = targets(row.text);
  return links.length ? links.every(url => digest(url) === evidence.target) : !!evidence.target;
}
function report(request, actions) {
  const rows = actions.filter(item => item.outcome === 'verified');
  const lines = rows.map(row => {
    const step = row.operation === 'browser_click' ? 'clicked a navigation link' : row.operation === 'browser_snapshot' ? 'read the page' : row.operation === 'browser_accessibility' ? 'inspected page structure' : 'loaded the page';
    return row.surface + (row.visible ? ' (visible)' : '') + ' ' + step + (row.url ? ' at ' + row.url : '') +
      (row.caption ? ' — “' + row.caption + '”' : '') + '.';
  });
  if (!rows.length) lines.push('No browser action was verified.');
  if (request.open && !rows.some(x => ['browser_open','browser_start'].includes(x.operation))) lines.push('Page load unconfirmed.');
  if (request.click && !rows.some(x => x.operation === 'browser_click')) lines.push('Link click unconfirmed.');
  if (actions.some(x => x.outcome !== 'verified')) lines.push('Check the incomplete browser steps in Activity before retrying.');
  return lines.join('\n');
}
function update(board,a){
  const row=board.items.find(x=>x.id===a.id);if(!row)return {error:'Unknown objective'};
  const evidence=Object.hasOwn(board.receipts,a.receipt)?board.receipts[a.receipt]:null;
  if(['tested','verified','completed'].includes(a.state)&&(!evidence||!a.note?.trim()||!applies(board,row,evidence)))return {
    error:'Provide an actual successful step receipt and describe what it establishes.',
    ...(!evidence?{available_receipts:Object.keys(board.receipts).filter(key=>/^tool:\d{1,9}:\d{1,2}$/.test(key)).slice(-20)}:{})
  };
  if(a.state==='blocked'&&!a.note?.trim())return {error:'Describe the specific blocker.'};
  Object.assign(row,{state:a.state,note:a.note||'',receipt:evidence?a.receipt:null});return {updated:row.id,state:row.state};
}
function steer(b,text){const m=/^remove objective (\d+)\s*$/i.exec(text.trim());if(m&&b.items.some(x=>x.id===Number(m[1]))){b.items.find(x=>x.id===Number(m[1])).withdrawn=true;}else b.items.push({id:b.items.length+1,text,state:'pending'});b.stagnant=0;}
function outstanding(b){return b.items.filter(x=>!x.withdrawn&&!['verified','completed'].includes(x.state));}
const tool={id:'objective_status',name:'objective_status',description:'Track the active Work checklist. With no arguments, inspect all items and recent evidence receipts. Never claim a test you did not run. Verified, tested and completed require an actual successful receipt for this objective and a specific note. Blockers never count as completion.',input_schema:{type:'object',properties:{id:{type:'integer',minimum:1},state:{type:'string',enum:states},receipt:{type:'string',maxLength:140},note:{type:'string',maxLength:500}},additionalProperties:false},cost_kind:'free',read_only:false,idempotent:true};
module.exports={extract,update,outstanding,steer,tool,intent,proof,surfaceCall,report,targets,destination};
