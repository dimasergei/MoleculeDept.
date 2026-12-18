'use strict';
const {randomBytes}=require('node:crypto');
const tokenFormat=/^[A-Za-z0-9_-]{43}$/;
const success='Review invitations are off.';
function createHandler({store,origin='https://getpurelabs.com',env={}}){
  if(!store||typeof store.confirmUnsubscribe!=='function')throw Error('Private review store required.');
  return async function handle(req,res){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(env.PURE_REVIEW_UNSUBSCRIBE_ENABLED!=='true')return res.status(404).end();
    if(req.method==='GET'||req.method==='HEAD'){
      const nonce=randomBytes(18).toString('base64');
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
      res.setHeader('Content-Type','text/html; charset=utf-8');
      if(req.method==='HEAD')return res.status(200).end();
      const js=`(()=>{const m=/^#stop=([A-Za-z0-9_-]{43})$/.exec(location.hash);if(location.hash)history.replaceState(null,'',location.pathname+location.search);
      const status=document.querySelector('[role=status]'),button=document.querySelector('button');let token=m?.[1];if(!token){button.hidden=true;status.textContent='Open the complete link in your email.';return;}
      button.onclick=async()=>{button.disabled=true;try{const r=await fetch(location.pathname+location.search,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',body:JSON.stringify({token})});if(!r.ok)throw Error();token='';button.hidden=true;status.textContent=${JSON.stringify(success)};}catch{status.textContent='Try your private link again in a moment.';}finally{button.disabled=false;}};})();`;
      return res.status(200).end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PURE Labs review email preferences</title><main><h1>Stop review invitations</h1><p>This does not change your order receipts or delivery notices.</p><button type="button">Stop review invitations</button><p role="status"></p><noscript>Enable JavaScript to use your private opt-out link.</noscript></main><script nonce="'+nonce+'">'+js+'</script></html>');
    }
    if(req.method!=='POST'){res.setHeader('Allow','GET, HEAD, POST');return res.status(405).end();}
    if(req.headers?.origin!==origin)return res.status(403).end();
    if(String(req.headers?.['content-type']||'').split(';')[0]!=='application/json')return res.status(415).end();
    try {
      const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
      if(!raw||Buffer.byteLength(raw)>512)return res.status(400).end();
      const body=JSON.parse(raw);
      if(!body||!tokenFormat.test(body.token||'')||Object.keys(body).length!==1)return res.status(400).end();
      // Response deliberately does not reveal whether a bearer exists, expired
      // or has already been used. Only the hashed lookup can change a record.
      await store.confirmUnsubscribe(body.token);
      return res.status(200).json({status:'suppressed'});
    }catch(error){if(error instanceof SyntaxError)return res.status(400).end();return res.status(503).end();}
  };
}
module.exports={createHandler};
