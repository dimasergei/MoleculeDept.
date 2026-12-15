'use strict';
// Exercise the paid approval UI against real local Work RPCs. No provider traffic.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const {guarded,first,common}=require('../tests/helpers/studio-volume.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-volume',engine);
async function review(browser,width,scenario) {
  const host=await serve(),errors=[],cleanups=[()=>host.close()];
  const label=width+'-'+scenario,guard=scenario!=='legacy';
  const context=await browser.newContext({viewport:{width,height:width<600?700:900},isMobile:width<600,
    hasTouch:width<600,ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin!==host.origin){errors.push('unexpected external request');return route.abort();}
    return route.continue();
  });
  try{
    const remote=await guarded({after:fn=>cleanups.push(fn)},scenario==='queue'?'serverless':'pod');
    const s=await remote.create(guard?remote.volume_guard:null);
    const f=await workbench(host.api,{config:s.config,options:{env:s.deps.env,runpodFetch:s.fetchImpl,
      runpodOptions:{volumeSession:remote.open,pause:async()=>{},now:Date.now}}});
    cleanups.push(()=>f.close());
    await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
    const dialog=page.locator('#st-dialog');
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-model-open').click();
    await page.locator('#st-model-picker-open').click();
    await dialog.getByRole('button',{name:'Infrastructure',exact:true}).click();
    const form=dialog.locator('.st-infrastructure form').first();
    const worker=form.getByLabel('Worker',{exact:true});
    await worker.selectOption('profile/podtext');
    await dialog.locator('summary').filter({hasText:'GPU resources and storage'}).click();
    await dialog.getByText(guard?'Inventory matched the review':'Model checks after startup',{exact:false}).last().waitFor();
    await form.locator('textarea').fill('Write one sentence about the ocean.');
    await form.getByRole('button',{name:'Review in Work',exact:true}).click();
    const approve=page.getByRole('button',{name:'Approve up to $0.25',exact:true});
    await approve.waitFor();
    const review=page.locator('.st-run-confirmation');
    const text=await review.innerText();
    assert.ok(text.includes(first.id));
    assert.match(text,guard?/metadata matched the checksum review .+ before submission/:/Missing or changed files can incur charges/);
    assert.match(text,/volume remains billable/);
    for(const v of [...Object.values(remote.env),remote.volume_guard.signature,remote.volume_guard.inventory])
      assert.ok(!(await page.content()).includes(v));
    const dims=await review.evaluate(x=>[x.clientWidth,x.scrollWidth,document.documentElement.scrollWidth]);
    assert.ok(dims[0]>0&&dims[1]<=dims[0]+1&&dims[2]<=width+1,'Overflow '+dims);
    await review.getByText(guard?'File metadata matched':'Files will be checked',{exact:false}).evaluate(x=>x.scrollIntoView({block:'center'}));
    await page.screenshot({path:path.join(out,label+'-review.png')});
    const start=host.api.calls.find(c=>c.action==='run_start');
    assert.equal(start.body.routing.model_id,'studio-compute/profile/podtext');
    assert.equal(start.body.routing.budget_usd,0.25);assert.equal(start.body.routing.allow_paid,true);
    assert.deepEqual(start.body.enabled_connection_ids,[]);
    assert.equal(await f.worker.poll(),null);
    const writes=()=>s.calls.filter(c=>c.method!=='GET');
    assert.equal(writes().length,0);
    if(guard){
      if(scenario==='changed')remote.data.delete(common);
      await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
      const jobs=(await f.store.computeOverview()).jobs;
      assert.equal(jobs.length,1);
      const status=page.locator('.st-activity-status').last();
      await status.filter({hasText:/Waiting for the worker|Queued/}).waitFor();
      const settled=page.waitForResponse(r=>r.url().includes('studio=run_continue'),{timeout:16000});
      const [result]=await Promise.all([f.worker.poll(),settled]);
      if(scenario==='changed'){
        assert.equal(result.state,'failed');
        await page.locator('.st-message.is-assistant').filter({hasText:'No GPU job started.'}).waitFor({timeout:15000});
        assert.equal(await page.locator('.st-message-note').count(),0);
        assert.equal(writes().length,0);assert.equal((await f.store.resourceSettings()).totals.reserved_usd,0);
      }else{
        assert.equal(result.state,'completed');
        assert.equal(writes().filter(c=>c.method==='POST'&&c.path===(scenario==='queue'?'myendpoint/run':'pods')).length,1);
        assert.equal(writes().filter(c=>c.method==='DELETE').length,scenario==='queue'?0:1);
        await page.getByText('result',{exact:true}).last().waitFor({timeout:15000});
      }
      const saved=await f.store.getRun({runId:jobs[0].run_id});
      assert.equal(saved.run.status,result.state);assert.equal(saved.run.model_calls,0);
      await page.screenshot({path:path.join(out,label+'-outcome.png')});
    }
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,scenario,'simulated RunPod review passed');
  }catch(e){
    console.error('Synthetic failures',host.failures,errors,host.api.calls.slice(-10).map(c=>[c.action,c.error]));
    await page.screenshot({path:path.join(out,label+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{await context.close();for(const fn of cleanups.reverse())await fn();}
}
async function main(){
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert.ok(['chromium','webkit'].includes(engine));
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?{executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{for(const [width,scenario] of [[320,'pod'],[390,'changed'],[390,'legacy'],[1280,'queue']])await review(browser,width,scenario);}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
