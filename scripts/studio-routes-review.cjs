'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-routes',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const profile={id:'reader',task:'text-generation',engine:'ollama',location:'local',max_usd:0,version:'v1',
    seconds:45,metadata:{context_length:4096,max_output:128}};
  const question='What is six times seven?';
  const f=await workbench(host.api,{config:{worker:'local',profiles:[profile],bindings:{reader:{}}},options:{engines:{
    ollama:{probe:async()=>true,run:async({args})=>{
      assert.equal(args.text,question);
      return {state:'completed',text:'The verified answer is 42.'};
    }}
  }}});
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
    await page.locator('#st-model-open').click();
    await page.locator('#st-model-picker-open').click();
    await button('Infrastructure').click();
    const form=dialog.locator('.st-infrastructure form').first();
    const task=form.locator('textarea');
    await task.fill('Generate a video from scratch.');
    await dialog.locator('summary').filter({hasText:'Compare routes'}).click();
    await dialog.getByLabel('Where to run').selectOption('local');
    await button('Compare options').click();
    await dialog.getByText('No compatible route is ready',{exact:false}).waitFor();
    await button('Review public search').click();
    assert.equal(await dialog.getByLabel('Public search term').inputValue(),'Wan');
    assert.equal(await dialog.getByLabel('Where to search').inputValue(),'huggingface');
    assert.equal(host.api.calls.filter(c=>c.action==='capability_search').length,0);
    await button('Close search').click();
    await task.fill(question);
    assert.equal(await dialog.getByText('No compatible route is ready',{exact:false}).count(),0);
    await button('Compare options').click();
    await button('Select reader').waitFor();
    await button('Select reader').scrollIntoViewIfNeeded();
    await check('suggestions');
    assert.equal((await f.store.computeOverview()).jobs.length,0);
    assert.equal(host.api.calls.filter(c=>c.action==='run_start').length,0);
    assert.equal(host.api.calls.filter(c=>c.action==='compute_advice').length,2);
    await button('Select reader').click();
    assert.equal(await form.getByLabel('Worker',{exact:true}).inputValue(),'profile/reader');
    await button('Review in Work').click();
    const approve=page.getByRole('button',{name:'Approve job',exact:true});
    await approve.waitFor();
    assert.equal(await f.worker.poll(),null);
    const start=host.api.calls.find(c=>c.action==='run_start');
    assert.equal(start.body.routing.model_id,'studio-compute/profile/reader');
    assert.equal(start.body.routing.budget_usd,0);
    assert.deepEqual(start.body.enabled_connection_ids,[]);
    const dims=await page.locator('.st-run-confirmation').evaluate(x=>[x.clientWidth,x.scrollWidth,document.documentElement.scrollWidth]);
    assert.ok(dims[0]>0&&dims[1]<=dims[0]+1&&dims[2]<=width+1,'Approval overflow '+dims);
    await page.screenshot({path:path.join(out,width+'-approval.png')});
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
    const jobs=(await f.store.computeOverview()).jobs;
    assert.equal(jobs.length,1);
    assert.equal((await f.worker.poll()).state,'completed');
    await page.getByText('The verified answer is 42.',{exact:false}).last().waitFor({timeout:15000});
    const saved=await f.store.getRun({runId:jobs[0].run_id});
    assert.equal(saved.run.status,'completed');assert.equal(saved.run.model_calls,0);
    assert.equal(saved.run.spent_usd,0);
    await page.screenshot({path:path.join(out,width+'-completed.png')});
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Mismatched media, private route comparison, reviewed job and receipt passed');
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
  try{
    for(const width of [320,390,1280]){
      await review(browser,width);
      await require('./studio-vision-review.cjs').vision(browser,width,engine,out);
      await require('./studio-price-review.cjs').price(browser,width,engine,out);
    }
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
