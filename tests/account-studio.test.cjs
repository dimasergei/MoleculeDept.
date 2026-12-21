'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(require.resolve('../scripts/collection/account.js'),'utf8')
 .replace('identityMark()',()=>JSON.stringify(require('../scripts/collection/identity-mark.js')()));
const guest='<h1>Your account</h1><p class="account-muted">Welcome</p><div class="account-tabs"><a href="/account/reset-password">Reset</a></div><button id="google-signin" hidden></button><div class="account-actions"><a href="/account/login?returnTo=%2Faccount%2Fpartner">Sign in</a><a href="/account/signup">Create account</a></div><div class="account-disclaimer">Research only</div>';
const signed='<h1>Overview</h1><nav class="account-nav"><button class="account-nav-toggle" aria-expanded="false"></button><div class="account-nav-options"><button id="logout">Log out</button></div></nav><section id="direct-overview-root"></section>';
const fixture=(t,path,content)=>{
 const dom=new JSDOM('<body><main id="ap-main-account"><div id="account-root">'+content+'</div></main></body>',{url:'https://getpurelabs.com'+path,runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 const w=dom.window;
 w.AltaLocale={country:'CA'};w.eval(source);
 return w.document;
};
test('Partner Program is a single link under Support / More from Pure, absent from primary navigation',()=>{
 const main=require('../nextzy-app/lib/public-navigation.json'),groups=require('../nextzy-app/lib/public-navigation-submenus.json');
 assert(!main.some(([name,path])=>/partner/i.test(name+path)));
 const matches=[];
 for(const [key,columns] of Object.entries(groups))for(const {heading,links} of columns)for(const [title,href] of links)if(href==='/partner-program')matches.push([key,heading,title]);
 assert.deepEqual(matches,[['Support','More from Pure','Partner Program']]);
});
test('guest actions retain the approved destination and the Google state',t=>{
 const d=fixture(t,'/my-account',guest);
 assert.equal(d.querySelectorAll('.id-local').length,1);
 assert.equal(d.querySelectorAll('.identity-mark circle').length,96);
 assert.equal(d.querySelector('.id-primary').search,'?returnTo=%2Faccount%2Fpartner');
 assert.equal(d.querySelector('.id-links a').search,d.querySelector('.id-primary').search);
 assert.equal(d.querySelector('#google-signin').hidden,true);
 assert.ok(d.querySelector('a[href="/account/reset-password"]'));
 assert.equal(d.querySelectorAll('.account-tabs').length,0);
});
test('asynchronous account data and form updates retain their handlers, avoid duplicate UI and treat names as text',async t=>{
 const d=fixture(t,'/account',signed);
 const root=d.querySelector('#account-root');
 let calls=0;
 d.querySelector('#logout').onclick=()=>calls++;
 d.querySelector('.id-signout').click();assert.equal(calls,1);
 d.querySelector('#direct-overview-root').innerHTML='<div class="rd-welcome"><h1>Hey, &lt;b&gt;Alex&lt;/b&gt;.</h1><span>Active through June</span></div><div class="rd-overview-grid"><section class="ae-panel"><a href="/account/purchases">Orders</a></section><section id="rewards-and-credit"><small>Rewards</small><p class="rd-balance-note"></p></section></div>';
 await Promise.resolve();
 assert.equal(d.querySelector('.id-name').textContent,'<b>Alex</b>');
 assert.equal(d.querySelector('.id-name b'),null);
 assert.equal(d.querySelector('.id-plan').textContent,'Active through June');
 assert.match(d.querySelector('.rd-balance-note').textContent,/USD/);
 assert.equal(d.querySelectorAll('h1').length,1);
 root.innerHTML='<h1>Sign in</h1><form id="login" class="account-form"><input name="email"><button>Submit</button></form>';
 const form=d.querySelector('#login');form.onsubmit=e=>{e.preventDefault();calls++};
 await Promise.resolve();
 assert.equal(form,d.querySelector('#login'));form.querySelector('button').click();
 assert.equal(calls,2);assert(!d.querySelector('.id-signout'));
 assert.equal(d.querySelectorAll('.identity-mark').length,1);
});
test('shared checkout documents do not acquire account chrome or styles',t=>{
 for(const p of ['/checkout','/bulk-orders/checkout','/subscribe-and-save/checkout','/accounting']){
  const d=fixture(t,p,signed);
  assert(!d.querySelector('.id-local,[data-pure-identity]'));
 }
});
test('the legacy store mask and hidden disclosure artwork cannot cover the inline header icons',()=>{
 const css=fs.readFileSync(require.resolve('../scripts/plain-store.css'),'utf8');
 assert.match(css,/header\.pure-public-header a\.pure-wordmark:has\(> svg\)\s*\{[^}]*mask:none;[^}]*background:transparent/);
 assert.match(css,/\.pure-public-menu summary > svg \{ display:block/);
 assert.match(fs.readFileSync(require.resolve('../scripts/collection/publish.cjs'),'utf8'),/identity=chrome\+block\('account'\)/);
});
test('no flash of the sign-in controls while resolving the session',t=>{
 const d=fixture(t,'/my-account','<h1 data-account-loading>Loading your account…</h1>');
 assert.equal(d.querySelectorAll('.identity-mark,.id-links a[href^="/account/login"]').length,0);
});
