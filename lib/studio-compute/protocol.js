'use strict';
const {createHmac, randomUUID, timingSafeEqual, createHash} = require('node:crypto');
const {ID} = require('./profiles');
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const TOKEN=/^[a-zA-Z0-9_-]{43}$/;
const hash=value=>createHash('sha256').update(value).digest('hex');
const mac=(worker,key,message)=>createHmac('sha256',key).update('pure-studio-worker-v1\n'+worker+'\n'+message).digest();

function sign(worker,key,body,now=Date.now()) {
  const message=JSON.stringify({nonce:randomUUID(),issued:now,body});
  return {worker,message,signature:mac(worker,key,message).toString('hex')};
}

function verify(envelope,keys,now=Date.now()) {
  const {worker,message,signature}=envelope||{};
  if (typeof worker!=='string'||!ID.test(worker)||!Object.hasOwn(keys,worker)||!TOKEN.test(keys[worker])||
      typeof message!=='string'||Buffer.byteLength(message)>131072||typeof signature!=='string'||!/^[a-f0-9]{64}$/.test(signature)||
      !timingSafeEqual(mac(worker,keys[worker],message),Buffer.from(signature,'hex'))) return null;
  try {
    const {nonce,issued,body}=JSON.parse(message);
    if (!Number.isSafeInteger(issued)||Math.abs(now-issued)>60000||typeof nonce!=='string'||!UUID.test(nonce)||
        !body||typeof body!=='object'||Array.isArray(body)) return null;
    return {worker,nonce,body};
  } catch { return null; }
}
module.exports={sign,verify,hash,UUID,TOKEN};
