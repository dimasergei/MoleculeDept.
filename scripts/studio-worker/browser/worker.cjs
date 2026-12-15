'use strict';
const {createHash}=require('node:crypto');
const {model,version,task,workflow,maxBytes,identifier,parse,accepts,result}=require('../../../lib/studio-compute/browser');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const ensure=ok=>{if(!ok)throw Error('Saved HTML check failed.');};
const tags=new Set(('div span p a h1 h2 h3 h4 h5 h6 section main article header footer nav aside address figure figcaption '+
  'blockquote b i big small u s strong em mark code pre kbd sub sup time br hr ol ul li dl dt dd fieldset legend form label '+
  'input select textarea option optgroup button table caption thead tfoot tbody tr th td details summary').split(' '));
const skip=new Set('head script style base title meta noscript object embed applet iframe frame frameset audio video canvas svg math template link img source track'.split(' '));
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

// Parse without a browser. Construct a second, inert document using positive
// allowlists. Never carry URLs, handlers, styles, stored field values, native
// submit buttons or arbitrary markup into Chromium.
function sanitize(text){
  const doc=require('parse5').parse(text);
  let count=0;
  function visit(node,depth=0){
    ensure(depth<=96&&++count<=10000);
    if(node.nodeName==='#text')return escape(node.value);
    const tag=node.tagName,attrs=Object.fromEntries((node.attrs||[]).map(a=>[a.name,a.value]));
    if(skip.has(tag)||node.namespaceURI&&node.namespaceURI!=='http://www.w3.org/1999/xhtml'||
      Object.hasOwn(attrs,'hidden')||Object.hasOwn(attrs,'data-private')||attrs['aria-hidden']==='true'||
      /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attrs.style||''))return '';
    const children=()=>(node.childNodes||[]).map(n=>visit(n,depth+1)).join('');
    if(!tags.has(tag))return children();
    let props='';
    if(['input','textarea','select'].includes(tag)&&
      /password|passwd|secret|token|credit|card|api[-_]?key|csrf|cvv|cvc|otp|one-time-code|cc-/i.test([attrs.id,attrs.name,attrs.autocomplete].join(' ')))return '';
    if(tag==='input'){
      const type=(attrs.type||'text').toLowerCase();
      if(!['text','search','number','checkbox','radio'].includes(type))return '';
      props+=' type="'+type+'"';
    }
    if(tag==='button')props+=' type="button"';
    if(identifier.test(attrs.id||''))props+=' id="'+attrs.id+'"';
    const classes=(attrs.class||'').split(/\s+/).filter(v=>identifier.test(v)).slice(0,12);
    if(classes.length)props+=' class="'+classes.join(' ')+'"';
    for(const b of ['readonly','disabled','open'])if(Object.hasOwn(attrs,b))props+=' '+b;
    const start='<'+tag+props+'>';
    return ['input','br','hr'].includes(tag)?start:start+(tag==='textarea'?'':children())+'</'+tag+'>';
  }
  const body=visit(doc);
  ensure(Buffer.byteLength(body)<=2*maxBytes);
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" '+
    'content="default-src \'none\'; form-action \'none\'; base-uri \'none\'; object-src \'none\'"></head><body>'+body+'</body></html>';
}
async function step(page,{target,op,value}){
  const item=page.locator('css='+target);
  const count=await item.count();
  if(op==='count')return count;
  ensure(count===1&&await item.isVisible());
  const tag=await item.evaluate(el=>el.localName);
  if(op==='read')return (await item.innerText()).trim();
  if(op==='table'){
    ensure(tag==='table'&&await item.locator('table').count()===0);
    return item.evaluate(el=>Array.from(el.rows,row=>Array.from(row.cells,c=>c.innerText.trim())));
  }
  if(op==='fill'){
    ensure(tag==='input'||tag==='textarea');
    await item.fill(value);
    return await item.inputValue()===value;
  }
  if(op==='check'){
    ensure(tag==='input');
    await item.check();
    return item.isChecked();
  }
  if(op==='expand'){
    ensure(tag==='details');
    if(!await item.evaluate(el=>el.open))await item.locator(':scope > summary').click();
    return item.evaluate(el=>el.open);
  }
  if(op==='select'){
    ensure(tag==='select');
    await item.selectOption({label:value});
    return await item.evaluate(el=>el.selectedOptions[0]?.label)===value;
  }
  if(op==='assert')return (await item.innerText()).includes(value);
  ensure(false);
}

async function observe(html,steps){
  const {chromium}=require('playwright-core');
  const browser=await chromium.launch({executablePath:'/opt/chromium',headless:true,timeout:15000,
    env:{PATH:'/usr/bin:/bin',HOME:'/tmp',LD_LIBRARY_PATH:'/opt/lib',FONTCONFIG_FILE:'/opt/fonts.conf',LANG:'C.UTF-8'},
    args:['--disable-gpu','--disable-webgl','--disable-background-networking','--disable-dev-shm-usage',
      '--disable-extensions','--disable-breakpad','--disable-crash-reporter','--disable-software-rasterizer']});
  try{
    const context=await browser.newContext({javaScriptEnabled:false,offline:true,serviceWorkers:'block',
      acceptDownloads:false,bypassCSP:false,permissions:[],viewport:{width:1280,height:720}});
    let requests=0;
    await context.route('**/*',route=>{requests++;return route.abort();});
    const page=await context.newPage();
    page.setDefaultTimeout(3000);
    await page.setContent(html,{waitUntil:'domcontentloaded'});
    const results=[];
    for(const action of steps){
      const observed=await step(page,action);
      results.push({op:action.op,target:action.target,observed});
      ensure(observed!==false&&Buffer.byteLength(JSON.stringify(results))<255*1024);
    }
    ensure(requests===0&&page.url()==='about:blank'&&context.pages().length===1&&page.frames().length===1);
    return {engine:browser.version(),results};
  } finally{await browser.close();}
}

async function run(job){
  const shape={schema:1,task,model,version,workflow};
  ensure(Object.keys(shape).every(k=>shape[k]===job[k]));
  const probe=job.action==='describe';
  const input=probe?Buffer.from('<p>Browser ready</p>'):Buffer.from(job.attachment.base64,'base64');
  const source_sha256=hash(input),mime='application/json';
  const text=probe?'Read the page':job.text;
  ensure(input.length>0&&input.length<=maxBytes&&(probe||source_sha256===job.attachment.sha256&&accepts({model:{id:model},task},job.attachment,text)));
  const html=sanitize(new TextDecoder('utf-8',{fatal:true}).decode(input));
  const data=await observe(html,parse(text));
  const bytes=Buffer.from(JSON.stringify({schema:1,source_sha256,...data}));
  result({model,operation:task,input:{sha256:source_sha256}},bytes,mime,text);
  if(probe){
    ensure(data.results[0].observed==='Browser ready');
    return {...shape,state:'ready'};
  }
  return {...shape,id:job.id,state:'completed',
    text:'Checked '+data.results.length+' steps in offline Chromium on a sanitized HTML copy. Open the JSON for observations. No scripts ran or forms were submitted.',
    artifact:{mime,sha256:hash(bytes),base64:bytes.toString('base64')}};
}

async function main(){
  let size=0;
  const parts=[];
  for await(const chunk of process.stdin){size+=chunk.length;ensure(size<2*maxBytes);parts.push(chunk);}
  process.stdout.write(JSON.stringify(await run(JSON.parse(Buffer.concat(parts).toString('utf8')))));
}
if(require.main===module)main().catch(()=>{console.error('Saved HTML job rejected.');process.exitCode=1;});
module.exports={sanitize,run};
