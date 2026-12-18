'use strict';

const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const rest = require('../lib/studio-rest-plugins');
const shipping = require('../lib/studio-shipping-plugins');
const google = require('../lib/studio-google-reporting');

// Optional input is a projection of the owner-only Studio responses:
// {connections: [...public summaries], plugin_ids: [...], enabled_connection_ids: [...]}.
// This audit never reads the credential vault or contacts a provider.
function loadCatalog() {
  const source = path.join(__dirname, '../admin-studio-plugins.js');
  const window = {};
  vm.runInNewContext(fs.readFileSync(source, 'utf8'), { window }, { filename: source });
  return window.PureStudioModules.plugins.catalog;
}

function endpointPath(value) {
  try {
    const url = new URL(value);
    return url.origin + url.pathname.replace(/\/$/, '');
  } catch { return null; }
}

function matchingConnections(plugin, rows, catalog) {
  if (plugin.native_provider) return rows.filter(row => row.provider_id === plugin.native_provider);
  const listing = catalog.find(row => row.id === plugin.shares_connection_with) || plugin;
  const endpoint = endpointPath(listing.endpoint);
  const expectedName = name => [plugin.name, listing.name].some(value => value.toLowerCase() === name?.toLowerCase());
  return rows.filter(row => {
    if (row.transport === 'rest') return false;
    if (!endpoint) return expectedName(row.name);
    if (endpoint !== endpointPath(row.endpoint) && endpoint !== endpointPath(row.requested_endpoint)) return false;
    const siblingSharesEndpoint = catalog.some(other => other.id !== plugin.id && other.id !== listing.id &&
      other.shares_connection_with !== listing.id && endpointPath(other.endpoint) === endpoint);
    return !siblingSharesEndpoint || expectedName(row.name);
  });
}

async function nativeActions(plugin) {
  if (!plugin.native_provider) return null;
  // For Chit Chats only, provide a synthetic account ID to select the schema.
  const endpoint = plugin.endpoint || 'https://chitchats.com/api/v1/clients/000000/';
  const adapter = [rest, shipping, google].find(candidate => candidate.byEndpoint(endpoint));
  if (adapter?.byEndpoint(endpoint)?.id !== plugin.native_provider) throw Error('Missing adapter for ' + plugin.id);
  const config = plugin.auth_type === 'none' ? { endpoint } : { endpoint, access_token: 'catalogue-audit-placeholder' };
  const { tools } = await adapter.listTools(config);
  return tools.map(tool => ({ name: tool.name, read_only: tool.read_only === true }));
}

async function inventory(snapshot = {}) {
  const catalog = loadCatalog();
  const rows = Array.isArray(snapshot.connections) ? snapshot.connections : null;
  const installed = Array.isArray(snapshot.plugin_ids) ? new Set(snapshot.plugin_ids) : null;
  const enabled = Array.isArray(snapshot.enabled_connection_ids) ? new Set(snapshot.enabled_connection_ids) : null;
  const counts = { total: catalog.length, native: 0, remote_mcp: 0, custom_mcp: 0, provider_support: 0 };
  const entries = await Promise.all(catalog.map(async plugin => {
    counts[plugin.setup_kind]++;
    const matches = rows && matchingConnections(plugin, rows, catalog);
    return {
      id: plugin.id, provider: plugin.name, category: plugin.category, setup_kind: plugin.setup_kind,
      description: plugin.purpose, guide: plugin.guide, endpoint: plugin.endpoint || null,
      installed: installed ? installed.has(plugin.id) : null,
      required_credentials: plugin.required_credentials || null,
      available_scopes: plugin.scopes || null,
      documented_cost: plugin.cost_kind || 'unknown',
      available_actions: await nativeActions(plugin),
      setup_notes: plugin.setup_note || null,
      connections: matches && matches.map(row => ({
        state: row.state, enabled: enabled ? enabled.has(row.id) : null,
        authorization_pending: row.authorization_pending === true,
        authentication: row.auth_type, tool_count: row.tool_count || 0,
        allow_writes: row.allow_writes === true, restricted_to: row.allowed_tools || null,
        confirm_writes: row.confirm_writes === true,
        last_successful_check_at: row.last_successful_check_at || (row.state === 'connected' ? row.checked_at : null) || null
      }))
    };
  }));
  return { counts, live_connection_snapshot_supplied: Boolean(rows), entries };
}

if (require.main === module) {
  const snapshot = process.argv.includes('--public-snapshot-stdin') ? JSON.parse(fs.readFileSync(0, 'utf8')) : {};
  inventory(snapshot).then(report => process.stdout.write(JSON.stringify(report, null, 2) + '\n'), error => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
}

module.exports = { loadCatalog, inventory };
