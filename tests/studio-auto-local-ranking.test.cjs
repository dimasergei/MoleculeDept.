'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const window={}; vm.runInNewContext(fs.readFileSync(require.resolve('../admin-studio-local.js'),'utf8'),{window});
const rank=window.PureStudioLocal.rankInstalledLocal;
const m=(id,size,digest='a'.repeat(64))=>({id,bytes:Math.round(size*1e9),digest});
const compact=m('qwen3:0.6b',.5),general=m('qwen3:8b',5),coder=m('qwen2.5-coder:7b',4.8),reason=m('deepseek-r1:8b',4.9);
const rows=[general,reason,compact,coder];
test('simple Work and Chat prefer the compact installed model',()=>{
 for (const work of [false,true]) assert.equal(rank(rows,'hi',work)[0].id,compact.id);
 assert.equal(rank(rows,'Open a Chrome tab and then use the GitHub plugin to list branches.',true)[0].id,compact.id);
});
test('coding prefers a coding specialist, not a larger general model',()=>{
 assert.equal(rank([...rows,m('llama:70b',40)],'Debug this TypeScript function and add unit tests.',true)[0].id,coder.id);
});
test('reasoning prefers a reasoning specialist',()=>{
 assert.equal(rank(rows,'Compare these approaches and prove the optimal strategy.',true)[0].id,reason.id);
});
test('ranking excludes unavailable, remote, banned and nontext models',()=>{
 const forbidden=[m('huihui_ai/qwen3.5-abliterated:35b-a3b-q4_k',23),m('huihui_ai/gpt-oss-abliterated:20b',13),m('qwen:cloud',.2),m('nomic-embed-text:latest',.2),m('llama:latest',.2,'bad')];
 assert.deepEqual(Array.from(rank([compact,...forbidden],'hi',true),x=>x.id),[compact.id]);
 assert.equal(rank(forbidden,'hi',true).length,0);
});
test('order and duplicate resolution are stable across inventory permutations',()=>{
 const input=[...rows,m('llama:1b',.9),m('gemma:1b',.9),m('QWEN3:0.6B',.7,'b'.repeat(64))];
 const order=v=>Array.from(rank(v,'hi',true),x=>[x.id,x.digest]);
 assert.deepEqual(order(input),order([...input].reverse()));
 assert.equal(order(input).filter(([id])=>id.toLowerCase()===compact.id).length,1);
});
