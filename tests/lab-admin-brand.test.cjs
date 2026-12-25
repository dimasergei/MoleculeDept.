'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), test = require('node:test');
const {createHash} = require('node:crypto');
const {admin, name, paint} = require('../scripts/lab-store/admin.cjs');

test('admin pages take the store name, keep the installed extension name, and reload changed Studio files', t => {
  assert.equal(name('In PURE Studio, press Reload for PURE Studio'), 'In Molecule Dept. Studio, press Reload for PURE Studio');
  assert.equal(paint('a{color:#332bd1;background:#e1e2ff;border-color:#a13c43;fill:#ffd21f}'), 'a{color:#111111;background:#ffd21f;border-color:#a13c43;fill:#ffd21f}');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-admin-'));
  t.after(() => fs.rmSync(out, {recursive: true, force: true}));
  fs.mkdirSync(path.join(out, 'assets/lab-store'), {recursive: true});
  const old = 'admin-studio-core.0123456789abcdef.js';
  fs.writeFileSync(path.join(out, old), "const title='PURE Studio';");
  fs.writeFileSync(path.join(out, 'admin-studio.html'), `<html><head><title>Pure Studio</title><script src="/${old}"></script></head></html>`);
  fs.writeFileSync(path.join(out, 'studio-assets-manifest.json'), JSON.stringify({assets: {js: {file: old}}}));
  admin(out);
  const html = fs.readFileSync(path.join(out, 'admin-studio.html'), 'utf8');
  const fresh = /admin-studio-core\.[a-f0-9]{16}\.js/.exec(html)[0], code = fs.readFileSync(path.join(out, fresh), 'utf8');
  assert.match(html, /<title>Molecule Dept\. Studio<\/title>/);
  assert.match(html, /admin\.css\?v=/);
  assert.equal(code, "const title='Molecule Dept. Studio';");
  assert.equal(fresh.split('.')[1], createHash('sha256').update(code).digest('hex').slice(0, 16));
  assert.equal(fs.existsSync(path.join(out, old)), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'studio-assets-manifest.json'), 'utf8')).assets.js.file, fresh);
});
