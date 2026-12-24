'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '..');
function setup() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://www.moleculedept.com', runScripts: 'outside-only' });
  dom.window.eval(fs.readFileSync(path.join(root, 'admin-studio-apps.js'), 'utf8'));
  return { dom, apps: dom.window.PureStudioModules.apps };
}
test('service identity uses exact HTTPS endpoints and rejects lookalike or credential-bearing URLs', () => {
  const { dom, apps } = setup();
  try {
    for (const [url, app] of [['https://api.githubcopilot.com/mcp/', 'github'], ['https://mcp.vercel.com/', 'vercel'], ['https://mcp.supabase.com/mcp?project_ref=example', 'supabase'], ['https://gmailmcp.googleapis.com/mcp/v1self', 'gmail'], ['https://mcp.stripe.com', 'stripe'], ['https://mcp.tavily.com/mcp', 'tavily']]) assert.equal(apps.identify(url), app);
    for (const value of ['GitHub', 'https://mcp.vercel.com.example.test', 'https://example.test/?host=mcp.vercel.com', 'http://mcp.vercel.com', 'https://user@mcp.vercel.com', 'https://mcp.vercel.com:8443', 'data:image/svg+xml,test', '__proto__']) assert.equal(apps.identify(value), null);
  } finally { dom.window.close(); }
});
test('service icons use vetted local assets and never use an arbitrary supplied URL', () => {
  const { dom, apps } = setup();
  try {
    for (const id of ['github', 'vercel', 'supabase', 'gmail', 'stripe', 'tavily', 'chrome', 'chromium', 'venice', 'openai']) {
      const app = apps.get(id), image = apps.icon(id), source = fs.readFileSync(path.join(root, app.icon), 'utf8');
      assert.equal(image.getAttribute('src'), '/assets/studio-apps/' + id + '.svg');
      assert.equal(image.alt, ''); assert.equal(image.getAttribute('aria-hidden'), 'true');
      assert.equal(image.width, 20); assert.ok(Object.isFrozen(app));
      const svg = new JSDOM(source, { contentType: 'image/svg+xml' });
      try {
        assert.equal(svg.window.document.documentElement.localName, 'svg');
        assert.equal(svg.window.document.querySelector('script,foreignObject,image,iframe'), null);
        for (const element of svg.window.document.querySelectorAll('*')) for (const attribute of element.attributes) {
          assert.ok(!/^on/i.test(attribute.name), 'No executable SVG attributes');
          if (/href$/i.test(attribute.name)) assert.ok(attribute.value.startsWith('#'), 'No remote SVG references');
        }
      } finally { svg.window.close(); }
    }
    assert.equal(apps.get('__proto__'), null); assert.equal(apps.icon('https://example.test/tracking.svg'), null);
  } finally { dom.window.close(); }
});
