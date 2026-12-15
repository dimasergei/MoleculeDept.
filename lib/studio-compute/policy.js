'use strict';

const {problem} = require('../studio-network');
const defaults = Object.freeze({
  lifetime_usd:null, monthly_usd:null, daily_usd:null, job_usd:null, gpu_enabled:false,
  concurrency:1, runtime_seconds:600, download_bytes:0, storage_bytes:0
});
const money = ['lifetime_usd','monthly_usd','daily_usd','job_usd'];

function policy(value) {
  const fail = () => { throw problem('INVALID_POLICY','Review all resource limits. GPU use requires a ceiling for each period.'); };
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== Object.keys(defaults).length || !Object.keys(defaults).every(k=>Object.hasOwn(value,k))) fail();
  if (typeof value.gpu_enabled !== 'boolean') fail();
  for (const key of money) {
    const n = value[key];
    if (n === null && !value.gpu_enabled) continue;
    if (!Number.isFinite(n) || n < 0 || n > (key==='job_usd'?100:1e6) || Number(n.toFixed(6)) !== n) fail();
  }
  for (const [n,low,high] of [[value.concurrency,1,16],[value.runtime_seconds,10,86400],
    [value.download_bytes,0,64*1024**3],[value.storage_bytes,value.download_bytes,1024**4]]) {
    if (!Number.isSafeInteger(n) || n < low || n > high) fail();
  }
  return {...value};
}

async function settings(req,store) {
  if (req.method==='GET') {
    const state=await store.resourceSettings();
    return {...state,policy:state.policy||{...defaults,version:0}};
  }
  const {version,limits,confirm}=require('../studio-connections').input(req);
  if (req.method!=='POST'||confirm!==true||!Number.isSafeInteger(version)||version<0)
    throw problem('INVALID_POLICY','Confirm the current policy before saving.');
  return store.resourceSettings({version,limits:policy(limits)});
}

module.exports={defaults,policy,settings};
