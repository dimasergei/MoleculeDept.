'use strict';
const brand = require('../config/brand.json');
const {createHmac, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual}=require('node:crypto');
const CODE=/^[a-f0-9]{32}$/;
const PRODUCT=/^[a-z0-9][a-z0-9-]{0,119}$/;
const TTL=7*24*60*60;
const ORIGIN=brand.origin;
const PAGE='/api/customer-config?reviews=link';
const configured=env=>typeof env.REVIEW_LINK_SIGNING_SECRET==='string'&&Buffer.byteLength(env.REVIEW_LINK_SIGNING_SECRET)>=32;
function signature(value,env) {
  return createHmac('sha256',env.REVIEW_LINK_SIGNING_SECRET).update('PURE product review link v1\n').update(value).digest();
}
// The older order-wide code is confidential even to someone holding a
// product-scoped link; a signed cleartext payload would expose that code.
const encryptionKey=env=>createHmac('sha256',env.REVIEW_LINK_SIGNING_SECRET).update('PURE product review link encryption v1').digest();
const context=Buffer.from('PURE product review link v1');
function encode({code,product,now},env) {
  const expires=Math.floor(now/1000)+TTL, iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',encryptionKey(env),iv);
  cipher.setAAD(context);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify([code,product,expires]),'utf8'),cipher.final()]);
  const value=Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64url');
  return value+'.'+signature(value,env).toString('base64url');
}
function verify(token,{env=process.env,now=Date.now()}={}) {
  if (!configured(env) || typeof token!=='string' || !/^[A-Za-z0-9_-]{1,300}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const [value,mac]=token.split('.');
    const actual=Buffer.from(mac,'base64url');
    if(actual.toString('base64url')!==mac || !timingSafeEqual(actual,signature(value,env))) return null;
    const body=Buffer.from(value,'base64url');
    if(body.length<=28||body.toString('base64url')!==value) return null;
    const decipher=createDecipheriv('aes-256-gcm',encryptionKey(env),body.subarray(0,12));
    decipher.setAAD(context);
    decipher.setAuthTag(body.subarray(12,28));
    const plain=Buffer.concat([decipher.update(body.subarray(28)),decipher.final()]);
    const parsed=JSON.parse(plain.toString('utf8'));
    if(!Array.isArray(parsed)||parsed.length!==3) return null;
    const [code,product,expires]=parsed;
    const current=Math.floor(now/1000);
    if(typeof code!=='string'||!CODE.test(code)||typeof product!=='string'||!PRODUCT.test(product)||
      !Number.isSafeInteger(expires)||expires<=current||expires>current+TTL) return null;
    return {code,product};
  } catch {return null;}
}
async function mint({code,product,db,env=process.env,now=Date.now()}) {
  if(!configured(env)) throw Error('Review link signing is not configured.');
  if(typeof code!=='string'||!CODE.test(code)||typeof product!=='string'||!PRODUCT.test(product)) throw Error('Choose a valid review code and product.');
  const {data,error}=await db.rpc('commerce_guest_product_review',{p_code:code,p_action:'items',p_review:{}});
  if(error||!Array.isArray(data?.ids)||!data.ids.includes(product)) throw Error('This product is not eligible for a review invitation.');
  return ORIGIN+PAGE+'#review='+encode({code,product,now},env);
}
module.exports={mint,verify,PAGE};
