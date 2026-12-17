const assert=require('node:assert/strict');
global.window={crypto:require('node:crypto').webcrypto};
require('../admin-studio-mac-link.js');
const real=Date.now; let now=real(); Date.now=()=>now;

const boxes=new Map(); let interrupts=1;
async function api(op,{slot,packet}){
 if(op==='mac_send'){assert(!boxes.has(slot));boxes.set(slot,packet);return {ok:true}}
 if(interrupts-->0) throw new TypeError('network');
 const value=boxes.get(slot)||null;boxes.delete(slot);return {packet:value};
}
const models=[{id:'test',digest:'a'.repeat(64)}];
const service={installed:async()=>models,chat:async()=> 'ok'};
(async()=>{let host=window.PureStudioMacLink.host({api,models,service});
const join=()=>window.PureStudioMacLink.join({api,models,code:host.code});
let phone=join();
try{
now+=16*60*1000;
assert.deepEqual(await phone.installed(),models);
const code=host.code;host.close();host=window.PureStudioMacLink.host({api,models,service,resumeCode:code});
assert.equal(host.code,code);now+=86400000;
assert.deepEqual(await phone.installed(),models);
phone.close();await assert.rejects(phone.installed());console.log('PASS encrypted inventory after packet loss, 16 minutes, host restart, day rollover, disconnect');
}finally{host.close();phone.close();Date.now=real}
})().catch(e=>{console.error(e);process.exitCode=1})