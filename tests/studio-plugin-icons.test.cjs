'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
for (const theme of ['light','dark']) test('all 22 Studio plugins render distinct, local SVG marks in '+theme, t=>{
  const dom=new JSDOM('<main></main>',{runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window}=dom,{document}=window,root=document.querySelector('main');
  document.documentElement.dataset.adminTheme=theme;
  for (const name of ['apps','plugins']) window.eval(fs.readFileSync(require.resolve('../admin-studio-'+name+'.js'),'utf8'));
  const {plugins,apps}=window.PureStudioModules;
  const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;};
  plugins.mount({root,node,button:label=>node('button',null,label),runPod:icon=>icon,
    connectedAccounts:()=>[], renderAccount:()=>node('div'),workState:()=>({}),openComputer(){}});
  assert.equal(plugins.catalog.length,22);
  assert.equal(root.querySelector('.st-plugin-monogram, img, image, use, script, [href], [src]'),null);
  const shapes=new Set();
  for(const plugin of plugins.catalog){
    const mark=root.querySelector('[data-plugin="'+plugin.id+'"] svg.st-service-icon');
    assert.ok(mark,plugin.id);
    assert.equal(mark.getAttribute('aria-hidden'),'true');
    const paths=[...mark.querySelectorAll('path')];
    assert.ok(paths.length && paths.every(path=>/^[Mm]/.test(path.getAttribute('d')) && path.hasAttribute('fill')),plugin.id);
    shapes.add(paths.map(path=>path.getAttribute('d')).join('|'));
  }
  assert.equal(shapes.size,22);
  assert.ok(root.querySelector('[data-plugin="higgsfield"] path[fill="#D1FE17"]'));
  assert.ok(root.querySelector('[data-plugin="supermetrics"] path[fill="#f6252f"]'));
  assert.equal(apps.identify('https://mcp.higgsfield.ai/mcp'),'higgsfield');
  assert.equal(apps.identify('https://mcp.supermetrics.com/mcp'),'supermetrics');
  assert.equal(apps.identify('https://mcp.supermetrics.com.example.org/mcp'),null);
  assert.equal(apps.identify('https://mcp.typefully.com/mcp'),'typefully');
});

// The published pages get the store's name after the Studio bundle is built. An
// id derived from a renamed plugin once lost its mark and hid every later row.
test('every plugin is still listed under the same id after the store brand is applied',t=>{
  const {name:brand}=require('../scripts/lab-store/admin.cjs');
  const {catalog}=require('../admin-studio-plugins');
  const dom=new JSDOM('<main></main>',{runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window}=dom,{document}=window,root=document.querySelector('main');
  const read=name=>fs.readFileSync(require.resolve('../admin-studio-'+name+'.js'),'utf8');
  assert.notEqual(brand(read('plugins')),read('plugins'));
  for(const name of ['apps','plugins'])window.eval(brand(read(name)));
  const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;};
  const mount=()=>window.PureStudioModules.plugins.mount({root,node,button:label=>node('button',null,label),runPod:icon=>icon,
    connectedAccounts:()=>[],renderAccount:()=>node('div'),workState:()=>({}),openComputer(){}});
  mount();
  const ids=()=>[...root.querySelectorAll('[data-plugin]')].map(el=>el.dataset.plugin);
  assert.deepEqual(ids(),catalog.map(plugin=>plugin.id));
  assert.equal(root.querySelector('.st-plugin-monogram'),null);
  // A missing mark costs that plugin its picture, never its row or later ones.
  root.replaceChildren();
  const apps=window.PureStudioModules.apps;
  window.PureStudioModules.apps={...apps,icon:(id,...rest)=>id==='vercel'?null:apps.icon(id,...rest)};
  mount();
  assert.deepEqual(ids(),catalog.map(plugin=>plugin.id));
  assert.equal(root.querySelector('[data-plugin="vercel"] .st-plugin-monogram').textContent,'V');
});

test('the last publish step keeps the app icons Studio asks for by name',t=>{
  const path=require('node:path'),out=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'studio-icons-'));
  t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
  const from=path.join(__dirname,'../assets/studio-apps'),to=path.join(out,'assets/studio-apps');
  fs.cpSync(from,to,{recursive:true});
  fs.writeFileSync(path.join(out,'admin-studio.html'),'<title>Studio</title>');
  fs.writeFileSync(path.join(out,'old-store.js'),'start()');
  require('../scripts/lab-store/sweep.cjs').sweep(out);
  assert.deepEqual(fs.readdirSync(to).sort(),fs.readdirSync(from).sort());
  assert.equal(fs.existsSync(path.join(out,'old-store.js')),false);
});
