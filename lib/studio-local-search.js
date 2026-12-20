'use strict';

const connections = require('./studio-connections');
const transport = require('./studio-mcp');
const { publicUrl, problem } = require('./studio-network');

const tool = 'tavily_search';
const sensitive = /(?:\b(?:bearer\s+|(?:sk|tvly|ghp|github_pat|sk_live)[-_])[\w.-]{8,}|(?:password|token|secret|api[-_ ]?key)\s*[:=]\s*\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i;
const unavailable = () => problem('LOCAL_SEARCH_UNAVAILABLE', 'Web search could not complete. Check Tavily in Studio’s connected accounts and try again.', 503);
const needsConnection = () => problem('LOCAL_SEARCH_CONNECTION', 'Enable a connected, free Tavily search service in Studio Plugins.', 409);
function official(endpoint) {
  try {
    const url = publicUrl(endpoint);
    return url.origin === 'https://mcp.tavily.com' && /^\/mcp\/?$/.test(url.pathname);
  } catch { return false; }
}
function compact(value, limit) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim().slice(0, limit) : '';
}

// Both Tavily's structured results and its text-only MCP format carry snippets.
// Return no raw provider response, request IDs, generated answers or credentials.
function sourcesFor(result) {
  if (!result || result.isError || result.denied) throw unavailable();
  const seen = new Set(), sources = [];
  function add(row) {
    if (sources.length >= 4 || typeof row?.url !== 'string' || row.url.length > 2048) return;
    let url;
    try { url = publicUrl(row.url.split('#')[0]); } catch { return; }
    if (seen.has(url.href) || [...url.searchParams.keys()].some(k => /token|signature|auth|secret|key|password|^sig$/i.test(k))) return;
    const title = compact(row.title, 130) || url.hostname;
    const snippet = compact(row.content || row.snippet, 480);
    if (!snippet || sensitive.test([title, snippet, url.href].join(' '))) return;
    seen.add(url.href);
    sources.push({ title, url: url.href, snippet });
  }
  function structured(data) {
    const rows = Array.isArray(data) ? data : data?.results;
    if (Array.isArray(rows)) rows.slice(0, 20).forEach(add);
    else if (data?.url) add(data);
  }
  structured(result.structuredContent);
  for (const block of result.content || []) {
    if (sources.length >= 4) break;
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    const text = block.text.replace(/\r\n/g, '\n').trim();
    try { structured(JSON.parse(text)); continue; } catch {}
    // Some providers omit Title or include an ID between Title and URL.
    const headers = [...text.matchAll(/^(?:Title: ([^\n]*)\n)?(?:ID: [^\n]*\n)?URL: (https?:\/\/\S+)\nContent: /gm)];
    headers.forEach((match, index) => {
      const snippet = text.slice(match.index + match[0].length, headers[index + 1]?.index);
      add({ title: match[1], url: match[2], content: snippet.split(/\n(?:Raw Content|Favicon|Images):/)[0] });
    });
  }
  if (!sources.length) throw problem('LOCAL_SEARCH_EMPTY', 'Tavily returned no usable sources. Try a more specific public search.', 502);
  return sources;
}

async function search(value, deps) {
  // Treat the browser as untrusted. A direct request must never bypass the
  // public-keyword restriction, even with a valid owner session.
  const privateTerms = /(?:@|https?:|www\.|\b[\w-]+\.[a-z]{2,}\b|[\w-]{28,}|(?:\d[\s().-]*){7,}|\b[a-z]\d[a-z][ -]?\d[a-z]\d\b|\b(?:i|we|my|mine|our|ours|remember|recall|private|saved notes?|client|coworker|friend|email|contact|inbox|family|calendar|chats?|messages?|conversations?|discussions?|password|passcode|bearer|token|secret|api[-_ ]?key|credential|customer|employee|medical record|invoice|passport|address|credit card|phone number|order number|postal code|zip code|date of birth|username|confidential|ssn|verification code|access code|sk[-_]|tvly-|ghp_)\b|\b\d{1,6}\s+(?:[\p{L}\d.'-]+\s+){1,5}(?:street|st|ave|avenue|rd|road|dr|drive|lane|ln|boulevard|blvd|way|court|ct)\b)/iu;
  if (typeof value !== 'string' || value.trim().length < 2 || value.length > 120 ||
      value.trim().split(/\s+/).length > 10 || !/^[\p{L}\p{M}\p{N} ,.()+#%&'’\-]+$/u.test(value) ||
      sensitive.test(value) || privateTerms.test(value)) {
    throw problem('LOCAL_SEARCH_QUERY', 'Use up to 10 public keywords without personal information, links or credentials.', 400);
  }
  const query = value.trim();
  const store = connections.storage(deps);
  const [prefs, rows] = await Promise.all([store.getSettings(), store.recordList({ namespace: 'connection', prefix: '', limit: 200 })]);
  const enabled = settings => Array.isArray(settings?.value?.enabled_connection_ids) ? settings.value.enabled_connection_ids : [];
  const ids = enabled(prefs);
  const eligible = row => row?.value?.state === 'connected' && row.value.cost_kind === 'free' && official(row.value.endpoint);
  const record = rows.find(row => (!deps.searchConnectionId || row.key===deps.searchConnectionId) && ids.includes(row.key) && eligible(row));
  if (!record) throw needsConnection();
  const signal = deps.signal ? AbortSignal.any([deps.signal, AbortSignal.timeout(16000)]) : AbortSignal.timeout(16000);
  const mcp = deps.mcp || transport;
  // Keep Studio's tool discovery, argument validation, versioned credentials,
  // access rules and cost checks. Also pin the actual destination at dispatch.
  const bound = {
    async listTools(config, options) {
      if (!official(config.endpoint)) throw needsConnection();
      return mcp.listTools(config, options);
    },
    async callTool(config, name, args, options) {
      const [settings, current] = await Promise.all([store.getSettings(), store.recordGet({ namespace: 'connection', key: record.key })]);
      if (signal.aborted || name !== tool || !official(config.endpoint) || !eligible(current) ||
          current.value.endpoint !== record.value.endpoint || current.value.auth_type !== record.value.auth_type ||
          current.value.authorization_id !== record.value.authorization_id || !enabled(settings).includes(record.key)) throw needsConnection();
      return mcp.callTool(config, name, args, options);
    }
  };
  let response;
  try {
    response = await connections.invoke(record.key, tool, { query, search_depth: 'basic', max_results: 4 }, { ...deps, signal, mcp: bound, localSearchOnly: record.key });
  } catch (error) {
    if (['CONFLICT', 'LOCAL_SEARCH_CONNECTION', 'CONNECTION_AUTH_REQUIRED', 'TOOL_COST_NOT_AUTHORIZED', 'TOOL_NOT_ALLOWED'].includes(error.code)) throw needsConnection();
    throw unavailable();
  }
  return { sources: sourcesFor(response.content) };
}

module.exports = { search };
