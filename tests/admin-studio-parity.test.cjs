'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Studio parity layer is syntactically valid and loaded only by the admin theme bootstrap', () => {
  const behavior = read('admin-studio-parity.js');
  const theme = read('admin-theme.js');
  assert.doesNotThrow(() => new vm.Script(behavior));
  assert.match(theme, /admin-chatgpt-fonts\.css/);
  assert.match(theme, /admin-studio-parity\.css/);
  assert.match(theme, /admin-studio-parity\.js/);
  assert.match(theme, /admin-studio/);
});

test('Studio parity implements the requested composer, settings and sidebar behaviors', () => {
  const behavior = read('admin-studio-parity.js');
  const css = read('admin-studio-parity.css');
  assert.match(read('admin-studio.html'), /<h2>What are we working on\?<\/h2>/);
  assert.doesNotMatch(behavior, /What’s on your mind today\?/);
  assert.match(behavior, /Memory and context/);
  assert.match(behavior, /group\('pinned', 'Pinned'/);
  assert.match(behavior, /group\('recent', 'Recents'/);
  assert.match(behavior, /Pin conversation/);
  assert.match(behavior, /Conversation options/);
  assert.match(behavior, /routineNotice/);
  assert.match(css, /backdrop-filter:blur\(26px\)/);
  assert.match(css, /#st-thread-options \{ display:none/);
  assert.match(css, /#st-composer:not\(\.is-expanded\)/);
  assert.match(css, /#st-model-open[\s\S]*order:1/);
  assert.match(css, /#st-voice-open \{ order:2/);
  assert.match(css, /\.st-composer-meta \{ display:none/);
});

test('shared dashboard typography uses the system sans stack and preserves monospace code', () => {
  const css = read('admin-chatgpt-fonts.css');
  assert.match(css, /ui-sans-serif,-apple-system,BlinkMacSystemFont/);
  assert.match(css, /ui-monospace,SFMono-Regular/);
});
