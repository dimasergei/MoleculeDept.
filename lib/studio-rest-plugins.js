'use strict';
const brand = require('../config/brand.json');

const network = require('./studio-network');
const TOKEN = /^[\x21-\x7e]{1,16000}$/;
const UUID = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const ACCOUNT = '^[a-zA-Z0-9_-]{1,120}$';
const LIMIT = { type: 'integer', minimum: 1, maximum: 50 };
const OFFSET = { type: 'integer', minimum: 0, maximum: 1000000 };
const POSITIVE_ID = { type: 'integer', minimum: 1 };
const DOCKER_NAME = { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{0,254}$' };
const PACKAGE_NAME = { type: 'string', pattern: '^[A-Za-z0-9@._/-]{1,214}$' };
const PYPI_PROJECT = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,213}$' };
const PACKAGE_VERSION = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9.!+_-]{0,127}$' };

function invalidResponse() {
  return network.problem('PLUGIN_INVALID_RESPONSE', 'The provider returned an unexpected read response.', 502);
}
function pick(row, fields, token) {
  const result = {};
  for (const field of fields) {
    const value = row?.[field];
    if (typeof value === 'string') result[field] = (token ? value.replaceAll(token, '[redacted]') : value).slice(0, 240);
    else if (value === null || typeof value === 'boolean' || Number.isFinite(value)) result[field] = value;
  }
  return result;
}
function hasId(value) {
  return typeof value === 'string' ? value.length > 0 : Number.isSafeInteger(value) && value > 0;
}
function rows(data, idKey, fields, limit, token) {
  if (!Array.isArray(data)) throw invalidResponse();
  const values = data.slice(0, limit);
  if (values.some(row => !hasId(row?.[idKey]))) throw invalidResponse();
  return values.map(row => pick(row, [idKey, ...fields], token));
}
function byQuery(endpoint, parameters) {
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.href;
}
function read(name, title, description, properties, required, url, select, options = {}) {
  return { name, title, description, input_schema: { type: 'object', properties, required, additionalProperties: false },
    read_only: true, destructive: false, idempotent: true, url, select, ...options };
}
function modelProvider(id, name, endpoint) {
  return { id, name, endpoint, testArgs: { limit: 1 }, tools: [
    read('list_models', 'List ' + name + ' models', 'Read model IDs and context metadata available to this account.', { limit: LIMIT }, [],
      () => endpoint, (data, args, token) => {
        const models = rows(data?.data, 'id', ['owned_by', 'context_window', 'max_completion_tokens', 'active'], args.limit ?? 25, token);
        return { models, total_returned_by_provider: data.data.length };
      })
  ] };
}

