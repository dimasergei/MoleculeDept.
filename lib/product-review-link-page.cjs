'use strict';
const {randomBytes}=require('node:crypto');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const source=readFileSync(path.join(__dirname,'../redesign/client/product-reviews.js'),'utf8');
const styles=readFileSync(path.join(__dirname,'../redesign/client/product-reviews.css'),'utf8');
function read(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  if(req.method!=='GET'&&req.method!=='HEAD'){res.setHeader('Allow','GET, HEAD');return res.status(405).end();}
  const nonce=randomBytes(18).toString('base64');
  res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; img-src 'self' data: blob:; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'");
  res.setHeader('Content-Type','text/html; charset=utf-8');
  const css=':root{font:17px system-ui;color:#151517;background:#f5f5f7}body{margin:0}main{max-width:42rem;margin:auto;padding:2rem}h1{margin:0 0 1rem}button,input,select,textarea{font:inherit}'+styles;
  return res.status(200).end(req.method==='HEAD'?undefined:'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Private product review | PURE Labs</title><style nonce="'+nonce+'">'+css.replace(/<\/style/gi,'<\\/style')+'</style><main data-signed-review-link><h1>PURE Labs</h1><noscript>Enable JavaScript to open your private review invitation.</noscript></main><script nonce="'+nonce+'">'+source.replace(/<\/script/gi,'<\\/script')+'</script></html>');
}
module.exports={read};
