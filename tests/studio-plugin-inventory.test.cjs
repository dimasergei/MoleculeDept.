'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inventory } = require('../scripts/studio-plugin-inventory.cjs');

test('the complete plugin catalogue distinguishes native adapters, remote endpoints and configuration requirements', async () => {
  const { counts, entries } = await inventory();
  assert.equal(entries.length, 176);
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
  assert.equal(new Set(entries.map(entry => entry.category)).size, 14);
  assert.equal(counts.native, 15);
  assert.equal(counts.total, counts.native + counts.remote_mcp + counts.custom_mcp + counts.provider_support);
  for (const entry of entries) {
    assert.equal(new URL(entry.guide).protocol, 'https:');
    if (entry.endpoint) {
      const url = new URL(entry.endpoint);
      assert.equal(url.protocol, 'https:');
      assert.equal(url.username + url.password + url.search + url.hash, '');
    }
    assert.equal(entry.connections, null);
    assert.equal(entry.installed, null);
    if (entry.setup_kind === 'native') {
      assert.ok(entry.available_actions.length > 0);
      assert.ok(entry.available_actions.every(action => action.read_only));
    }
    if (entry.setup_kind === 'provider_support' || entry.setup_kind === 'custom_mcp') assert.equal(entry.endpoint, null);
  }
  const byId = Object.fromEntries(entries.map(entry => [entry.id, entry]));
  for (const [id, count] of [['ahrefs-free',2],['google-analytics-4',2],['google-search-console',4]]) {
    assert.equal(byId[id]?.setup_kind, 'native', id);
    assert.equal(byId[id]?.documented_cost, 'free', id);
    assert.equal(byId[id]?.available_actions.length, count, id);
    assert.ok(byId[id].available_actions.every(action=>action.read_only), id);
  }
  assert.equal(byId.ahrefs.documented_cost,'paid');
  for (const id of ['chit-chats', 'stallion-express', 'openhands', 'stagehand', 'trigger-dev', 'langfuse', 'letta', 'e2b', 'litellm', 'braintrust', 'modal', 'cognee', 'inngest', 'arize-phoenix', 'mem0', 'portkey', 'daytona', 'fireworks-ai', 'groq', 'cerebras', 'mastra', 'babylovegrowth', 'holo-ai', 'ripdrip-dm']) {
    assert.ok(byId[id], id);
  }
});

test('the inventory projects public account status and never emits supplied credentials or private identifiers', async () => {
  const checked = '2026-12-14T04:00:00.000Z';
  const report = await inventory({ plugin_ids: ['stagehand'], enabled_connection_ids: ['private-account-id'], connections: [
    { id: 'private-account-id', name: 'Browserbase', endpoint: 'https://mcp.browserbase.com/mcp?browserbaseApiKey=[saved]', auth_type: 'bearer',
      state: 'connected', tool_count: 4, checked_at: checked, access_token: 'private-api-token' },
    { provider_id: 'chit-chats', transport: 'rest', state: 'error', last_successful_check_at: checked }
  ] });
  const row = id => report.entries.find(entry => entry.id === id);
  assert.equal(report.live_connection_snapshot_supplied, true);
  assert.equal(row('stagehand').installed, true);
  assert.equal(row('stagehand').connections[0].state, 'connected');
  assert.equal(row('browserbase-playwright-mcp').connections[0].enabled, true);
  assert.equal(row('chit-chats').connections[0].last_successful_check_at, checked);
  assert.deepEqual(row('stallion-express').connections, []);
  assert.doesNotMatch(JSON.stringify(report), /private-account-id|private-api-token/);
});
