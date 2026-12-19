'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const src=fs.readFileSync(require('node:path').join(__dirname,'../scripts/series/client.js'),'utf8');
test('homepage collection selectors work with no legacy menu buttons and several market links',()=>{
 const one=()=>null;
 const link=(name)=>({outerHTML:'<a>'+name+'</a>'});
 const calls=[];
 const markets=['us','ca','fr'].map(homeMarket=>({dataset:{homeMarket},setAttribute(name,value){calls.push([homeMarket,name,value]);},removeAttribute(){},addEventListener(event){calls.push([homeMarket,event]);}}));
 const many=selector=>({'button[data-nav]':[],'[data-primary-link]':[link('Shop'),link('Lab Supplies')],'[data-home-market]':markets})[selector]||[];
 const oldMenu=src.match(/(\${1,2}\('button\[data-nav\]'\))\.forEach/)[1];
 assert.doesNotThrow(()=>Function('$','$$',oldMenu+'.forEach(()=>{});')(one,many));
 const mobileLine=src.split('\n').find(line=>line.includes('drop.innerHTML')&&line.includes('class="mobilelist"'));
 const drop={};
 Function('$','$$','drop',mobileLine)(one,many,drop);
 assert.match(drop.innerHTML,/<a>Shop<\/a><a>Lab Supplies<\/a>/);
 const selectorLines=src.split('\n').filter(line=>line.includes("of ")&&line.includes("'[data-home-market]'"));
 assert.equal(selectorLines.length,2);
 for(const line of selectorLines){
  const expression=line.match(/(\${1,2}\('\[data-home-market\]'\))/)[1];
  assert.equal(Function('$','$$','return '+expression)(one,many).length,3);
 }
 assert.doesNotThrow(()=>new Function(src));
});
