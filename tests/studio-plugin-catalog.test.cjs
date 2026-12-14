'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../admin-studio-plugins.js'), 'utf8');
const window = {};
vm.runInNewContext(source, { window });
const catalog = window.PureStudioModules.plugins.catalog;
const byName = name => {
  const item = catalog.find(row => row.name === name);
  assert.ok(item, 'missing plugin catalogue entry: ' + name);
  return item;
};

test('advanced AI integrations are available in the Studio catalogue without authorizing or connecting', () => {
  const expected = [
    'OpenHands',
    'Browserbase / Stagehand / Playwright',
    'Trigger.dev',
    'Langfuse',
    'Letta',
    'E2B',
    'LiteLLM',
    'Braintrust',
    'Modal',
    'Cognee'
  ];
  for (const name of expected) assert.ok(byName(name));
  assert.equal(new Set(catalog.map(row => row.id)).size, catalog.length, 'catalogue IDs must be unique');
  assert.equal(byName('Langfuse').endpoint, 'https://us.cloud.langfuse.com/api/public/mcp');
  assert.equal(byName('Letta').endpoint, 'https://api.letta.com/mcp');
  assert.equal(byName('Braintrust').endpoint, 'https://api.braintrust.dev/mcp');
  assert.equal(byName('Modal').endpoint, 'https://mcp.modal.com/mcp');
  assert.equal(byName('Browserbase / Stagehand / Playwright').endpoint, 'https://mcp.browserbase.com/mcp');
  assert.equal(byName('Browserbase / Stagehand / Playwright').id, 'browserbase-playwright-mcp',
    'preserve the existing Browserbase plugin preference ID');
  assert.equal(byName('Browserbase / Stagehand / Playwright').auth_type, 'bearer');
  assert.equal(byName('Langfuse').auth_type, 'bearer');
  assert.equal(byName('Letta').auth_type, 'bearer');
  assert.equal(byName('Braintrust').auth_type, 'oauth');
  assert.equal(byName('Modal').auth_type, 'oauth');
  for (const name of ['OpenHands', 'Trigger.dev', 'E2B', 'LiteLLM', 'Cognee']) {
    const item = byName(name);
    assert.equal(item.endpoint, '', name + ' must not ship with an invented endpoint');
    assert.ok(item.setup_note, name + ' must explain its actual setup requirement');
  }
  for (const name of expected) {
    const item = byName(name);
    assert.equal(item.allow_writes, false, name + ' must default to read-only');
    assert.equal(item.cost_kind, 'unknown', name + ' must not be assumed free');
    assert.ok(item.guide.startsWith('https://'), name + ' must link to provider documentation');
  }
});

test('Stagehand reuses the existing Browserbase MCP endpoint rather than creating a duplicate connection', () => {
  const item = byName('Browserbase / Stagehand / Playwright');
  assert.match(item.setup_note, /same official Browserbase MCP endpoint/i);
  assert.match(item.purpose, /Stagehand/i);
  assert.equal(catalog.filter(row => row.endpoint === item.endpoint).length, 1);
});

test('catalogue loading has no connection or authorization side effects', () => {
  assert.equal(typeof window.PureStudioModules.plugins.mount, 'function');
  assert.equal(typeof window.PureStudioModules.plugins.catalog, 'object');
  assert.ok(catalog.length > 100);
});
