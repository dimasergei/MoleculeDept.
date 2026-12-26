'use strict';

// Marketing uses the same server-side provider router, account grants and
// provider-confirmation protocol as Studio. No credential reaches the browser.
const { createHash, randomUUID } = require('node:crypto');
const provider = require('./studio-provider');
const connections = require('./studio-connections');
const network = require('./studio-network');
const { createStudioStore } = require('./studio-store');
const { ownerHash } = require('./admin-auth');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/;
const clean = (value, limit = 1000) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, limit) : '';
const problem = (status, code, message) => Object.assign(new Error(message), { status, code, studioSafe: true });
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function publicURL(value) {
  try { return network.publicUrl(value).href; } catch { return ''; }
}
// Which platform a page belongs to, read from its host. twitter.com is X, and old.reddit.com is Reddit.
const PLATFORMS = { 'instagram.com': 'Instagram', 'tiktok.com': 'TikTok', 'youtube.com': 'YouTube', 'x.com': 'X', 'twitter.com': 'X', 'reddit.com': 'Reddit' };
function platformOf(url) {
  try { const host = new URL(url).hostname.toLowerCase(); return PLATFORMS[Object.keys(PLATFORMS).find(site => host === site || host.endsWith('.' + site))] || 'Other'; } catch { return 'Other'; }
}
function actorFor(deps) {
  return deps.actor?.owner_hash ? deps.actor : { ...deps.actor, owner_hash: ownerHash(deps.env || process.env) };
}
function storeFor(deps) {
  return deps.store || createStudioStore({ db: deps.db, ownerHash: actorFor(deps).owner_hash });
}
async function accountRows(deps) {
  return await storeFor(deps).recordList({ namespace: 'connection', prefix: '', limit: 200 });
}
function gmail(row) {
  try { const url = new URL(row.value.endpoint); return url.origin === 'https://gmailmcp.googleapis.com' && /^\/mcp\/v1(?:self)?\/?$/.test(url.pathname) && !url.search && !url.hash; } catch { return false; }
}
// In the order they are asked.
const SEARCH_HOSTS = ['tavily.com', 'brave.com', 'tinyfish.ai', 'firecrawl.dev', 'exa.ai'];
const searchRank = row => { try { const host = new URL(row.value.endpoint).hostname; return SEARCH_HOSTS.findIndex(domain => host === domain || host.endsWith('.' + domain)); } catch { return -1; } };
const searchAccount = row => searchRank(row) >= 0;
function usable(row) { return row?.value?.state === 'connected' && row.value.cost_kind === 'free'; }
// ---- The outreach mailbox. Affiliate mail is read and sent there and nowhere else. ----
// Studio may hold several Gmail accounts, the owner's private one among them. Neither their order nor a name decides:
// one record keeps the id of the connection together with the address that mailbox itself showed us, and both have to
// fit. A name, or the owner's own choice, only says which connection may be asked for its address.
const MAILBOX = 'moleculedept.partners@gmail.com', MAILBOX_KEY = 'outreach-mailbox', RETRY = 5 * 60000;
// Google writes to every account itself, a welcome or a security notice, and to nobody else in that message.
const GOOGLE = ['no-reply@accounts.google.com', 'mail-noreply@google.com', 'googlecommunityteam-noreply@google.com'];
const addressIn = value => (/<([^<>\s]+@[^<>\s]+)>/.exec(String(value || ''))?.[1] || String(value || '').trim()).slice(0, 254).toLowerCase();
// Gmail ignores full stops and anything after a plus in the name.
const sameBox = value => { const [name, host] = addressIn(value).split('@'); return host === 'gmail.com' || host === 'googlemail.com' ? name.split('+')[0].replace(/\./g, '') + '@gmail.com' : name + '@' + host; };
// Another sign-in may be another mailbox, so what we know holds for one sign-in only.
const signIn = row => digest([row.key, row.value.endpoint, row.value.authorization_id || '']).slice(0, 16);
async function alterMailbox(deps, change) {
  const store = storeFor(deps);
  for (let attempt = 0; ; attempt++) {
    const row = await store.recordGet({ namespace: 'job', key: MAILBOX_KEY }), value = { kind: 'outreach_mailbox', id: '', asked: '', seen: {}, ...structuredClone(row?.value) };
    if (change(value) === false) return;
    try { await store.recordPut({ namespace: 'job', key: MAILBOX_KEY, version: row?.version || null, value }); return; }
    catch (error) { if (error.code !== 'CONFLICT' || attempt >= 4) throw error; }
  }
}
// The one decision for every caller: the connection affiliate mail may use now, or why there is none.
async function outreachMailbox(deps, rows) {
  rows ||= await accountRows(deps);
  const saved = (await storeFor(deps).recordGet({ namespace: 'job', key: MAILBOX_KEY }))?.value || {}, boxes = rows.filter(gmail);
  const seen = row => saved.seen?.[row.key]?.print === signIn(row) ? saved.seen[row.key] : null, right = row => usable(row) && Boolean(seen(row)?.address) && sameBox(seen(row).address) === sameBox(MAILBOX);
  const row = boxes.find(item => item.key === saved.id && right(item)), mine = boxes.filter(item => [saved.id, saved.asked].includes(item.key) || sameBox(item.value.name) === sameBox(MAILBOX));
  const print = row ? signIn(row) : '', allowed = row && saved.always?.id === row.key ? saved.always.at : '';
  if (row) return { row, print, allowed_at: allowed, candidates: [], reason: '' };
  const candidates = mine.filter(item => usable(item) && (!seen(item)?.address || right(item))), wrong = mine.find(item => usable(item) && seen(item)?.address && !right(item));
  const reason = !mine.length ? 'Open Studio, then Connections, choose “Connect another account” for Gmail, use ' + MAILBOX + ' as its name and sign in with that address. Your other Gmail accounts are never used for this.'
    : candidates.length ? candidates.map(item => seen(item)?.why).find(Boolean) || 'Its address is being read, and nothing leaves before that.'
      : wrong ? 'Studio is signed in to ' + seen(wrong).address + ' there, not to ' + MAILBOX + '. Open Studio, then Connections, and sign in again with the right account.'
        : 'Its connection needs a new sign-in. Open Studio, then Connections, and reconnect ' + MAILBOX + '.';
  return { row: undefined, print, allowed_at: '', candidates, seen, reason };
}
// The address of a mailbox, from messages nobody else can put there: what it sent, and what Google wrote to it. An
// address somebody else wrote into a message proves nothing. Every message has to name the same one, because a mailbox
// can also hold the forwarded mail of another, or send under a second name.
async function ownAddress(row, deps) {
  const client = deps.connections || connections, context = { ...deps, actor: actorFor(deps), run_id: randomUUID(), step_id: 'marketing-mailbox' }, { tools } = await client.toolList(row.key, context), found = new Map();
  const call = async (name, args) => {
    const tool = tools.find(item => item.name === name && item.read_only); if (!tool) throw problem(409, 'MAIL_TOOL_UNAVAILABLE', 'This Gmail connection cannot read messages.');
    require('./studio-agent').validateArgs(args, tool.input_schema); const result = await client.invoke(row.key, name, args, context);
    if (result?.provider_confirmation) throw problem(409, 'MAIL_CONFIRMATION', 'Gmail wants a confirmation before it can be read.');
    return decodeResult(result);
  };
  for (const query of ['in:sent', 'in:anywhere -in:spam -in:trash {' + GOOGLE.map(from => 'from:' + from).join(' ') + '}']) {
    const list = await call('search_threads', { query, pageSize: 5, view: 'THREAD_VIEW_SUMMARY' });
    for (const { id } of (Array.isArray(list.threads) ? list.threads : []).slice(0, 3)) {
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(id || '')) continue;
      const value = await call('get_thread', { threadId: id, messageFormat: 'PLAIN_TEXT' }), messages = (value.thread || value).messages;
      for (const message of (Array.isArray(messages) ? messages : []).slice(-20)) {
        const labels = Array.isArray(message.labelIds) ? message.labelIds : [], to = Array.isArray(message.toRecipients) ? message.toRecipients : [];
        const address = labels.includes('SENT') ? addressIn(message.sender) : GOOGLE.includes(addressIn(message.sender)) && !labels.some(label => ['SPAM', 'TRASH', 'DRAFT'].includes(label)) && to.length === 1 ? addressIn(to[0]) : '';
        if (EMAIL.test(address)) found.set(sameBox(address), address);
      }
    }
  }
  return [...found.values()];
}
const EMPTY_BOX = 'It holds no sent email and no message from Google, so nobody can tell which mailbox this is. Open Gmail as ' + MAILBOX + ' and send one email to that same address. It is read again by itself.';
// Ask every connection that may be the outreach mailbox for its address, and keep the one that fits.
async function verifyMailbox(deps, soon = false) {
  const box = await outreachMailbox(deps); if (box.row) return box;
  for (const row of box.candidates) {
    const known = box.seen(row); if (!known?.address && soon && Date.now() - Date.parse(known?.at || 0) < RETRY) continue;
    let address = known?.address || '', why = '';
    if (!address) try { const all = await ownAddress(row, deps); if (all.length === 1) address = all[0]; else why = all.length ? 'It uses more than one address: ' + all.slice(0, 3).join(', ') + '. Nothing is sent before only ' + MAILBOX + ' is left.' : EMPTY_BOX; }
    catch (error) { why = 'Its address could not be read. ' + (error.studioSafe || error.status ? clean(error.message, 160) : 'It is tried again soon.'); }
    await alterMailbox(deps, value => { value.seen = { ...Object.fromEntries(Object.entries(value.seen).slice(-9)), [row.key]: { print: signIn(row), address, why, at: new Date().toISOString() } }; if (address && sameBox(address) === sameBox(MAILBOX)) value.id = row.key; });
  }
  return outreachMailbox(deps);
}
async function readyMailbox(deps) {
  let box = await outreachMailbox(deps); if (!box.row && box.candidates.length) box = await verifyMailbox(deps, true);
  if (!box.row) throw problem(409, 'MAIL_NOT_CONNECTED', 'The outreach mailbox is not connected. ' + box.reason);
  return box;
}
// The owner says which connection is the outreach mailbox. It still has to show the right address.
async function chooseMailbox(body, deps) {
  const row = (await accountRows(deps)).find(item => item.key === body?.id && gmail(item)); if (!row) throw problem(400, 'MAIL_INPUT', 'Choose a Gmail connection.');
  await alterMailbox(deps, value => { value.asked = row.key; const known = value.seen[row.key]; if (known && !known.address) delete value.seen[row.key]; });
  const box = await verifyMailbox(deps); if (box.row?.key !== row.key) throw problem(409, 'MAIL_ADDRESS', box.row ? 'The outreach mailbox is connected already.' : box.reason);
  return { connected: true, address: MAILBOX };
}
async function status(deps = {}) {
  const env = deps.env || process.env;
  let rows = [], reason = '';
  try { rows = await accountRows(deps); } catch { reason = 'Studio account connections could not be loaded. Open Connections to check access.'; }
  let box = { reason };
  if (!reason) try { box = await outreachMailbox(deps, rows); } catch { box = { reason: 'Its saved state could not be read. Try again in a moment.' }; }
  // Another Gmail account may be the outreach mailbox under another name. The owner can say so when there is more than
  // one. A single one is most likely the private account, so it is never offered, nor is one named after another address.
  // No address is read for this list.
  const known = box.candidates || [], all = rows.filter(row => gmail(row) && usable(row)), foreign = name => /@/.test(name) && !name.toLowerCase().includes(MAILBOX);
  const choices = box.row || all.length < 2 ? [] : all.filter(row => !foreign(String(row.value.name || '')) && !known.some(item => item.key === row.key) && !box.seen?.(row)?.address).map(row => ({ id: row.key, name: clean(row.value.name, 120) || 'Gmail' }));
  const mailbox = box.row, search = rows.find(row => searchAccount(row) && usable(row));
  const available = Boolean(env.VENICE_API_KEY), providers = [{ id: 'venice', name: 'Venice AI', configured: available }];
  return {
    engine: { available, providers, routing: 'automatic', search_available: Boolean(env.TAVILY_API_KEY || search), search_name: env.TAVILY_API_KEY ? 'Tavily' : clean(search?.value?.name, 120) || null,
      reason: !available ? 'Connect Venice AI in Studio to use automatic research and drafting.' : reason || null },
    email: { connected: Boolean(mailbox), account: mailbox ? MAILBOX : null, address: MAILBOX, choices,
      sending_enabled: Boolean(mailbox?.value?.allow_writes && /\/mcp\/v1\/?$/.test(mailbox.value.endpoint)),
      reason: !mailbox ? 'The outreach mailbox is not connected. ' + box.reason : !mailbox.value.allow_writes ? 'This mailbox currently allows reading only. Enable sending in Studio Connections.' : /v1self\/?$/.test(mailbox.value.endpoint) ? 'This Gmail connection supports reading. Use the full Gmail connection to enable sending.' : null }
  };
}
function decodeResult(result) {
  const content = result?.content ?? result;
  if (content?.isError || result?.isError) throw problem(502, 'SERVICE_REJECTED', 'The connected service did not complete this request. Check its connection before retrying.');
  if (content?.structured_truncated) throw problem(502, 'SERVICE_RESPONSE_TRUNCATED', 'The service response was too large. Narrow the search and try again.');
  if (content?.structuredContent && typeof content.structuredContent === 'object') return content.structuredContent;
  const blocks = Array.isArray(content?.content) ? content.content : Array.isArray(content) ? content : [];
  for (const block of blocks) {
    if (block?.type !== 'text') continue;
    try { const parsed = JSON.parse(block.text); if (parsed && typeof parsed === 'object') return parsed; } catch { /* A descriptive result is not structured data. */ }
  }
  if (content && typeof content === 'object' && !Array.isArray(content) && !('content' in content)) return content;
  throw problem(502, 'SERVICE_RESPONSE_INVALID', 'The service did not return readable records. No result has been invented.');
}
function parseJSON(text) {
  const value = clean(text, 50000).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { const result = JSON.parse(value); if (result && typeof result === 'object' && !Array.isArray(result)) return result; } catch {}
  throw problem(502, 'AI_RESPONSE_INVALID', 'The model did not return a usable result. No prospects were added or messages sent.');
}
// Venice's strongest models that keep nothing of what they read, best first. Other people's messages go through here.
// Venice adds and retires models often. Without any of these, Studio's own choice of Venice model takes over.
const MODELS = ['z-ai-glm-5-4', 'qwen-4-max', 'z-ai-glm-5-3', 'zai-org-glm-5-2'];
const BUSY = new Set(['MODEL_UNAVAILABLE', 'PROVIDER_UNAVAILABLE', 'PROVIDER_TIMEOUT', 'PROVIDER_RATE_LIMITED', 'OUTPUT_LIMIT', 'EMPTY_RESPONSE', 'STREAM_INTERRUPTED', 'AI_EMPTY_RESPONSE', 'AI_RESPONSE_INVALID']);
const effort = model => model.reasoning_effort_options?.includes('low') ? { reasoning_effort: 'low' } : {};
// Venice refuses everything once its credit is used up. Then RunPod answers, with the same GLM first, and only when that
// fails too the model on the owner's own Mac. Venice is asked first every time, so it all changes back by itself.
// local tells the caller that answers are slower now.
const HOSTED = ['glm-5.3', 'kimi-k2.6'];
const NO_CREDIT = new Set(['PROVIDER_ACCESS', 'PROVIDER_CREDITS']);
async function modelJSON(instructions, input, deps = {}) {
  try { return await veniceJSON(instructions, input, deps); }
  catch (error) {
    if (!NO_CREDIT.has(error.code) || !(deps.store || deps.db)) throw error;
    const messages = [{ role: 'system', content: instructions }, { role: 'user', content: JSON.stringify(input) }];
    try { return await hostedJSON(messages, deps); }
    catch (failed) { if (failed.code === 'DAY_LIMIT' || deps.signal?.aborted) throw failed; }
    deps.local?.();
    const answer = await (deps.localModel || require('./studio-local-model').ask)(messages, { store: storeFor(deps), signal: deps.signal || AbortSignal.timeout(120000) });
    return { value: parseJSON(answer.text), provider: 'local', model: answer.model, usage: {}, estimated_max_cost_usd: 0 };
  }
}
const hostedDeps = deps => ({ ...deps, env: deps.env || process.env, actor: actorFor(deps), store: storeFor(deps) });
async function hostedJSON(messages, deps) {
  const external = require('./studio-external-models'), all = hostedDeps(deps), { key, models } = await (deps.hosted || external.hosted)(HOSTED, all); let failed;
  for (const model of models) {
    try { return { value: parseJSON(await (deps.hostedChat || external.hostedChat)(model, key, { messages, max_tokens: 6000 }, all)), provider: 'runpod', model: model.model, usage: {}, estimated_max_cost_usd: 0 }; }
    catch (error) { failed = error; if (error.code === 'DAY_LIMIT' || deps.signal?.aborted) break; }
  }
  throw failed;
}
// Who answers now, asked before a search is paid for. Without an answer from anybody it stops here.
async function ready(deps = {}) {
  try { await (deps.provider || provider).catalog({ ...deps, catalogProvider: 'venice', requireRunnable: true }, deps.signal || AbortSignal.timeout(60000)); return 'venice'; }
  catch (error) {
    if (!NO_CREDIT.has(error.code) || !(deps.store || deps.db)) throw error;
    try { await (deps.hosted || require('./studio-external-models').hosted)(HOSTED, hostedDeps(deps)); return 'runpod'; } catch { /* The Mac is left. */ }
    deps.local?.(); await (deps.localAwake || require('./studio-local-model').awake)(storeFor(deps)); return 'local';
  }
}
async function veniceJSON(instructions, input, deps = {}) {
  const engine = deps.provider || provider;
  const signal = deps.signal || AbortSignal.timeout(60000);
  const messages = [{ role: 'system', content: instructions }, { role: 'user', content: JSON.stringify(input) }];
  const models = await engine.catalog({ ...deps, catalogProvider: 'venice', requireRunnable: true }, signal);
  const ready = MODELS.map(id => models.find(model => model.id === id)).filter(Boolean), choices = [
    ...ready.map(model => ({ mode: 'fixed_paid', model_id: model.id, ...effort(model) })), { mode: 'auto_paid', provider_scope: 'venice' }];
  let failed = null, tries = 0;
  for (const choice of choices) {
    // One more model when the first is down or answers with something unusable. Two paid tries at most.
    if (tries === 2 || signal.aborted) break;
    let route;
    try { route = engine.selectRoute({ models, routing: { ...choice, allow_paid: true, budget_usd: null }, requirements: { context_tokens: provider.estimateContextTokens(messages) }, task: instructions }); }
    catch (error) { failed ||= error; continue; }
    // A model that thinks first spends part of this on thinking.
    route.max_tokens = Math.min(route.max_tokens, 6000); tries++;
    try {
      // Check the selected route's published pricing before spending existing credits.
      const estimate = engine.estimateCost(route, messages);
      const response = await engine.streamTurn({ route, messages, signal }, deps);
      const text = response?.assistant?.content ?? response?.text;
      if (typeof text !== 'string' || !text.trim()) throw problem(502, 'AI_EMPTY_RESPONSE', 'The model returned no content. No messages were sent.');
      return { value: parseJSON(text), provider: route.provider, model: route.model_id, usage: response.usage || {}, estimated_max_cost_usd: estimate };
    } catch (error) { failed = error; if (!BUSY.has(error.code)) break; }
  }
  throw failed;
}
function normalizeSources(payload, maximum) {
  const candidates = payload?.results || payload?.web?.results || payload?.data?.results || payload?.data?.web || [];
  if (!Array.isArray(candidates)) throw problem(502, 'SEARCH_RESPONSE_INVALID', 'The search connection did not return source records.');
  const seen = new Set(), rows = [];
  for (const row of candidates) {
    const url = publicURL(row?.url); if (!url || seen.has(url)) continue;
    seen.add(url); rows.push({ url, title: clean(row.title, 200), text: clean(row.content || row.description || row.snippet || row.text, 5000) });
    if (rows.length >= maximum) break;
  }
  return rows;
}
async function searchSources(query, maximum, deps) {
  const env = deps.env || process.env;
  if (env.TAVILY_API_KEY) {
    const response = await (deps.fetchImpl || fetch)('https://api.tavily.com/search', { method: 'POST', redirect: 'error',
      headers: { Authorization: 'Bearer ' + env.TAVILY_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, search_depth: 'basic', max_results: maximum, topic: 'general', include_answer: false, include_raw_content: false }), signal: deps.signal || AbortSignal.timeout(20000) });
    if (!response.ok) throw problem(502, 'SEARCH_UNAVAILABLE', 'Tavily could not complete this search. Check its connection and remaining credits.');
    return normalizeSources(await response.json(), maximum);
  }
  const rows = (await accountRows(deps)).filter(row => searchAccount(row) && usable(row)).sort((a, b) => searchRank(a) - searchRank(b));
  if (!rows.length) throw problem(409, 'SEARCH_NOT_CONNECTED', 'Connect your search service in Studio to discover current prospects. AI drafting is available independently.');
  // A sign-in can end and a free limit can run out while the account still counts as connected. Then the next one is
  // asked, and the one that failed rests for ten minutes, unless all of them do.
  const awake = rows.filter(row => !(resting.get(row.key) > Date.now())); let failed = null;
  for (const row of awake.length ? awake : rows) {
    try { const found = await searchWith(row, query, maximum, deps); resting.delete(row.key); return found; }
    catch (error) { failed = error; if (deps.signal?.aborted) break; resting.set(row.key, Date.now() + 10 * 60000); }
  }
  throw failed;
}
const resting = new Map();
async function searchWith(row, query, maximum, deps) {
  const client = deps.connections || connections;
  const catalog = await client.toolList(row.key, { ...deps, actor: actorFor(deps) });
  const tool = catalog.tools.find(item => item.read_only && /(?:tavily.?search|brave_web_search|web_search|^firecrawl_search$|^search$)/i.test(item.name));
  if (!tool) throw problem(409, 'SEARCH_TOOL_UNAVAILABLE', 'The search connection does not expose a supported read-only web search tool.');
  const props = tool.input_schema?.properties || {}, args = {};
  if (props.query) args.query = query; else if (props.q) args.q = query; else throw problem(409, 'SEARCH_TOOL_UNAVAILABLE', 'This search tool needs a different input format. Check the Studio connection.');
  // Each service has its own most.
  for (const name of ['max_results', 'count', 'numResults', 'limit']) if (props[name]) args[name] = Math.min(maximum, Number(props[name].maximum) || maximum);
  if (props.objective) args.objective = 'Find public web pages that answer this search: ' + query;
  if (props.search_depth) args.search_depth = 'basic';
  if (props.topic) args.topic = 'general';
  return normalizeSources(decodeResult(await client.invoke(row.key, tool.name, args, { ...deps, actor: actorFor(deps) })), maximum);
}
function verifiedLeads(value, sources, maximum) {
  const leads = [], seen = new Set(), observed = new Map(sources.map(row => [row.url, row]));
  const words = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  for (const input of Array.isArray(value.leads) ? value.leads : []) {
    const url = publicURL(input.source_url || input.url), source = observed.get(url), name = clean(input.name, 150);
    if (!source || !name || !words(name) || !(' ' + words(source.title + ' ' + source.text) + ' ').includes(' ' + words(name) + ' ')) continue;
    const requested = clean(input.email, 254).toLowerCase();
    const matches = [...source.text.matchAll(/[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}/g)].map(match => match[0].toLowerCase());
    const email = EMAIL.test(requested) && matches.includes(requested) ? requested : '';
    const key = (email || url + ':' + name).toLowerCase(); if (seen.has(key)) continue;
    seen.add(key);
    const evidenceAt = email ? source.text.toLowerCase().indexOf(email) : Math.max(0, source.text.toLowerCase().indexOf(name.toLowerCase()));
    const excerptStart = Math.max(0, evidenceAt - 180);
    leads.push({ name, email, url, platform: platformOf(url),
      niche: clean(input.niche, 180), notes: clean(input.reason || input.notes, 1000), source_url: url, source_title: source.title,
      source_excerpt: source.text.slice(excerptStart, excerptStart + 650), discovered_at: new Date().toISOString(), contact_verified: Boolean(email),
      contact_verification: email ? 'Address appears in the retrieved source; permission to contact is not established.' : 'No verified email address in the retrieved source.' });
    if (leads.length >= maximum) break;
  }
  return leads;
}
function mailboxData(result, operation) {
  if (result?.denied || result?.content?.denied) return { cancelled: true, sent: false };
  const value = decodeResult(result);
  if (operation === 'email_send') {
    const record = value.message || value;
    if (typeof record.id !== 'string' || !record.id) throw problem(502, 'SEND_UNCONFIRMED', 'Email delivery could not be confirmed. Check Gmail Sent before trying again.');
    return { sent: true, receipt: { id: clean(record.id, 200), thread_id: clean(record.threadId, 200), url: publicURL(record.viewUrl), completed_at: new Date().toISOString() } };
  }
  const message = row => ({ id: clean(row.id, 200), from: clean(row.sender, 500), to: Array.isArray(row.toRecipients) ? row.toRecipients.map(item => clean(item, 254)).join(', ') : '',
    subject: clean(row.subject, 500), body: clean(row.plaintextBody || row.snippet, 30000), date: clean(row.date, 100), unread: Array.isArray(row.labelIds) && row.labelIds.includes('UNREAD'), outgoing: Array.isArray(row.labelIds) && row.labelIds.includes('SENT') });
  if (operation === 'email_thread') {
    const thread = value.thread || value;
    if (!thread.id || !Array.isArray(thread.messages)) throw problem(502, 'MAIL_RESPONSE_INVALID', 'Gmail did not return the requested thread.');
    const messages = thread.messages.slice(-50).map(message);
    const output = { thread: { id: clean(thread.id, 200), subject: messages.at(-1)?.subject || '', messages, url: publicURL(thread.viewUrl) } };
    if (thread.messages.length > messages.length) output.thread.truncated = true;
    while (Buffer.byteLength(JSON.stringify(output), 'utf8') > 48000 && messages.length > 1) { messages.shift(); output.thread.truncated = true; }
    if (Buffer.byteLength(JSON.stringify(output), 'utf8') > 48000) {
      messages[0].body = messages[0].body.slice(0, 8000); messages[0].truncated = true; output.thread.truncated = true;
    }
    return output;
  }
  const threads = Array.isArray(value.threads) ? value.threads : Object.keys(value).length === 0 ? [] : null;
  if (!threads) throw problem(502, 'MAIL_RESPONSE_INVALID', 'Gmail did not return a readable thread list.');
  const output = { threads: threads.slice(0, 25).map(thread => {
    const last = Array.isArray(thread.messages) ? thread.messages.at(-1) || {} : {}, item = message(last);
    return { id: clean(thread.id, 200), subject: item.subject, from: item.from, snippet: clean(last.snippet, 1000), date: item.date, unread: item.unread, url: publicURL(thread.viewUrl) };
  }).filter(thread => thread.id), next_page_token: clean(value.nextPageToken, 1500) || null };
  while (Buffer.byteLength(JSON.stringify(output), 'utf8') > 48000 && output.threads.length > 1) { output.threads.pop(); output.truncated = true; }
  if (threads.length > 25) output.truncated = true;
  return output;
}
function envelope(row) {
  if (row.value.status === 'completed' || row.value.status === 'cancelled') return row.value.result;
  if (row.value.status === 'waiting_confirmation') return { pending: true, request_id: row.value.request_id, provider_confirmation: row.value.provider_confirmation };
  if (row.value.status === 'failed') throw problem(409, 'REQUEST_FAILED', 'This mailbox request failed before completion. Start a new request after checking the connection.');
  throw problem(409, row.value.status === 'uncertain' ? 'SEND_UNCONFIRMED' : 'REQUEST_IN_PROGRESS', row.value.status === 'uncertain'
    ? 'This message may already have been sent. Check Gmail Sent before starting another send.' : 'This mailbox request is already in progress. Refresh its status before retrying.');
}
async function runMailJob(row, deps, inputResponses) {
  const store = storeFor(deps), client = deps.connections || connections, saved = row.value;
  let result;
  try {
    // Looked at once more right before the action: a new sign-in since then may be another mailbox.
    const box = await outreachMailbox(deps);
    if (box.row?.key !== saved.connection_id || box.print !== saved.mailbox) throw Object.assign(problem(409, 'MAIL_CHANGED', 'The outreach mailbox changed, so nothing was sent. Start again.'), { effect_not_started: true });
    result = await client.invoke(saved.connection_id, saved.tool_name, saved.arguments, { ...deps, actor: actorFor(deps), run_id: saved.request_id, step_id: 'marketing-mail',
      ...(inputResponses ? { provider_continuation: { ...saved.provider_continuation, input_responses: inputResponses } } : {}) });
    if (result.provider_confirmation) {
      const value = { ...saved, status: 'waiting_confirmation', provider_confirmation: result.provider_confirmation, provider_continuation: result.provider_continuation };
      // Google asks although it was allowed for good: that permission has ended.
      if (saved.operation === 'email_send') await alterMailbox(deps, box => { if (!box.always) return false; delete box.always; }).catch(() => {});
      const pending = await store.recordPut({ namespace: 'job', key: row.key, version: row.version, value });
      return envelope(pending);
    }
    const output = mailboxData(result, saved.operation);
    await store.recordPut({ namespace: 'job', key: row.key, version: row.version,
      value: { kind: 'marketing_mail', request_id: saved.request_id, fingerprint: saved.fingerprint, status: output.cancelled ? 'cancelled' : 'completed', result: output, finished_at: new Date().toISOString() } });
    return output;
  } catch (error) {
    // No automatic resend after an ambiguous provider or persistence failure.
    const uncertain = saved.operation === 'email_send' && !result?.provider_confirmation && error.effect_not_started !== true;
    try { await store.recordPut({ namespace: 'job', key: row.key, version: row.version,
      value: { ...saved, status: uncertain ? 'uncertain' : 'failed', finished_at: new Date().toISOString() } }); } catch {}
    if (uncertain) throw problem(502, 'SEND_UNCONFIRMED', 'Email delivery could not be confirmed. Check Gmail Sent before trying again.');
    throw error;
  }
}
async function email(operation, body, deps) {
  const client = deps.connections || connections;
  const { row: mailbox, print } = await readyMailbox(deps);
  let name, args;
  if (operation === 'email_send') {
    const to = body.to, subject = body.subject, text = body.body;
    const invalidText = value => typeof value !== 'string' || !value.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
    if (invalidText(to) || to.length > 254 || !EMAIL.test(to) || /[\r\n]/.test(to) || invalidText(subject) || subject.length > 200 || /[\r\n]/.test(subject) || invalidText(text) || text.length > 10000 || body.reviewed !== true) throw problem(400, 'EMAIL_INPUT', 'Review the recipient, subject and message before sending. Use a subject up to 200 characters and a message up to 10,000 characters.');
    if (!mailbox.value.allow_writes || /v1self\/?$/.test(mailbox.value.endpoint)) throw problem(403, 'MAIL_READ_ONLY', 'This Gmail connection does not allow sending. Enable the sending grant in Studio Connections.');
    // Do-not-contact holds for every email, an answer inside a conversation included.
    const contacts = require('./outreach-contacts'), stopped = () => problem(409, 'DO_NOT_CONTACT', 'This person asked not to be contacted.');
    if (await contacts.blocked(storeFor(deps), to)) throw stopped();
    // An answer says who it is for. They may write from another address than the blocked one, and two records can share
    // an address, so the saved list is asked too.
    if (body.lead_id) {
      const outreach = require('./affiliate-outreach'), work = await outreach.currentWorkspace(deps), lead = (work.leads || []).find(row => row.id === body.lead_id);
      if (outreach.listed(work, to) || lead && (lead.do_not_contact === true || lead.email && (outreach.listed(work, lead.email) || await contacts.blocked(storeFor(deps), lead.email)))) throw stopped();
    }
    name = 'send_message'; args = { to: [to], subject, body: text, includeSignature: false };
    if (body.thread_id) {
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(body.thread_id)) throw problem(400, 'EMAIL_INPUT', 'Choose a valid email thread.');
      args.replyThreadId = body.thread_id;
    }
  } else if (operation === 'email_thread') {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(body.thread_id || '')) throw problem(400, 'EMAIL_INPUT', 'Choose a valid email thread.');
    name = 'get_thread'; args = { threadId: body.thread_id, messageFormat: 'PLAIN_TEXT' };
  } else { name = 'search_threads'; args = { query: clean(body.query, 1800) || 'in:inbox', pageSize: 25, view: 'THREAD_VIEW_SUMMARY' };
    if (body.page_token) args.pageToken = clean(body.page_token, 1500);
  }
  const requestId = body.request_id || (operation === 'email_send' ? '' : randomUUID());
  if (!UUID.test(requestId)) throw problem(400, 'REQUEST_ID_REQUIRED', 'A unique request identifier is required before sending.');
  const store = storeFor(deps), key = 'marketing-mail:' + requestId, fingerprint = digest({ connection_id: mailbox.key, operation, args });
  const previous = await store.recordGet({ namespace: 'job', key });
  if (previous) {
    if (previous.value.fingerprint !== fingerprint) throw problem(409, 'REQUEST_CHANGED', 'This request already belongs to different message details. Start a new reviewed message.');
    return envelope(previous);
  }
  const listed = await client.toolList(mailbox.key, { ...deps, actor: actorFor(deps) });
  const tool = listed.tools.find(item => item.name === name);
  if (!tool || (operation !== 'email_send' && !tool.read_only)) throw problem(409, 'MAIL_TOOL_UNAVAILABLE', 'The connected Gmail account does not expose this action with its current permissions.');
  require('./studio-agent').validateArgs(args, tool.input_schema);
  const row = await store.recordPut({ namespace: 'job', key, version: null,
    value: { kind: 'marketing_mail', request_id: requestId, fingerprint, operation, connection_id: mailbox.key, mailbox: print, tool_name: name, arguments: args,
      // An email nobody asked for says whom it is for, so that it can be taken back when they answer or join first.
      ...(operation === 'email_send' && body.outreach_to ? { outreach_to: clean(body.outreach_to, 100) } : {}), status: 'running', created_at: new Date().toISOString() } });
  return runMailJob(row, deps);
}
// Google's question about an email that waits, so the page can show it with Google's own choices. Nothing is answered here.
async function pendingEmail(body, deps) {
  if (!UUID.test(body?.request_id || '')) throw problem(400, 'EMAIL_CONFIRMATION', 'Choose the pending mailbox request.');
  const row = await storeFor(deps).recordGet({ namespace: 'job', key: 'marketing-mail:' + body.request_id }), asked = row?.value.provider_confirmation;
  if (row?.value.status !== 'waiting_confirmation' || Date.parse(asked?.expires_at || '') <= Date.now()) throw problem(409, 'EMAIL_CONFIRMATION', 'This question from Google is no longer open. Ask Google again with the next email.');
  return envelope(row);
}
async function confirmEmail(body, deps) {
  if (!UUID.test(body.request_id || '')) throw problem(400, 'EMAIL_CONFIRMATION', 'Choose the pending mailbox request.');
  const store = storeFor(deps), key = 'marketing-mail:' + body.request_id;
  const row = await store.recordGet({ namespace: 'job', key });
  if (!row || row.value.status !== 'waiting_confirmation') throw problem(409, 'EMAIL_CONFIRMATION', 'This mailbox confirmation is no longer pending.');
  const { responses, denied } = require('./studio-elicitation').validateResponses(row.value.provider_confirmation.forms, body.responses);
  if (denied) {
    // An explicit denial never retries the network action or selects a fallback.
    const result = { cancelled: true, sent: false };
    await store.recordPut({ namespace: 'job', key, version: row.version, value: { kind: 'marketing_mail', request_id: body.request_id, fingerprint: row.value.fingerprint, status: 'cancelled', result, finished_at: new Date().toISOString() } });
    return result;
  }
  // They may have asked us to stop while this email waited for the mailbox. Then it is cancelled, not sent.
  const to = row.value.operation === 'email_send' ? row.value.arguments?.to?.[0] : '', outreach = require('./affiliate-outreach');
  const take_back = async (code, why) => {
    await store.recordPut({ namespace: 'job', key, version: row.version, value: { kind: 'marketing_mail', request_id: body.request_id, fingerprint: row.value.fingerprint, status: 'cancelled', result: { cancelled: true, sent: false }, finished_at: new Date().toISOString() } });
    throw problem(409, code, why);
  };
  const work = to ? await outreach.currentWorkspace(deps) : {};
  if (to && (await require('./outreach-contacts').blocked(store, to) || outreach.listed(work, to))) await take_back('DO_NOT_CONTACT', 'This person asked not to be contacted.');
  // A first message, a follow-up or a reminder is out of date once they joined or wrote to us, under whatever record.
  if (to && row.value.outreach_to) {
    const same = value => String(value || '').trim().toLowerCase(), people = (work.leads || []).filter(lead => lead.id === row.value.outreach_to || same(lead.email) === same(to));
    const partners = await outreach.joined(deps).then(found => found.partners.map(item => item.lead_id), () => []);
    if (people.some(lead => lead.partner_code || lead.stage === 'Partner' || partners.includes(lead.id))) await take_back('PERSON_JOINED', 'They have joined the affiliate program in the meantime, so this email was not sent.');
    if (people.some(lead => lead.reply_pending || Date.parse(lead.replied_at) > Date.parse(row.value.created_at))) await take_back('PERSON_ANSWERED', 'They wrote to us in the meantime, so this email was not sent. Read their answer first.');
  }
  const claimed = await store.recordPut({ namespace: 'job', key, version: row.version, value: { ...row.value, status: 'running' } });
  const result = await runMailJob(claimed, deps, responses);
  // Google's own “always allow” ends after 90 days, so the day it was given is kept.
  const choice = Object.values(responses).map(item => Object.values(item.content || {})[0]).find(value => /_ALWAYS$/.test(value || ''));
  if (result.sent && choice) await alterMailbox(deps, box => { box.always = { at: new Date().toISOString(), id: row.value.connection_id, choice }; }).catch(() => {});
  return result;
}
module.exports = { ready, MAILBOX, MAILBOX_KEY, signIn, outreachMailbox, verifyMailbox, chooseMailbox, status, email, pendingEmail, confirmEmail, verifiedLeads, normalizeSources, decodeResult, mailboxData, modelJSON, MODELS, effort, searchSources, storeFor, publicURL, platformOf, PLATFORMS, clean, problem, EMAIL };
