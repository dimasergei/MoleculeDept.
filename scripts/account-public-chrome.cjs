'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {JSDOM} = require('jsdom');
const {publicHeader,productHeader} = require('../lib/plain-shell.cjs');

// This file is the shared output for /account, /my-account and old account
// aliases. Leave the original main, dialogs, scripts and route map intact.
// Apply on both native input and repeat publishes of already-styled HTML.
const accountStyles=fs.readFileSync(path.join(__dirname,'account-body.css'),'utf8');
function refreshAccountChrome(html,{header=publicHeader??productHeader}={}){
  const dom=new JSDOM(html);
  try{
    const doc=dom.window.document;
    const current=doc.querySelector('body > header.plain-top');
    if(!current||!doc.querySelector('#account-root'))throw Error('Missing account shell');
    current.outerHTML=header;
    for(const dock of doc.querySelectorAll('body > nav.pure-dock'))dock.remove();
    const shell=doc.querySelector('body > header.pure-header');
    if(!shell?.querySelector('a.pure-wordmark svg')||doc.querySelectorAll('body > header a[href="/cart"][data-plain-bag]').length!==1)
      throw Error('Account shell must provide the PURE icon and one native cart link');
    if(doc.querySelector('main#ap-main-account')){
      let styles=doc.querySelector('head > style[data-pure-account-body]');
      if(!styles){
        styles=doc.createElement('style');
        styles.dataset.pureAccountBody='';
        doc.head.append(styles);
      }
      styles.textContent=accountStyles;
    }
    return dom.serialize();
  } finally {dom.window.close();}
}

module.exports={refreshAccountChrome};
