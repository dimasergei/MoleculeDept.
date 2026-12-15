'use strict';
// Local page and SQL-backed fixtures. Optional real inference is pinned to loopback.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-composer',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  host.api.configured=false;host.api.models=[];
  const profile={id:'reader',task:'text-generation',engine:'ollama',location:'local',max_usd:0,version:'v1',
    seconds:45,metadata:{context_length:4096,max_output:128}};
  const sha256=process.env.STUDIO_TEST_OLLAMA_DIGEST;
  if(sha256)assert.match(sha256,/^[0-9a-f]{64}$/);
  const question='What is six multiplied by seven? Respond with only the number.';
  const f=await workbench(host.api,sha256?{
    config:{worker:'local',profiles:[{...profile,model:'studio-qwen-smoke:latest',sha256,license:'Apache-2.0',
      seconds:60,metadata:{context_length:2048,max_output:64}}],
      bindings:{reader:{origin:'http://127.0.0.1:11458',self_hosted:true,no_provider_charge:true,license_reviewed:true}}}
  }:{config:{worker:'local',profiles:[profile],bindings:{reader:{}}},options:{engines:{
    ollama:{probe:async()=>true,run:async({args})=>{
      assert.equal(args.text,question);
      return {state:'completed',text:'The verified answer is 42.'};
    }}
  }}});
  const status=await f.request(undefined,'status','GET');
  assert.equal(status.code,200);
  assert.equal(status.data.connected,false);
  assert.equal(status.data.capabilities.workers.local_free,1);
  const api=host.api.fetch;
  host.api.fetch=async(input,opts)=>{
    if(new URL(input,'https://studio.example').searchParams.get('studio')==='status')return Response.json(status.data);
    return api(input,opts);
  };
  const context=await browser.newContext({viewport:{width,height:width<600?700:900},isMobile:width<600,
    hasTouch:width<600,ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin!==host.origin){errors.push('unexpected external request');return route.abort();}
    return route.continue();
  });
  const dialog=page.locator('#st-dialog');
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const check=async name=>{
    const metrics=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content'),el.querySelector('.st-route-review')]
      .filter(Boolean).map(x=>[x.clientWidth,x.scrollWidth]));
    for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflow '+JSON.stringify(metrics));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  try {
    await page.goto(host.origin+'/admin-studio.html');
    const input=page.locator('#st-input');
    await input.fill('Generate a video from scratch.');
    const shortcut=page.getByRole('button',{name:'Choose workers',exact:true});
    await shortcut.waitFor();
    assert.equal(await page.locator('#st-connection-title').innerText(),'Workers are ready');
    assert.equal(await page.locator('#st-send').isDisabled(),true);
    assert.ok(await page.locator('#st-connection').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:path.join(out,width+'-available.png')});
    if(width===390){
      await page.locator('#st-model-open').click();
      await page.getByRole('button',{name:'Use workers in Work'}).click();
    }else await shortcut.click();
    await button('Use local workers only').waitFor();
    assert.equal(await button('Allow all zero-charge workers').count(),0);
    await check('scope');
    await button('Use local workers only').click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.locator('#st-model-label').innerText(),'Local workers');
    assert.equal(await page.locator('[data-mode=work]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#st-connection').isVisible(),false);
    assert.equal(await page.locator('#st-voice-conversation').isVisible(),false);
    await page.locator('#st-send').click();
    await dialog.getByText('No compatible route is ready',{exact:false}).waitFor();
    assert.equal(await dialog.getByLabel('Where to run').inputValue(),'local');
    await check('missing');
    await button('Review public search').click();
    assert.equal(await dialog.getByLabel('Public search term').inputValue(),'Wan');
    assert.equal(host.api.calls.filter(c=>c.action==='capability_search').length,0);
    assert.equal(host.api.calls.filter(c=>c.action==='run_start').length,0);
    await page.locator('#st-dialog-close').click();
    assert.equal(await input.inputValue(),'Generate a video from scratch.');
    await input.fill(question);
    await page.locator('[data-mode=chat]').click();
    assert.equal(await page.locator('#st-send').isDisabled(),true);
    await page.locator('[data-mode=work]').click();
    await page.locator('#st-send').click();
    const approve=page.getByRole('button',{name:'Approve job',exact:true});
    await approve.waitFor();
    assert.equal(await f.worker.poll(),null);
    const start=host.api.calls.find(c=>c.action==='run_start');
    assert.deepEqual(start.body.routing,{mode:'fixed_free',model_id:'studio-compute/local',allow_paid:false,budget_usd:0});
    assert.equal(start.body.routing.budget_usd,0);
    assert.deepEqual(start.body.enabled_connection_ids,[]);
    const dims=await page.locator('.st-run-confirmation').evaluate(x=>[x.clientWidth,x.scrollWidth,document.documentElement.scrollWidth]);
    assert.ok(dims[0]>0&&dims[1]<=dims[0]+1&&dims[2]<=width+1,'Approval overflow '+dims);
    await page.screenshot({path:path.join(out,width+'-approval.png')});
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
    const jobs=(await f.store.computeOverview()).jobs;
    assert.equal(jobs.length,1);
    assert.equal((await f.worker.poll()).state,'completed');
    await page.locator('#st-messages .is-assistant .st-message-content').filter({hasText:sha256?/^\s*42\.?\s*$/:/The verified answer is 42\./}).last().waitFor({timeout:15000});
    const saved=await f.store.getRun({runId:jobs[0].run_id});
    assert.equal(saved.run.status,'completed');assert.equal(saved.run.model_calls,0);
    assert.equal(saved.run.spent_usd,0);
    if(sha256){
      const check=(await f.store.computeOverview()).jobs[0];
      assert.equal(check.route.sha256,sha256);
      assert.ok(check.metrics.input_tokens>0&&check.metrics.output_tokens>0);
      console.log('Verified loopback Ollama',JSON.stringify(check.metrics));
    }
    await page.locator('#st-stop').waitFor({state:'hidden'});
    assert.equal(await page.locator('#st-model-label').innerText(),'Local workers');
    assert.equal(host.api.calls.filter(c=>c.action==='voice_speech').length,0);
    assert.equal(host.api.calls.filter(c=>c.action==='compute_advice').length,2);
    const thread=(await f.request(undefined,new URLSearchParams({studio:'thread',id:start.body.thread_id}),'GET')).data.thread;
    assert.equal(thread.model,'studio-compute/local');
    assert.deepEqual(thread.messages.map(m=>m.model),['studio-compute/local','studio-compute/local']);
    await page.screenshot({path:path.join(out,width+'-completed.png')});
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Disconnected composer, missing route recovery, approval, worker result and privacy passed');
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