const braintrustEndpoint = 'https://api.braintrust.dev/v1/project';
const fireworksEndpoint = 'https://api.fireworks.ai/v1/accounts';
const openRouterEndpoint = 'https://openrouter.ai/api/v1/key';
const articlesEndpoint = 'https://api.babylovegrowth.ai/api/integrations/v1/articles';
const manyChatEndpoint = 'https://api.manychat.com/fb/page/getInfo';
const printfulEndpoint = 'https://api.printful.com/stores';
const dockerHubEndpoint = 'https://hub.docker.com/v2/namespaces/';
const npmRegistry = 'https://registry.npmjs.org/';
const npmSearchEndpoint = npmRegistry + '-/v1/search';
const pypiRegistry = 'https://pypi.org/pypi/';
const figmaMe = 'https://api.figma.com/v1/me';
const figmaFileKey = { type:'string', minLength:1, maxLength:128, pattern:'^[A-Za-z0-9_-]+$' };
const figmaNodeId = { type:'string', minLength:3, maxLength:160, pattern:'^[I0-9:;-]+$' };
function figmaNodeKey(id) {
  // Share links encode 12:34 as 12-34. Instances may have compound IDs.
  const key = id.replaceAll('-', ':');
  if (!/^I?[0-9]+:[0-9]+(?:;[0-9]+:[0-9]+)*$/.test(key)) {
    throw network.problem('INVALID_TOOL_ARGUMENTS','Use the node ID from the Figma link.');
  }
  return key;
}
function figmaLayer(layer, token) {
  if (!hasId(layer?.id) || typeof layer.type !== 'string') throw invalidResponse();
  const summary = pick(layer, ['id','name','type','visible','componentId','layoutMode','itemSpacing','paddingTop','paddingRight','paddingBottom','paddingLeft','cornerRadius','characters'], token);
  if (layer.absoluteBoundingBox) summary.bounds = pick(layer.absoluteBoundingBox,['x','y','width','height'],token);
  if (layer.style) summary.typography = pick(layer.style,['fontFamily','fontWeight','fontSize','lineHeightPx','letterSpacing','textAlignHorizontal'],token);
  const paint = Array.isArray(layer.fills) && layer.fills.find(fill => fill?.type === 'SOLID' && fill.visible !== false);
  if (paint?.color) summary.fill = pick(paint.color,['r','g','b','a'],token);
  return summary;
}
function figmaOutline(layer, args, token) {
  const summary = figmaLayer(layer, token), children = layer.children ?? [];
  if (!Array.isArray(children)) throw invalidResponse();
  const start = args.offset ?? 0;
  const items = children.slice(start, start + (args.limit ?? 25)).map(child => figmaLayer(child, token));
  return { ...summary, children:items, total_children:children.length,
    next_offset:start+items.length < children.length ? start+items.length : null };
}
const ahrefsPublicEndpoint = 'https://api.ahrefs.com/v3/public/domain-rating-free';
const ahrefsTopDomainsEndpoint = 'https://api.ahrefs.com/v3/public/domain-rating-top-domains';
const ahrefsDomain = { type: 'string', minLength: 4, maxLength: 253, pattern: '^[A-Za-z0-9.-]+$' };
const ahrefsRank = { type: 'integer', minimum: 1, maximum: 1000000 };
const ahrefsAttribution = Object.freeze({
  attribution: 'Domain Rating by Ahrefs', attribution_url: 'https://ahrefs.com/',
  license: 'https://ahrefs.com/legal/domain-rating-license'
});
function publicDomain(value) {
  // Domain Rating compares public sites. A bare hostname avoids forwarding
  // credentials, query parameters, fragments, paths or local network names.
  if (typeof value !== 'string' || !/^[a-z0-9.-]{4,253}$/i.test(value) ||
      value.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
    throw network.problem('INVALID_TOOL_ARGUMENTS', 'Enter a public domain name, without a path or URL.');
  }
  try { return network.publicUrl('https://' + value).hostname; }
  catch { throw network.problem('INVALID_TOOL_ARGUMENTS', 'Enter a public domain name, without a path or URL.'); }
}
function domainRating(value) {
  if (!Number.isFinite(value) || value < 0 || value > 100) throw invalidResponse();
  return value;
}
function ahrefsRankRange(args) {
  const from = args.from ?? 1, limit = args.limit ?? 25, to = from + limit - 1;
  if (to > 1000000) throw network.problem('INVALID_TOOL_ARGUMENTS', 'The final rank must be at most 1,000,000.');
  return { from, to };
}
const articleFields = ['title', 'slug', 'meta_description', 'languageCode', 'published_at', 'published', 'published_url'];
const npmFields = ['version', 'description', 'license'];
function dockerRepository(args) {
  return dockerHubEndpoint + encodeURIComponent(args.namespace ?? 'library') + '/repositories/' + encodeURIComponent(args.repository);
}
function npmPackage(args) {
  if (!/^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(args.package)) {
    throw network.problem('INVALID_TOOL_ARGUMENTS', 'Enter a package name such as react or @types/node.');
  }
  return npmRegistry + encodeURIComponent(args.package) + '/' + encodeURIComponent(args.version ?? 'latest');
}
// Fixed, documented metadata operations. Neither setup nor tool calls can
// choose an origin, purchase usage, start inference, or specify a credential.
const providers = [
  // Verify only the account on save. File and node reads use Figma's more
  // limited Tier 1 quota and are deferred until the owner requests a design.
  { id:'figma-rest', name:'Figma', endpoint:figmaMe, testArgs:{},
    authorize:token => ({ 'X-Figma-Token':token }), tools:[
      read('figma_account','Check Figma account','Read the connected Figma user ID and handle.',
        {},[],() => figmaMe,(data,args,token) => {
          if (!hasId(data?.id) || typeof data.handle !== 'string') throw invalidResponse();
          return pick(data,['id','handle'],token);
        }),
      read('figma_file','List Figma pages','Read a design’s pages and node IDs. Use the file key after /design/ or /file/ in a Figma link. File requests use the plan’s quota.',
        {file_key:figmaFileKey,offset:OFFSET,limit:LIMIT},['file_key'],
        args => byQuery('https://api.figma.com/v1/files/'+encodeURIComponent(args.file_key),{depth:1}),
        (data,args,token) => {
          if (data?.document?.type !== 'DOCUMENT' || !Array.isArray(data.document.children)) throw invalidResponse();
          return {...pick(data,['name','version','lastModified','editorType'],token),document:figmaOutline(data.document,args,token)};
        },{maxBytes:4194304}),
      read('figma_node','Inspect Figma layer','Read a page, frame or layer, its layout, typography, first solid fill and immediate children. Use the file key and node-id from a Figma link. File requests use the plan’s quota.',
        {file_key:figmaFileKey,node_id:figmaNodeId,offset:OFFSET,limit:LIMIT},['file_key','node_id'],
        args => byQuery('https://api.figma.com/v1/files/'+encodeURIComponent(args.file_key)+'/nodes',{ids:figmaNodeKey(args.node_id),depth:1}),
        (data,args,token) => {
          const key = figmaNodeKey(args.node_id);
          if (!data?.nodes || typeof data.nodes !== 'object' || Array.isArray(data.nodes)) throw invalidResponse();
          const node = data.nodes[key];
          if (!node) throw network.problem('PLUGIN_RECORD_NOT_FOUND','Figma could not find that node in this file.',404);
          if (node.document?.id !== key) throw invalidResponse();
          return figmaOutline(node.document,args,token);
        },{maxBytes:4194304})
    ] },
  // The public endpoints are documented as zero-unit requests available on
  // free accounts. Keep the authenticated MCP and paid API routes separate.
  { id: 'ahrefs-free', name: 'Ahrefs Free', endpoint: ahrefsPublicEndpoint,
    testArgs: { target: new URL(brand.origin).host.replace(/^www\./,'') }, additionalChecks: [{ name: 'domain_rating_top_domains', args: { from: 1, limit: 1 } }],
    tools: [
      read('domain_rating_free', 'Read free Ahrefs Domain Rating', 'Read the current Ahrefs Domain Rating of a public domain. No API units are consumed. Attribute displayed results to Domain Rating by Ahrefs (https://ahrefs.com/).',
        { target: ahrefsDomain, version: { type: 'string', enum: ['dr3', 'dr4'] } }, ['target'],
        args => byQuery(ahrefsPublicEndpoint, { target: publicDomain(args.target), version: args.version ?? 'dr3', output: 'json' }),
        (data, args) => ({
          target: publicDomain(args.target), version: args.version ?? 'dr3',
          domain_rating: domainRating(data?.domain_rating?.domain_rating), ...ahrefsAttribution
        })),
      read('domain_rating_top_domains', 'Read free top Ahrefs Domain Rating domains', 'Read up to 50 domains by global Domain Rating rank, from 1 to 1,000,000. No API units are consumed. Attribute displayed results to Domain Rating by Ahrefs (https://ahrefs.com/).',
        { from: ahrefsRank, limit: LIMIT }, [],
        args => byQuery(ahrefsTopDomainsEndpoint, { ...ahrefsRankRange(args), output: 'json' }),
        (data, args, token) => {
          const range = ahrefsRankRange(args), limit = range.to - range.from + 1;
          if (!Array.isArray(data?.domains) || data.domains.length > limit) throw invalidResponse();
          const ranks = new Set();
          const domains = data.domains.map(row => {
            if (!Number.isSafeInteger(row?.rank) || row.rank < range.from || row.rank > range.to || ranks.has(row.rank) ||
                typeof row.domain !== 'string' || row.domain.includes(token)) throw invalidResponse();
            ranks.add(row.rank);
            let domain;
            try { domain = publicDomain(row.domain); } catch { throw invalidResponse(); }
            return { domain, rank: row.rank, domain_rating: domainRating(row.domain_rating) };
          });
          return { ...range, domains, ...ahrefsAttribution };
        })
    ] },
  { id: 'docker-hub', name: 'Docker Hub', endpoint: dockerHubEndpoint, auth_type: 'none', testArgs: { repository: 'alpine' }, tools: [
    read('get_repository', 'Read a public Docker Hub repository', 'Read public repository metadata. Omit the namespace for Docker Official Images.',
      { namespace: DOCKER_NAME, repository: DOCKER_NAME }, ['repository'], dockerRepository,
      data => {
        if (!hasId(data?.name)) throw invalidResponse();
        return pick(data, ['name', 'namespace', 'description', 'pull_count', 'star_count', 'last_updated']);
      }),
    read('list_tags', 'List public Docker Hub tags', 'List published tags and digest metadata for a public Docker Hub repository.',
      { namespace: DOCKER_NAME, repository: DOCKER_NAME, limit: LIMIT, page: { type: 'integer', minimum: 1, maximum: 1000 } }, ['repository'],
      args => byQuery(dockerRepository(args) + '/tags', { page_size: args.limit ?? 20, page: args.page ?? 1 }),
      (data, args) => ({
        tags: rows(data?.results, 'name', ['digest', 'last_updated'], args.limit ?? 20),
        has_next_page: typeof data.next === 'string' && data.next.length > 0
      }))
  ] },
  { id: 'npm-pypi', name: 'npm / PyPI Search', endpoint: npmSearchEndpoint, auth_type: 'none',
    testArgs: { query: 'react', limit: 1 }, additionalChecks: [{ name: 'get_pypi_project', args: { project: 'packaging' } }], tools: [
    read('search_npm', 'Search public npm packages', 'Find public packages on npm and read their current release versions.',
      { query: { type: 'string', minLength: 1, maxLength: 160 }, limit: LIMIT }, ['query'],
      args => byQuery(npmSearchEndpoint, { text: args.query, size: args.limit ?? 15 }),
      (data, args) => {
        if (!Array.isArray(data?.objects)) throw invalidResponse();
        const limit = args.limit ?? 15;
        return { packages: rows(data.objects.slice(0, limit).map(item => item?.package), 'name', npmFields, limit) };
      }),
    read('get_npm_package', 'Read a public npm package release', 'Read npm version metadata. Omit the version for the latest release.',
      { package: PACKAGE_NAME, version: PACKAGE_VERSION }, ['package'], npmPackage,
      data => {
        if (!hasId(data?.name) || !hasId(data?.version)) throw invalidResponse();
        return pick(data, ['name', ...npmFields]);
      }),
    read('get_pypi_project', 'Read a public PyPI project release', 'Look up a Python project by name and optionally specify a release version.',
      { project: PYPI_PROJECT, version: PACKAGE_VERSION }, ['project'],
      args => {
        const path = [args.project.toLowerCase().replace(/[._-]+/g, '-')];
        if (args.version) path.push(args.version);
        return pypiRegistry + path.map(encodeURIComponent).join('/') + '/json';
      }, data => {
        if (!hasId(data?.info?.name) || !hasId(data.info.version)) throw invalidResponse();
        return pick(data.info, ['name', 'version', 'summary', 'requires_python', 'license']);
      }, { maxBytes: 8 * 1024 * 1024 })
  ] },
  modelProvider('groq', 'Groq', 'https://api.groq.com/openai/v1/models'),
  modelProvider('cerebras', 'Cerebras', 'https://api.cerebras.ai/v1/models'),
  { id: 'braintrust', name: 'Braintrust', endpoint: braintrustEndpoint, testArgs: { limit: 1 }, tools: [
    read('list_projects', 'List Braintrust projects', 'Read project IDs and names available to the connected account.',
      { limit: LIMIT, starting_after: { type: 'string', pattern: UUID } }, [],
      args => byQuery(braintrustEndpoint, { limit: args.limit ?? 25, starting_after: args.starting_after }),
      (data, args, token) => {
        const limit = args.limit ?? 25;
        const projects = rows(data?.objects, 'id', ['name', 'created'], limit, token);
        const last = projects.at(-1)?.id;
        return { projects, next_starting_after: projects.length === limit && new RegExp(UUID).test(last) ? last : null };
      })
  ] },
  { id: 'fireworks-ai', name: 'Fireworks AI', endpoint: fireworksEndpoint, testArgs: { limit: 1 }, tools: [
    read('list_accounts', 'List Fireworks accounts', 'Read account IDs and names for the connected API key.',
      { limit: LIMIT }, [], args => byQuery(fireworksEndpoint, { pageSize: args.limit ?? 25 }),
      (data, args, token) => ({
        accounts: rows(data?.accounts, 'name', ['displayName', 'state'], args.limit ?? 25, token),
        more_available: Boolean(data.nextPageToken)
      })),
    read('list_models', 'List Fireworks account models', 'Read model metadata for an account returned by List Fireworks accounts. Supply its ID without the accounts/ prefix.',
      { account_id: { type: 'string', pattern: ACCOUNT }, limit: LIMIT }, ['account_id'],
      args => byQuery(fireworksEndpoint + '/' + args.account_id + '/models', { pageSize: args.limit ?? 25 }),
      (data, args, token) => ({
        models: rows(data?.models, 'name', ['displayName', 'contextLength', 'supportsTools', 'supportsImageInput', 'state'], args.limit ?? 25, token),
        more_available: Boolean(data.nextPageToken)
      }))
  ] },
  { id: 'openrouter-usage', name: 'OpenRouter API Key Usage', endpoint: openRouterEndpoint, testArgs: {}, tools: [
    read('read_key_usage', 'Read OpenRouter usage and limits', 'Read usage and spending limits for the connected OpenRouter key, without retrieving the key or running a model.',
      {}, [], () => openRouterEndpoint, (data, _args, token) => {
        if (typeof data?.data?.is_free_tier !== 'boolean' || !Number.isFinite(data.data.usage)) throw invalidResponse();
        return pick(data.data, ['is_free_tier', 'usage', 'usage_daily', 'usage_weekly', 'usage_monthly', 'limit', 'limit_remaining', 'limit_reset', 'expires_at'], token);
      })
  ] },
  { id: 'babylovegrowth', name: 'BabyLoveGrowth', endpoint: articlesEndpoint, testArgs: { limit: 1 },
    authorize: token => ({ 'X-API-Key': token, 'User-Agent': 'PURE-Studio/1.0' }), tools: [
      read('list_articles', 'List BabyLoveGrowth articles', 'Read released article summaries from the connected website.',
        { limit: LIMIT, offset: OFFSET }, [],
        args => byQuery(articlesEndpoint, { limit: args.limit ?? 25, offset: args.offset ?? 0 }),
        (data, args, token) => {
          const limit = args.limit ?? 25;
          const articles = rows(data, 'id', articleFields, limit, token);
          return { articles, next_offset: articles.length === limit ? (args.offset ?? 0) + limit : null };
        }),
      read('read_article', 'Read a BabyLoveGrowth article', 'Read released article Markdown using the ID from List BabyLoveGrowth articles.',
        { id: POSITIVE_ID }, ['id'], args => articlesEndpoint + '/' + args.id, (data, args, token) => {
          if (data?.id !== args.id || typeof data.content_markdown !== 'string') throw invalidResponse();
          const markdown = data.content_markdown.replaceAll(token, '[redacted]');
          return {
            ...pick(data, ['id', ...articleFields], token),
            content_markdown: markdown.slice(0, 12000),
            content_truncated: markdown.length > 12000
          };
        })
    ] },
  { id: 'manychat', name: 'ManyChat', endpoint: manyChatEndpoint, testArgs: {}, tools: [
    read('read_page', 'Read the connected ManyChat page', 'Read page identity, timezone and plan metadata for this ManyChat account.',
      {}, [], () => manyChatEndpoint, (data, _args, token) => {
        if (data?.status !== 'success' || !hasId(data.data?.id)) throw invalidResponse();
        return pick(data.data, ['id', 'name', 'category', 'username', 'is_pro', 'timezone'], token);
      }),
    read('list_automations', 'List ManyChat automations', 'Read automation names and IDs from the connected page.',
      { limit: LIMIT }, [], () => 'https://api.manychat.com/fb/page/getFlows', (data, args, token) => {
        if (data?.status !== 'success') throw invalidResponse();
        return {
          automations: rows(data.data?.flows, 'ns', ['name', 'folder_id'], args.limit ?? 25, token),
          folders: rows(data.data?.folders, 'id', ['name', 'parent_id'], args.limit ?? 25, token),
          total_automations_returned_by_provider: data.data.flows.length
        };
      })
  ] },
  { id: 'printful', name: 'Printful', endpoint: printfulEndpoint, testArgs: { limit: 1 }, tools: [
    read('list_stores', 'List Printful stores', 'Read store IDs and names available to the connected access token.',
      { limit: LIMIT }, [], () => printfulEndpoint,
      (data, args, token) => ({ stores: rows(data?.result, 'id', ['name', 'type'], args.limit ?? 25, token) })),
    read('list_products', 'List Printful synchronized products', 'Read synchronized products for a token’s store. Supply its store ID when using an account-level token.',
      { store_id: POSITIVE_ID, limit: LIMIT, offset: OFFSET }, [],
      args => byQuery('https://api.printful.com/store/products', { limit: args.limit ?? 25, offset: args.offset ?? 0 }),
      (data, args, token) => {
        const limit = args.limit ?? 25;
        const products = rows(data?.result, 'id', ['external_id', 'name', 'variants', 'synced', 'is_ignored'], limit, token);
        return { products, next_offset: products.length === limit ? (args.offset ?? 0) + limit : null };
      },
      { headers: args => args.store_id === undefined ? {} : { 'X-PF-Store-Id': String(args.store_id) } })
  ] }
];
const registry = new Map(providers.map(({ id, name, endpoint, auth_type = 'bearer', testArgs, additionalChecks = [], tools, authorize }) => [endpoint, {
  descriptor: Object.freeze({ id, name, endpoint, auth_type, cost_kind: 'free', allow_writes: false }),
  checks: [{ name: tools[0].name, args: testArgs }, ...additionalChecks],
  authorize: auth_type === 'none' ? () => ({}) : authorize || (token => ({ Authorization: 'Bearer ' + token })),
  tools
}]));

