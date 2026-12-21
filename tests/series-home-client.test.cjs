'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const src=fs.readFileSync(require('node:path').join(__dirname,'../scripts/series/client.js'),'utf8');
const nav=require('../nextzy-app/lib/public-navigation.json');
const names=['Shop','Peptides','GLP-1','BluCu','Pen','Stack','Mist','Caps','Veil','Accessories','Verify','Journal','Support'];
test('the home grid follows the navigation from Pen through Accessories and preserves each destination',()=>{
 const {JSDOM}=require('jsdom');
 const {render}=require('../scripts/series/render.cjs');
 const frame=fs.readFileSync(require.resolve('../scripts/series/frame.html'),'utf8');
 const dom=new JSDOM('<div id="series">'+frame+'</div>');
 const root=dom.window.document.querySelector('#series');
 render(root);
 const grid=[...root.querySelectorAll('#tiles > .panel')];
 assert.deepEqual(grid.map(tile=>tile.querySelector('h2').textContent),names.slice(4,10));
 for(const [i,tile] of grid.entries()){
  const href=nav[i+4][1];
  assert.equal(tile.id,href.split('/').pop());
  assert.equal(tile.querySelector('a.cover').getAttribute('href'),href);
  assert.deepEqual([...tile.querySelectorAll('.actions a')].map(a=>a.getAttribute('href')),[href,href+'#lineup']);
 }
 dom.window.close();
});
test('current family labels, desktop activation, and expandable mobile entries',()=>{
 assert.deepEqual(nav.map(([name])=>name),names);
 const one=()=>null;
 const desktop=names.map(nav=>({dataset:{nav}}));
 const many=selector=>selector==='#navlinks a[data-nav]'?desktop:[];
 const expression=src.match(/(\${1,2}\('#navlinks a\[data-nav\]'\))\.forEach/)[1];
 assert.equal(Function('$','$$','return '+expression)(one,many).length,names.length);
 const mobileLine=src.split('\n').find(line=>line.includes('drop.innerHTML')&&line.includes('class="mobilelist"'));
 const drop={};
 Function('order','ic','drop','destinations',mobileLine)(names,()=>'',drop,new Map(nav));
 assert.deepEqual([...drop.innerHTML.matchAll(/data-mob="([^"]+)"/g)].map(m=>m[1]),names);
 assert.match(src,/else if\(b\.dataset\.go\)dialog/);
 assert.match(src,/if\(b\.dataset\.mob\)showNav\(b\.dataset\.mob,mobile,true\)/);
 assert.match(src,/if\(e\.key==='Escape'&&opened\).*closeNav\(true\)/);
});
test('market selectors still tolerate all builds and the whole script parses',()=>{
 const one=()=>null;
 const markets=['us','ca','fr'].map(homeMarket=>({dataset:{homeMarket}}));
 const many=selector=>selector==='[data-home-market]'?markets:[];
 const selectorLines=src.split('\n').filter(line=>line.includes("of ")&&line.includes("'[data-home-market]'"));
 assert.equal(selectorLines.length,2);
 for(const line of selectorLines){
  const expression=line.match(/(\${1,2}\('\[data-home-market\]'\))/)[1];
  assert.equal(Function('$','$$','return '+expression)(one,many).length,3);
 }
 assert.doesNotThrow(()=>new Function(src));
});
