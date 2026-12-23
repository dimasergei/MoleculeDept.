'use strict';
const { createHash } = require('node:crypto');
// Run data, never global prompt/persona or provider configuration.
const states=['pending','in_progress','implemented','tested','verified','blocked','completed'];
// Only instructions become checklist items: list entries and sentences that open
// with an action. Background, constraints and questions cannot be "verified", and
// a checklist nobody can finish would hold back a finished answer.
const ACTION = /^(?:(?:please|then|also|next|finally|now|and|first|second|third|lastly)[,:]?\s+)*(?:add|analy[sz]e|apply|audit|build|change|check|choose|clean|click|collect|compare|complete|compile|configure|confirm|connect|convert|create|debug|delete|deploy|design|document|download|draft|edit|enable|ensure|export|extract|fetch|fill|find|fix|generate|get|identify|implement|import|improve|inspect|install|investigate|list|locate|log|make|measure|merge|migrate|monitor|move|navigate|open|optimi[sz]e|organi[sz]e|post|prepare|produce|publish|pull|push|read|record|refactor|register|remove|rename|replace|report|research|resolve|review|rewrite|run|save|schedule|search|select|send|set|share|sort|submit|summari[sz]e|sync|test|track|translate|update|upload|use|validate|verify|visit|write)\b/i;
const PROHIBITION = /^(?:(?:please|also|and|but)[,:]?\s+)*(?:do not|don['’]t|never|avoid|no|not|without)\b/i;
const MAX_ITEMS = 24;
function extract(text) {
  if (!/\b(?:implement|test|verif(?:y|ied)|deploy|build|mandatory|checklist|audit|requirements)/i.test(text)) return null;
  const rows = String(text).split(/\n+|(?<=[.!?;])\s+/).map(line => {
    const entry = /^\s*(?:[-*•]|\d+[.)])\s*/.exec(line);
    return { text: line.slice(entry ? entry[0].length : 0).trim(), entry: Boolean(entry) };
  }).filter(row => row.text.length >= 8 && !row.text.endsWith('?') && !PROHIBITION.test(row.text) && (row.entry || ACTION.test(row.text)));
  if (rows.length < 3 || rows.length > MAX_ITEMS) return null;
  return { items: rows.map((row, index) => ({ id: index + 1, text: row.text, state: 'pending' })), receipts: {}, stagnant: 0 };
}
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
function sameSite(url, requested) {
  try { const host = value => new URL(value).hostname.toLowerCase().replace(/^www\./, ''); return host(url) === host(requested); }
  catch { return false; }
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
  const cloud = tool === 'browser_action';
  // The cloud browser says plainly when it could not see an action's effect.
  if (page.action_status !== undefined && page.action_status !== 'completed') return { ...failed, unconfirmed: true };
  const url = destination(page.url);
  if (!url || !(page.title || page.heading || page.text || page.text_unchanged)) return failed;
  const open = ['browser_start','browser_open'].includes(operation), click = operation === 'browser_click';
  const acted = cloud && page.action_status === 'completed';
  if (!open && !click && !acted && !['browser_snapshot','browser_accessibility'].includes(operation)) return failed;
  // Public sites redirect to their own www address or landing page. That is
  // still the requested site in the isolated cloud browser.
  if (open && (!args.args?.url || url !== destination(args.args.url) && !(cloud && sameSite(url, args.args.url)))) return failed;
  const request = intent(run.text);
  if (request.paired && surface !== 'Paired Chrome') return failed;
  const visible = surface === 'Paired Chrome' && page.transport === 'chrome_extension' &&
    page.verified === true && page.visible === true && page.active === true && page.focused === true &&
    Number.isInteger(page.index) && page.index >= 0 && Boolean(page.extension_version);
  if (surface === 'Paired Chrome' && (open && page.opened !== true || click && page.clicked !== true)) return failed;
  if ((click && !cloud || (request.visible && open)) && !visible) return failed;
  if (open && !cloud && targets(run.text).length && !targets(run.text).includes(url)) return failed;
  // Only public research destinations and their bounded captions are replayed.
  // Private routes and identifiers remain inaccessible to the model checklist.
  const publicPage = /^https:\/\/getpurelabs\.com\/research-tools(?:\/[a-z-]+)?\/?$/.test(url);
  return {scope, step_id:step.id, tool, operation, surface, outcome:'verified', visible, target:digest(open && cloud ? destination(args.args.url) || url : url),
    completed_at:receipt.completed_at, title:!!label(page.title), heading:!!label(page.heading),
    ...(publicPage ? {url, caption:label(page.heading) || label(page.title)} : {})};
}
function applies(board, row, evidence) {
  if (board.scope && (board.scope !== evidence.scope || !evidence.step_id)) return false;
  // Results that appear elsewhere, later, cannot be proven from this task.
  if (/\b(?:backlinks?|traffic lift)\b/i.test(row.text)) return false;
  if (/\b(?:publish|published|submit|submitted|sent|send)\b/i.test(row.text))
    return evidence.tool === 'call_connection_tool' && evidence.changed === true ||
      evidence.tool === 'browser_action' && evidence.outcome === 'verified' && ['browser_click','browser_key'].includes(evidence.operation);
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
// The model's own answer stands, with one factual correction when Studio's
// record of the browser disagrees with what was asked for.
function caution(request, actions) {
  if (request.browser && (request.open || request.click) && !actions.length) return '\n\n---\n**Studio note:** no browser step ran in this task.';
  const open = actions.length - 1 - actions.findLastIndex(row => row.outcome === 'verified');
  const unclear = actions.slice(actions.length - open).filter(row => row.unconfirmed).length;
  return unclear ? '\n\n---\n**Studio note:** the last browser ' + (unclear === 1 ? 'action was' : unclear + ' actions were') + ' sent, but the page did not confirm the result.' : '';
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
function steer(b,text){const m=/^remove objective (\d+)\s*$/i.exec(text.trim());if(m&&b.items.some(x=>x.id===Number(m[1]))){b.items.find(x=>x.id===Number(m[1])).withdrawn=true;}else if(b.items.length<40&&!CHATTER.test(text)&&!text.trim().endsWith('?'))b.items.push({id:b.items.length+1,text,state:'pending'});b.stagnant=0;}
// An owner saying "continue" or asking a question steers the task without
// adding something that would then need its own evidence.
const CHATTER = /^\W*(?:(?:please|ok(?:ay)?|yes|yep|sure|no|just)\W+)*(?:continue|carry on|go(?: on| ahead)?|keep going|resume|proceed|retry|try again|again|finish(?: it| up)?|done|ok(?:ay)?|yes|yep|sure|no|thanks|thank you|stop)(?:\W+(?:please|now|again|it|that|the task))*\W*$/i;
function chatter(text) { return CHATTER.test(String(text || '')); }
// Finish with the answer the model already gave, and say plainly which
// checklist items have no saved evidence instead of discarding the work.
function footer(missing) {
  const rows = missing.slice(0, 6).map(item => '- ' + item.text.replace(/\s+/g, ' ').slice(0, 160) + (item.state === 'blocked' && item.note ? ' (blocked: ' + item.note.replace(/\s+/g, ' ').slice(0, 200) + ')' : ''));
  return '\n\n---\n**Not verified by Studio.** There is no saved evidence for:\n' + rows.join('\n') + (missing.length > 6 ? '\n- and ' + (missing.length - 6) + ' more' : '');
}
function outstanding(b){return b.items.filter(x=>!x.withdrawn&&!['verified','completed'].includes(x.state));}
const tool={id:'objective_status',name:'objective_status',description:'Track the active Work checklist. With no arguments, inspect all items and recent evidence receipts. Never claim a test you did not run. Verified, tested and completed require an actual successful receipt for this objective and a specific note. Blockers never count as completion.',input_schema:{type:'object',properties:{id:{type:'integer',minimum:1},state:{type:'string',enum:states},receipt:{type:'string',maxLength:140},note:{type:'string',maxLength:500}},additionalProperties:false},cost_kind:'free',read_only:false,idempotent:true};
module.exports={chatter,footer,caution,extract,update,outstanding,steer,tool,intent,proof,surfaceCall,report,targets,destination};
