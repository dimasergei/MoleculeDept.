'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {verifyJournalRoutes}=require('../scripts/series/publish.cjs');

const old='/guides/reading-coa',live='/research-documentation/reading-a-coa';
const destination='/__pure_design/pages'+live+'/index.html';
const issues=[['reading-coa','','','','',old],['cold-chain','','','','','/guides/cold-chain']];
function fixture(){
 const cfg={redirects:[old,old+'/',old+'.html'].map(source=>({source,destination:live,statusCode:301})),
  rewrites:[{source:live,destination}]};
 const files=new Set([destination,'/fr'+old+'.html','/guides/cold-chain.html','/fr/guides/cold-chain.html']
  .map(file=>path.join('public-build',file)));
 return {cfg,files,check:()=>verifyJournalRoutes('public-build',issues,p=>files.has(p),()=>JSON.stringify(cfg))};
}
test('the exact retired English COA guide requires a permanent one-hop redirect and a real canonical artifact',()=>{
 fixture().check();
 for(const change of [
  f=>{f.cfg.redirects[0].destination='/coas';},
  f=>{f.cfg.redirects[0].statusCode=302;},
  f=>{f.cfg.redirects.push({source:live,destination:'/coas',statusCode:301});},
  f=>{f.cfg.redirects.push({source:'/fr'+old,destination:'/coas',statusCode:301});},
  f=>{f.cfg.rewrites=[];},
  f=>{f.files.delete(path.join('public-build',destination));},
  f=>{f.files.add(path.join('public-build',old+'.html'));},
 ]){const f=fixture();change(f);assert.throws(f.check);}
});
test('both languages of unrelated guides and the French COA page remain mandatory',()=>{
 for(const file of ['/guides/cold-chain.html','/fr/guides/cold-chain.html','/fr'+old+'.html']){
  const f=fixture();f.files.delete(path.join('public-build',file));assert.throws(f.check,/Missing .*Journal article/);
 }
});