function byEndpoint(endpoint) {
  return registry.get(endpoint)?.descriptor;
}
function connection(config) {
  const provider = registry.get(config?.endpoint);
  if (!provider) throw network.problem('INVALID_CONNECTION', 'Choose a supported provider endpoint.');
  if (provider.descriptor.auth_type === 'bearer' && (typeof config.access_token !== 'string' || !TOKEN.test(config.access_token))) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'Enter a valid API key in Plugins.', 409);
  }
  return provider;
}
function catalogue(provider) {
  return { server: { name: provider.descriptor.name },
    tools: provider.tools.map(({ url, select, headers, maxBytes, ...tool }) => structuredClone(tool)) };
}
function listTools(config) {
  return catalogue(connection(config));
}
async function readProvider(config, provider, operation, args, deps) {
  const response = await (deps.request || network.request)(operation.url(args), {
    method: 'GET', headers: { ...provider.authorize(config.access_token), ...operation.headers?.(args) },
    accept: 'application/json', maxBytes: operation.maxBytes ?? 1048576, timeoutMs: 15000, signal: deps.signal
  }, deps);
  if ([401, 403].includes(response.status)) {
    if (provider.descriptor.auth_type === 'none') {
      throw network.problem('PLUGIN_ACCESS_DENIED', 'This resource is unavailable through anonymous access.', 403);
    }
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'The provider rejected the API key or its read permissions. Reconnect in Plugins.', 409);
  }
  if (response.status === 404) {
    const message = provider.descriptor.auth_type === 'none' ? 'The provider could not find that public resource.' : 'The provider could not find that resource in the connected account.';
    throw network.problem('PLUGIN_RECORD_NOT_FOUND', message, 404);
  }
  if (response.status === 429) throw network.problem('PLUGIN_RATE_LIMITED', 'The provider is rate limited. Try again shortly.', 429);
  if (response.status !== 200) throw network.problem('PLUGIN_UNAVAILABLE', 'The provider could not complete this read.', 502);
  let data;
  try { data = JSON.parse(response.text); } catch { throw invalidResponse(); }
  return operation.select(data, args, config.access_token);
}
async function test(config, deps = {}) {
  const provider = connection(config);
  await Promise.all(provider.checks.map(({ name, args }) =>
    readProvider(config, provider, provider.tools.find(tool => tool.name === name), args, deps)));
  return catalogue(provider);
}
async function callTool(config, name, args, deps = {}) {
  const provider = connection(config), operation = provider.tools.find(tool => tool.name === name);
  if (!operation) throw network.problem('TOOL_NOT_ALLOWED', 'This provider does not offer the requested read tool.', 403);
  require('./studio-agent').validateArgs(args, operation.input_schema);
  const structuredContent = await readProvider(config, provider, operation, args, deps);
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, isError: false };
}

module.exports = { byEndpoint, listTools, test, callTool };
