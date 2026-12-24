'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'admin-studio.js'), 'utf8');
const start = source.indexOf('  function classifyBrandEvidence(');
const end = source.indexOf('  function showBrandEvidence(', start);
assert.ok(start >= 0 && end > start, 'Expected the brand evidence classifier before its dialog');
const { classifyBrandEvidence, brandSourceStats } = vm.runInNewContext(
  source.slice(start, end) + '\n({ classifyBrandEvidence, brandSourceStats })', { URL });
// Bring the browser helper's arrays and objects into this realm for strict comparisons.
const classify = (raw, rivals = ['purelabpeptides.com']) => structuredClone(classifyBrandEvidence(raw, rivals));
const stats = (rows, rivals) => structuredClone(brandSourceStats(rows, rivals));

test('empty input and runs of blank lines produce no answers', () => {
  assert.deepEqual(classify(''), []);
  assert.deepEqual(classify(' \t\r\n  \r\n\n'), []);
});

test('mixed answers keep citations and rival flags separate across blank lines', () => {
  const raw = [
    '', 'https://www.moleculedept.com/research', 'https://purelabsresearch.wordpress.com/notes',
    'https://Blog.PureLabPeptides.com/page', 'https://Example.org/report', 'missing URL',
    '', '   ', 'https://www.moleculedept.com/research', 'https://example.org/other',
    '', 'http://purelabpeptides.com/', ''
  ].join('\r\n');
  assert.deepEqual(classify(raw), [
    { direct: ['https://www.moleculedept.com/research'], owned: ['https://purelabsresearch.wordpress.com/notes'],
      other: ['blog.purelabpeptides.com', 'example.org'], collision: true, invalid: 1 },
    { direct: ['https://www.moleculedept.com/research'], owned: [], other: ['example.org'], collision: false, invalid: 0 },
    { direct: [], owned: [], other: ['purelabpeptides.com'], collision: true, invalid: 0 }
  ]);
});

test('deduplicates normalized sources within an answer and drops all query and fragment data', () => {
  const raw = [
    'http://MoleculeDept.com:80/Guide?utm_campaign=one#title',
    'https://moleculedept.com:443/Guide?token=private&gclid=two',
    'https://www.moleculedept.com/Guide#title',
    'https://www.moleculedept.com/Guide?ref=one',
    'https://purelabsresearch.wordpress.com/post?search=private#section',
    'https://purelabsresearch.wordpress.com/post',
    'https://EXAMPLE.org/page?utm_source=three', 'http://example.org/different', 'http://example.org/different'
  ].join('\n');
  assert.deepEqual(classify(raw), [{
    direct: ['http://moleculedept.com/Guide', 'https://moleculedept.com/Guide', 'https://www.moleculedept.com/Guide'],
    owned: ['https://purelabsresearch.wordpress.com/post'], other: ['example.org'], collision: false, invalid: 0
  }]);
});

test('only exact brand hosts count and only label-boundary rival matches flag a collision', () => {
  const hosts = [
    'blog.moleculedept.com', 'moleculedept.com.example.org', 'notmoleculedept.com', 'notpurelabpeptides.com',
    'posts.purelabsresearch.wordpress.com', 'purelabpeptides.com.example.org',
    'purelabsresearch.wordpress.com.example.org', 'www.moleculedept.com.example.org'
  ];
  const raw = hosts.map(host => 'https://' + host + '/moleculedept.com?ref=purelabpeptides.com').join('\n');
  assert.deepEqual(classify(raw), [{ direct: [], owned: [], other: hosts, collision: false, invalid: 0 }]);
  const rival = 'https://news.shop.example.org/post';
  assert.deepEqual(classify(rival, ['another.org', 'example.org']), [
    { direct: [], owned: [], other: ['news.shop.example.org'], collision: true, invalid: 0 }
  ]);
  assert.equal(classify('https://purelabpeptides.com/', [])[0].collision, false);
});

test('each malformed, local, credentialed or multi-URL line is one rejection and contributes no source', () => {
  const invalid = [
    'moleculedept.com', '//moleculedept.com/path', 'https://', 'https://bad host.org',
    'ftp://moleculedept.com/file', 'javascript:alert(1)', 'https://name:secret@moleculedept.com/',
    'https://www.moleculedept.com@purelabpeptides.com/', 'https://www.moleculedept.com:8443/',
    'http://localhost/', 'http://127.0.0.1/', 'https://[::1]/', 'https://192.168.1.1/',
    'https://www.moleculedept.com/path https://purelabpeptides.com/',
    'https://www.moleculedept.com/path,https://purelabpeptides.com/',
    'https://purelabpeptides.com/path\thttps://www.moleculedept.com/'
  ];
  assert.deepEqual(classify(invalid.join('\n')), [
    { direct: [], owned: [], other: [], collision: false, invalid: invalid.length }
  ]);
});

test('sensitive paths on either owned host are withheld without losing public citations', () => {
  const raw = [
    'https://www.moleculedept.com/account/profile', 'https://www.moleculedept.com/admin-studio.html',
    'https://purelabsresearch.wordpress.com/preview/notes', 'https://www.moleculedept.com/research/%2fsecret',
    'https://www.moleculedept.com/research'
  ].join('\n');
  assert.deepEqual(classify(raw), [
    { direct: ['https://www.moleculedept.com/research'], owned: [], other: [], collision: false, invalid: 4 }
  ]);
});

