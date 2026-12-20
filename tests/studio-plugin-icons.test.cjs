'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
for (const theme of ['light','dark']) test('all 18 Studio plugins render distinct, local SVG marks in '+theme, t=>{
  const dom=new JSDOM('<main></main>',{runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window}=dom,{document}=window,root=document.querySelector('main');
  document.documentElement.dataset.adminTheme=theme;
  for (const name of ['apps','plugins']) window.eval(fs.readFileSync(require.resolve('../admin-studio-'+name+'.js'),'utf8'));
  const {plugins,apps}=window.PureStudioModules;
  const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;};
  plugins.mount({root,node,button:label=>node('button',null,label),runPod:icon=>icon,
    connectedAccounts:()=>[], renderAccount:()=>node('div'),workState:()=>({}),openComputer(){}});
  assert.equal(plugins.catalog.length,18);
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
  assert.equal(shapes.size,18);
  assert.ok(root.querySelector('[data-plugin="higgsfield"] path[fill="#D1FE17"]'));
  assert.ok(root.querySelector('[data-plugin="supermetrics"] path[fill="#f6252f"]'));
  assert.equal(apps.identify('https://mcp.higgsfield.ai/mcp'),'higgsfield');
  assert.equal(apps.identify('https://mcp.supermetrics.com/mcp'),'supermetrics');
  assert.equal(apps.identify('https://mcp.supermetrics.com.example.org/mcp'),null);
});
