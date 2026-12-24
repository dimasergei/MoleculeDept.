'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const origin = 'https://www.moleculedept.com';

function browser(fetch, permission, page = origin) {
  const window = { location: { origin: page }, fetch };
  const navigator = { permissions: { query: async () => ({ state: permission }) } };
  vm.runInNewContext(read('admin-studio-mac-status.js'), {
    window, navigator, AbortController, DOMException, setTimeout, clearTimeout
  });
  return window.PureStudioMacStatus;
}
function json(data) {
  const body = JSON.stringify(data);
  return new Response(body, { headers: { 'Content-Type':'application/json', 'Content-Length':String(body.length) } });
}

test('only a versioned local status report can confirm persistent startup', async () => {
  let data = { cloud: { disabled: true } };
  const status = browser(async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11436/v1/status');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.body, undefined);
    return json(data);
  });
  assert.equal((await status.probe()).status, 'incorrect');
  for (const state of ['ready', 'starting', 'stopped', 'incorrect']) {
    data = { version: 1, status: state, freeBytes: 117610000000 };
    assert.deepEqual({ ...await status.probe() }, { status: state, freeBytes: 117610000000 });
  }
  for (const invalid of [{status:'connected'}, {version:2}, {freeBytes:-1}, {freeBytes:'1024'}]) {
    data = {version:1, status:'ready', freeBytes:1, ...invalid};
    assert.equal((await status.probe()).status, 'incorrect');
  }
});

test('status fails closed on blocked loopback, missing helper, redirects and non-production pages', async () => {
  const fail = () => { throw new TypeError('network'); };
  assert.equal((await browser(fail).probe()).status, 'unavailable');
  assert.equal((await browser(fail, 'denied').probe()).status, 'permission');
  assert.equal((await browser(() => Response.redirect(origin)).probe()).status, 'incorrect');
  let attempted = false;
  await browser(() => { attempted = true; }, '', 'https://preview.invalid').probe();
  assert.equal(attempted, false);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(browser(fail).probe(controller.signal), {name:'AbortError'});
});

const zsh = '/bin/zsh';
const skip = !fs.existsSync(zsh) && 'Requires zsh, included with macOS';
const setup = read('downloads/PURE-Studio-Setup.command');
const helper = setup.split("<<'STUDIO_HEALTH'\n")[1].split('\nSTUDIO_HEALTH\n')[0];
const request = 'GET /v1/status HTTP/1.1\r\nHost: 127.0.0.1:11436\r\nOrigin: https://www.moleculedept.com\r\n\r\n';
function run(input, code, home, hash) {
  return spawnSync(zsh, ['-f', '-c', code, 'pure-studio-health-v1', hash || '0'], {
    input, encoding:'utf8', timeout:5000, env: {HOME:home || '/nonexistent'}
  });
}
test('the Mac probe accepts only the exact loopback host, production origin, method and path', {skip}, () => {
  for (const name of ['Setup','Remove']) {
    const check = spawnSync(zsh, ['-fn', path.join(__dirname, '../downloads/PURE-Studio-' + name + '.command')]);
    assert.equal(check.status, 0, check.stderr?.toString());
  }
  for (const input of [request.replace('GET','POST'), request.replace('GET','DELETE'),
    request.replace('status','status?q=1'), request.replace('127.0.0.1','evil.test'),
    request.replace(origin,origin+'.evil.test'), request.replace('Origin:','X-Origin:'),
    request.replace('Origin:', 'Origin: https://other.test\r\nOrigin:'), request + 'body']) {
    assert.equal(run(input, helper).stdout, '');
  }
  const response = run(request.replace('GET','OPTIONS'), helper);
  assert.equal(response.status, 0);
  assert.match(response.stdout, /Access-Control-Allow-Origin: https:\/\/getpurelabs\.com\r\n/);
  assert.match(response.stdout, /Content-Length: 0\r\n\r\n$/);
});

test('the on-demand zsh probe ties the local listener to the expected launch job and rejects changed configuration', {skip}, t => {
  const home = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pure-status-'));
  t.after(() => fs.rmSync(home, {recursive:true,force:true}));
  const agents = path.join(home, 'Library/LaunchAgents');
  fs.mkdirSync(agents, {recursive:true});
  const service = path.join(agents, 'com.getpurelabs.studio.ollama');
  fs.writeFileSync(service + '.plist', 'expected');
  fs.writeFileSync(service + '.health.plist', 'helper');
  const hash = createHash('sha256').update('expected').digest('hex');
  // Stub the macOS system commands. The real command parser and response
  // writer run without installing anything, binding ports or calling Ollama.
  const fixture = helper
    .replaceAll('/usr/bin/stat ', 'mock_stat ')
    .replaceAll('/bin/launchctl ', 'mock_launchctl ')
    .replaceAll('/bin/ps ', 'mock_ps ')
    .replaceAll('/usr/sbin/lsof ', 'mock_lsof ')
    .replaceAll('/usr/bin/curl ', 'mock_curl ')
    .replaceAll('/usr/bin/plutil ', 'mock_plutil ')
    .replaceAll('/bin/df ', 'mock_df ');
  const mocks = [
    'mock_stat() { print 600; }',
    'mock_launchctl() { if [[ "$1" == list ]]; then print "521 0 com.getpurelabs.studio.ollama"; fi; }',
    'mock_ps() { print "serve OLLAMA_HOST=127.0.0.1:11435 OLLAMA_ORIGINS=https://www.moleculedept.com OLLAMA_NO_CLOUD=1"; }',
    'mock_lsof() { print "n127.0.0.1:11435"; }',
    'mock_curl() { print true; }',
    'mock_plutil() { /bin/cat; }',
    'mock_df() { print heading; print "volume 900000 500000 400000"; }'
  ].join('\n');
  function get(replace, value) {
    const result = run(request, mocks.replace(replace, value) + '\n' + fixture, home, hash);
    assert.equal(result.status, 0, result.stderr);
    const [head, body] = result.stdout.split('\r\n\r\n');
    assert.ok(head.includes('Content-Length: ' + body.length));
    return JSON.parse(body);
  }
  assert.deepEqual(get(), {version:1,status:'ready',freeBytes:409600000});
  assert.equal(get('521 0', '- 0').status,'stopped');
  assert.equal(get('n127.0.0.1:11435','').status,'starting');
  for (const [a,b] of [['n127.0.0.1:11435','n*:11435'],['OLLAMA_NO_CLOUD=1','OLLAMA_NO_CLOUD=0'],
    ['https://www.moleculedept.com','*'],['print true','print false']]) {
    assert.equal(get(a,b).status, 'incorrect');
  }
  fs.writeFileSync(service + '.plist', 'modified');
  assert.equal(get().status, 'incorrect');
});
