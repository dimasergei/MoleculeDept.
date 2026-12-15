'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-registry',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const profile={id:'reader',task:'text-generation',engine:'ollama',location:'local',max_usd:0,version:'v1',
    seconds:45,metadata:{context_length:4096,max_output:128}};
  const f=await workbench(host.api,{config:{worker:'local',profiles:[profile],bindings:{reader:{}}},options:{engines:{
    ollama:{probe:async()=>true,run:assert.fail}
  }}});
  const sample=require('../tests/helpers/studio-venice-fixture.cjs');
  f.env.VENICE_API_KEY='synthetic-venice-fixture';
  f.routes.add('compute_models');
  const ids=[],requests=[];
  let denied=false;
  f.dependencies.fetchImpl=async(url,init)=>{
    const u=new URL(url);
    requests.push({url,method:init.method||'GET'});
    if(u.origin!=='https://api.venice.ai')return new Response('',{status:503});
    if(u.pathname.endsWith('/rate_limits'))return Response.json(sample.limits({accessPermitted:!denied}));
    if(u.pathname.endsWith('/models'))return Response.json({data:[sample.model(host.api.models[0]),
      sample.model({...host.api.models[0],name:'<img src=x onerror="throw 1">',id:'adversarial'})]});
    return new Response('',{status:500});
  };
  const real=process.env.STUDIO_TEST_OLLAMA_DIGEST;
  const context=await browser.newContext({viewport:{width,height:width<600?700:900},isMobile:width<600,
    hasTouch:width<600,ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  // The isolated page deliberately disallows all external connections. Expose
  // only the two read-only operations, pointed at the private CPU test service.
  await page.exposeFunction('testLocalInventory',async path=>{
    assert.ok(['/api/status','/api/tags'].includes(path));
    const tags=path==='/api/tags';
    const body=real?await fetch('http://127.0.0.1:11458'+path,{redirect:'error'}).then(r=>r.json()):
      tags?{models:[{name:'studio-qwen-smoke:latest',digest:'b'.repeat(64),size:123456}]}:{cloud:{disabled:true}};
    if(tags)ids.push(...body.models.map(m=>m.digest));
    return body;
  });
  await page.addInitScript(()=>{
    const original=window.fetch.bind(window);
    window.fetch=async(input,options)=>{
      const url=new URL(input instanceof Request?input.url:input,location.href);
      if(url.origin!=='http://127.0.0.1:11435')return original(input,options);
      if(url.search||options.method!=='GET'||options.credentials!=='omit')throw Error('Only anonymous metadata reads allowed');
      return Response.json(await window.testLocalInventory(url.pathname));
    };
  });
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.origin!==host.origin){errors.push('unexpected external request');return route.abort();}
    return route.continue();
  });
  const dialog=page.locator('#st-dialog');
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const check=async name=>{
    const metrics=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content'),el.querySelector('.st-registry')]
      .filter(Boolean).map(x=>[x.clientWidth,x.scrollWidth]));
    for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflow '+JSON.stringify(metrics));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  try {
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-model-open').click();
    await page.locator('#st-model-picker-open').click();
    await button('Infrastructure').click();
    const expand=async name=>dialog.locator('summary').filter({hasText:name}).click();
    await expand('Models and workers');
    await expand('Search model registry');
    const form=dialog.locator('.st-registry');
    const query=form.getByRole('searchbox');
    const source=form.getByLabel('Model source'),state=form.getByLabel('Show models');
    await source.selectOption('device');
    await button('Next models').click();
    await form.getByText(/^9–/).waitFor();
    await button('Previous models').click();
    await source.selectOption('worker');
    await query.fill('reader');
    await state.selectOption('ready');
    await form.locator('.st-package > summary').click();
    await check('worker');
    await button('Choose worker').click();
    assert.equal(await dialog.getByLabel('Worker',{exact:true}).inputValue(),'profile/reader');
    await expand('Check more sources');
    await query.fill('private-search-do-not-send');
    assert.equal(requests.length,0);
    if(width===1280){
      await button('Check Ollama').click();
      await form.getByText(/reported by your Mac/).waitFor();
      await state.selectOption('installed');
      await query.fill('studio-qwen-smoke');
      await form.locator('.st-package > summary').click();
      assert.ok(ids.includes(real||'b'.repeat(64)));
      await form.getByText('Model details',{exact:true}).click();
      await form.getByText('SHA-256 '+(real||'b'.repeat(64)),{exact:false}).waitFor();
      await button('Open installed model').waitFor();
      await check('device');
      await query.fill('private-search-do-not-send');
    }
    assert.equal(host.api.calls.filter(c=>c.action==='compute_models').length,0);
    await button('Check hosted accounts').click();
    await form.getByText(/account listing/).waitFor();
    await state.selectOption('connected');
    await query.fill('adversarial');
    await form.getByText(/<img src=/).waitFor();
    assert.equal(await form.locator('img').count(),0);
    denied=true;
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=compute_models')),button('Check hosted accounts').click()]);
    await query.fill('test/free');
    await form.locator('.st-package summary').filter({hasText:'Catalogue only'}).click();
    assert.equal(await button('Open in model picker').count(),0);
    denied=false;
    await button('Check hosted accounts').click();
    await form.locator('.st-package summary').filter({hasText:'Account connected'}).click();
    await button('Open in model picker').scrollIntoViewIfNeeded();
    await check('hosted');
    await button('Open in model picker').click();
    assert.equal(await dialog.getByRole('searchbox').inputValue(),'test/free');
    assert.ok(requests.every(r=>r.method==='GET'&&!/private-search|studio-qwen-smoke/.test(r.url)));
    assert.equal(host.api.calls.filter(c=>c.action==='run_start'||c.action==='chat').length,0);
    assert.equal((await f.store.computeOverview()).jobs.length,0);
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Registry pagination, privacy, account checks and worker selection passed',width===1280&&real?'with local Ollama tags':'');
  }catch(e){
    console.error('Synthetic failures',host.failures,errors,host.api.calls.slice(-10).map(c=>[c.action,c.error]));
    await page.screenshot({path:path.join(out,width+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{await context.close();await f.close();await host.close();}
}
async function main(){
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert.ok(['chromium','webkit'].includes(engine));
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?{executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{for(const width of [320,390,1280])await review(browser,width);}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
