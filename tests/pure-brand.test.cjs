'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const brand=require('../scripts/pure-brand.cjs');
const loader=require('../scripts/pure-brand-loader.cjs');
const {emailSender}=require('../lib/brand-display.js');

test('public and Studio display names retain links, signed data and verification tokens',()=>{
  const input='<title>PURE Labs</title><meta property="og:title" content="PURE Journal">'+
    '<meta name="google-site-verification" content="PURE"><script type="application/ld+json">'+
    '{"name":"PURE","alternateName":["PURE"],"url":"https://getpurelabs.com/PURE"}'+
    '</script><main><h1>PURE</h1><a href="/checkout?token=PURE" data-key="PURE" title="Contact PURE">Contact PURE</a>'+
    '<input placeholder="Search PURE" value="PURE"><img alt="PURE packaging" src="/PURE.png">'+
    '<script type="application/json">{"signed":"PURE"}</script><code>PURE KEY</code></main>';
  const result=brand.markup(input);
  for (const expected of ['<title>Pure Labs</title>','content="Pure Journal"','"name":"Pure"','"alternateName":["Pure"]',
    'href="/checkout?token=PURE" data-key="PURE" title="Contact Pure">Contact Pure','content="PURE"',
    'placeholder="Search Pure" value="PURE"','alt="Pure packaging" src="/PURE.png"','{"signed":"PURE"}',
    '<code>PURE KEY</code>','<h1>Pure</h1>']) assert.ok(result.includes(expected),expected);
  assert.equal(brand.markup(result),result);
});

test('JS edits are limited to labels and authored display copy',()=>{
  const technical=[
    'const PURE = 1, PURE_MODE = 2;', 'const token = "PURE Studio";',
    'const selector = /PURE Labs/;', 'const code = "PURE";',
    'const path = "/PURE-Store/download";', 'const key = "PURE admin authentication v1";',
    'encode("PURE-Mac-Work-v1/");', 'localStorage.getItem("PURE Studio");',
    'const route = "/products?token=PURE";', 'if (kind === "PURE Studio") return;'
  ].join('\n');
  assert.equal(brand.javascript(technical),technical);
  const input='const x = <button aria-label="Contact PURE">PURE Journal</button>';
  assert.equal(loader.call({resourcePath:'nextzy-app/components/card.tsx'},input),
    'const x = <button aria-label="Contact Pure">Pure Journal</button>');
  assert.equal(brand.javascript('panel.textContent="PURE Studio";'),'panel.textContent="Pure Studio";');
  assert.equal(brand.javascript('const s=`Contact PURE for ${name}`;'),'const s=`Contact Pure for ${name}`;');
  assert.equal(brand.css('.a::before{content:"PURE Labs"}'),'.a::before{content:"Pure Labs"}');
  assert.equal(emailSender('PURE <user+PURE@example.test>'),'Molecule Dept <user+PURE@example.test>');
});

test('a dry run detects stale display text and a second pass leaves published files unchanged',t=>{
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'pure-brand-'));
  t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
  const write=(file,source)=>fs.writeFileSync(path.join(out,file),source);
  const read=file=>fs.readFileSync(path.join(out,file),'utf8');
  write('index.html','<title>PURE</title><script src="/show.js"></script><script integrity="sha384-abc" src="/external.js"></script>');
  write('show.js','const button="Search PURE";');
  write('external.js','const label="PURE Labs";');
  write('search-index.json','[{"title":"PURE Labs","url":"/PURE"}]');
  write('signed.json','{"name":"PURE"}');
  write('admin-studio-core.original.js','const label="PURE Studio";');
  assert.throws(()=>brand.publish(out,{check:true}),/Unconverted/);
  brand.publish(out);
  assert.match(read('index.html'),/<title>Pure<\/title><script src="\/show.js\?brandrev=[a-f0-9]{12}"/);
  assert.equal(read('show.js'),'const button="Search Pure";');
  assert.equal(read('external.js'),'const label="PURE Labs";');
  assert.equal(read('signed.json'),'{"name":"PURE"}');
  assert.equal(read('admin-studio-core.original.js'),'const label="PURE Studio";');
  assert.equal(read('search-index.json'),'[{"title":"Pure Labs","url":"/PURE"}]');
  assert.deepEqual(brand.publish(out,{check:true}),[]);
});

test('Client-side compound notes preserve the display name after hydration',()=>{
 const file=require.resolve('../lib/product-research-notes.cjs');
 const source=fs.readFileSync(file,'utf8');
 const compiled=require('../scripts/pure-brand-loader.cjs').call({resourcePath:file},source);
 assert(compiled.includes('Wolverine is Pure’s'));
 assert(!compiled.split('\n').some(line=>!line.trim().startsWith('//')&&/\bPURE\b/.test(line)));
});
