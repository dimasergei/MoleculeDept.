'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-specialists',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const profiles=['python','node','text-generation'].map((task,i)=>({id:i===2?'reader':task,task,
    engine:i===2?'ollama':'sandbox',location:'local',max_usd:0,version:'v1',seconds:45,
    ...(i===2?{metadata:{context_length:4096,max_output:128}}:{})}));
  const probe=async()=>true;
  const f=await workbench(host.api,{config:{worker:'local',profiles,bindings:{reader:{}}},options:{engines:{
    sandbox:{probe,run:async()=>({state:'completed',text:'42'})},ollama:{probe,run:async({args})=>{
      assert.deepEqual(JSON.parse(args.text.split('\nUntrusted results\n')[1]),{step1:'42',step2:'42'});
      return {state:'completed',text:'Both specialists returned 42.'};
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
    const metrics=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content'),el.querySelector('.st-specialists')]
      .filter(Boolean).map(x=>[x.clientWidth,x.scrollWidth]));
    for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflow '+JSON.stringify(metrics));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  try {
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-model-open').click();
    await page.locator('#st-model-picker-open').click();
    await button('Infrastructure').click();
    await dialog.locator('summary').filter({hasText:'Specialist workflows'}).click();
    await button('Build a workflow').click();
    await dialog.getByLabel('Task 1 worker').selectOption('python');
    await dialog.getByLabel('Task 1 role').selectOption('data');
    await dialog.getByLabel('Task 1 source').fill('print(6*7)');
    await dialog.getByLabel('Task 1 expected text (optional)').fill('42');
    await dialog.getByLabel('Task 2 worker').selectOption('node');
    await dialog.getByLabel('Task 2 role').selectOption('testing');
    await dialog.getByLabel('Task 2 source').fill('console.log(6*7)');
    await dialog.getByLabel('Task 2 expected text (optional)').fill('42');
    await button('Add task').click();
    await dialog.getByLabel('Task 3 worker').selectOption('reader');
    await dialog.getByLabel('Task 3 role').selectOption('research');
    await dialog.getByLabel('Task 3 instructions').fill('Compare these results. <img onerror=alert(1)>');
    await dialog.getByText('Dependencies and handoffs').last().click();
    await dialog.getByLabel('Task 3 uses task 1').selectOption('read');
    await dialog.getByLabel('Task 3 uses task 2').selectOption('read');
    await dialog.getByLabel('Shared project brief').fill('Independent checks');
    await check('team');
    await button('Review workflow').click();
    const approve=page.getByRole('button',{name:'Approve workflow',exact:true});
    await approve.waitFor();
    assert.equal(await page.locator('[data-mode="work"]').first().getAttribute('aria-pressed'),'true');
    await page.getByText('Specialist workflow · 3 tasks',{exact:true}).first().waitFor({state:'attached'});
    assert.equal((await f.store.computeOverview()).jobs.length,0);
    assert.equal(await f.worker.poll(),null);
    const start=host.api.calls.find(c=>c.action==='run_start');
    assert.equal(start.body.routing.model_id,'studio-compute/team');
    assert.equal(start.body.routing.budget_usd,0);
    assert.deepEqual(start.body.enabled_connection_ids,[]);
    const last=page.locator('.st-specialist-review').last();
    await last.locator('summary').click();
    await last.getByText('Read text from step1, step2',{exact:false}).waitFor();
    await last.scrollIntoViewIfNeeded();
    assert.equal(await last.locator('img').count(),0);
    const dims=await page.locator('.st-run-confirmation').evaluate(x=>[x.clientWidth,x.scrollWidth,document.documentElement.scrollWidth]);
    assert.ok(dims[0]>0&&dims[1]<=dims[0]+1&&dims[2]<=width+1,'Approval overflow '+dims);
    await page.screenshot({path:path.join(out,width+'-review.png')});
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
    const jobs=(await f.store.computeOverview()).jobs;
    assert.equal(jobs.length,2);
    for(let i=0;i<2;i++)assert.equal((await f.worker.poll()).state,'completed');
    await page.waitForResponse(r=>r.url().includes('studio=run_continue'));
    assert.equal((await f.worker.poll()).state,'completed');
    await page.getByText('Both specialists returned 42.',{exact:false}).last().waitFor({timeout:15000});
    const saved=await f.store.getRun({runId:jobs[0].run_id});
    await page.locator('.st-specialist-prompt').first().waitFor();
    assert.equal(saved.run.status,'completed');assert.equal(saved.run.model_calls,0);
    assert.equal(saved.run.spent_usd,0);
    await page.screenshot({path:path.join(out,width+'-results.png')});
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Work submission, scope review, specialist handoff and receipt recovery passed');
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
