'use strict';

const connections = require('./studio-connections');
const transport = require('./studio-mcp');
const { publicUrl, problem } = require('./studio-network');

const tool = 'tavily_search';
const sensitive = /(?:\b(?:bearer\s+|(?:sk|tvly|ghp|github_pat|sk_live)[-_])[\w.-]{8,}|(?:password|token|secret|api[-_ ]?key)\s*[:=]\s*\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i;
const unavailable = () => problem('LOCAL_SEARCH_UNAVAILABLE', 'Web search could not complete. Check Tavily in Studio’s connected accounts and try again.', 503);
const needsConnection = () => problem('LOCAL_SEARCH_CONNECTION', 'Enable a connected, free Tavily search service in Studio Connections.', 409);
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
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\x00-\x1f\x7f]/.test(value) || sensitive.test(value)) {
    throw problem('LOCAL_SEARCH_QUERY', 'Use a public search of up to 256 characters without email addresses or credentials.', 400);
  }
  const query = value.trim();
  const store = connections.storage(deps);
  const [prefs, rows] = await Promise.all([store.getSettings(), store.recordList({ namespace: 'connection', prefix: '', limit: 100 })]);
  const enabled = settings => Array.isArray(settings?.value?.enabled_connection_ids) ? settings.value.enabled_connection_ids : [];
  const ids = enabled(prefs);
  const eligible = row => row?.value?.state === 'connected' && row.value.cost_kind === 'free' && official(row.value.endpoint);
  const record = rows.find(row => ids.includes(row.key) && eligible(row));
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
    response = await connections.invoke(record.key, tool, { query, search_depth: 'basic', max_results: 4 }, { ...deps, signal, mcp: bound });
  } catch (error) {
    if (['CONFLICT', 'LOCAL_SEARCH_CONNECTION', 'CONNECTION_AUTH_REQUIRED', 'TOOL_COST_NOT_AUTHORIZED', 'TOOL_NOT_ALLOWED'].includes(error.code)) throw needsConnection();
    throw unavailable();
  }
  return { sources: sourcesFor(response.content) };
}

module.exports = { search };