test('rival settings normalize www and case and reject owned, malformed or excessive domains', () => {
  const raw = 'https://news.purelabpeptides.com/story';
  assert.equal(classify(raw, [' WWW.PureLabPeptides.com '])[0].collision, true);
  for (const host of ['moleculedept.com', 'shop.moleculedept.com', 'purelabsresearch.wordpress.com',
    'wordpress.com', 'example.org/path', 'https://example.org', 'intranet.local']) {
    assert.throws(() => classify(raw, [host]), host);
  }
  const rivals = Array.from({ length: 20 }, (_, i) => 'company' + i + '.com');
  assert.equal(classify(raw, rivals).length, 1);
  assert.throws(() => classify(raw, [...rivals, 'extra.org']));
});

test('allows exactly 500 answers and 200000 characters and rejects any excess', () => {
  const answer = 'https://www.moleculedept.com/';
  const batch = Array(500).fill(answer).join('\n\n');
  assert.equal(classify(batch).length, 500);
  assert.throws(() => classify(batch + '\n\n' + answer));
  const long = ((answer + '?ref=').padEnd(999, 'x') + '\n').repeat(200);
  assert.deepEqual(classify(long), [{ direct: [answer], owned: [], other: [], collision: false, invalid: 0 }]);
  assert.throws(() => classify(long + 'x'));
});

test('source counts overlap by answer, with one vote per host even across different cited pages', () => {
  const rivals = ['purelabpeptides.com'];
  const rows = classify([
    'https://www.moleculedept.com/one', 'https://www.moleculedept.com/two', 'https://www.moleculedept.com/two',
    'https://purelabsresearch.wordpress.com/a', 'https://purelabsresearch.wordpress.com/b',
    'https://purelabpeptides.com/one', 'https://example.org/a', 'https://example.org/b',
    '', 'https://www.moleculedept.com/one', 'https://example.org/a',
    '', 'https://purelabsresearch.wordpress.com/a', 'https://example.org/a',
    '', 'https://purelabpeptides.com/two', 'https://example.org/b',
    '', 'https://example.org/a'
  ].join('\n'), rivals);
  assert.deepEqual(stats(rows, rivals), {
    eligible: 5, excluded: 0,
    hosts: [
      { host: 'example.org', answers: 5, direct: 2, similar: 2, neither: 2, ids: [1, 2, 3, 4, 5], kind: 'other' },
      { host: 'moleculedept.com', answers: 2, direct: 2, similar: 1, neither: 0, ids: [1, 2], kind: 'direct' },
      { host: 'purelabpeptides.com', answers: 2, direct: 1, similar: 2, neither: 1, ids: [1, 4], kind: 'similar' },
      { host: 'purelabsresearch.wordpress.com', answers: 2, direct: 1, similar: 1, neither: 0, ids: [1, 3], kind: 'owned' }
    ]
  });
});

test('source counts exclude whole invalid or uncited groups without renumbering remaining answers', () => {
  assert.deepEqual(stats([]), { eligible: 0, excluded: 0, hosts: [] });
  const rows = classify([
    'https://www.moleculedept.com/', 'https://example.org/', 'bad line',
    '', 'https://example.org/', '', 'missing URL', 'another bad line', '', 'https://example.org/'
  ].join('\n'), []);
  rows.push({ direct: [], owned: [], other: [], collision: false, invalid: 0 });
  assert.deepEqual(stats(rows), {
    eligible: 2, excluded: 3,
    hosts: [{ host: 'example.org', answers: 2, direct: 0, similar: 0, neither: 2, ids: [2, 4], kind: 'other' }]
  });
});

test('source stats preserve original IDs and distinguish nested rivals, lookalikes and www hosts', () => {
  const rivals = ['rival.org', 'also.org'];
  const rows = classify([
    'https://www.example.org/', 'https://www.rival.org/', 'https://news.shop.also.org/', 'https://notrival.org/',
    '', 'https://example.org/', 'https://notrival.org/', 'https://rival.org.example.org/', 'https://blog.moleculedept.com/'
  ].join('\n'), rivals);
  rows[0].id = 8;
  rows[1].id = 17;
  assert.deepEqual(stats(rows, rivals), {
    eligible: 2, excluded: 0,
    hosts: [
      { host: 'notrival.org', answers: 2, direct: 0, similar: 1, neither: 2, ids: [8, 17], kind: 'other' },
      { host: 'blog.moleculedept.com', answers: 1, direct: 0, similar: 0, neither: 1, ids: [17], kind: 'other' },
      { host: 'example.org', answers: 1, direct: 0, similar: 0, neither: 1, ids: [17], kind: 'other' },
      { host: 'news.shop.also.org', answers: 1, direct: 0, similar: 1, neither: 1, ids: [8], kind: 'similar' },
      { host: 'rival.org.example.org', answers: 1, direct: 0, similar: 0, neither: 1, ids: [17], kind: 'other' },
      { host: 'www.example.org', answers: 1, direct: 0, similar: 1, neither: 1, ids: [8], kind: 'other' },
      { host: 'www.rival.org', answers: 1, direct: 0, similar: 1, neither: 1, ids: [8], kind: 'similar' }
    ]
  });
});
