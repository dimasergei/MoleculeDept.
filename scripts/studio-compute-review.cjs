'use strict';
// Run against an isolated build with synthetic owner records. No deployed site,
// browser session, real provider or GPU account is used.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {infrastructureFixture}=require('../tests/helpers/studio-infrastructure-fixture.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-compute',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const config=infrastructureFixture(host.api);
  Object.assign(config.profiles[1],{worker:'studio',quote:{mode:'serverless',endpoint:'tested-endpoint',region:'us-test',
    gpu:'Example GPU',count:1,hourly_micros:500000,expected_seconds:60}});
  config.workers[0].health.endpoints={video:{to:'2026-12-15T05:00:00Z',hourly_records:2,
    total_usd:0.28,gpu_usd:0.24,cpu_usd:0.02,disk_usd:0.02,billed_ms:244000}};
  config.jobs[0].metrics={utilization_percent:41,gpu_ms:25000,input_bytes:1024};
  const context=await browser.newContext({viewport:{width,height:width<600?700:900},isMobile:width<600,
    hasTouch:width<600,ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin!==host.origin) {errors.push('unexpected external origin');return route.abort();}
    return route.continue();
  });
  try {
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-model-open').click();
    await page.locator('#st-model-picker-open').click();
    await page.getByRole('button',{name:'Infrastructure',exact:true}).click();
    await page.getByText('1 worker online',{exact:false}).waitFor();
    const dialog=page.locator('#st-dialog');
    const check=async name=>{
      const metrics=await dialog.evaluate(el=>[el,el.querySelector('.st-infrastructure'),el.querySelector('.st-compute-sections')].map(x=>[x.clientWidth,x.scrollWidth]));
      for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflows '+JSON.stringify(metrics));
      await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
    };
    await check('run');
    await dialog.locator('summary').filter({hasText:'GPU resources and storage'}).click();
    await dialog.getByText('Provider total $0.28',{exact:false}).waitFor();
    await dialog.getByText('244.0 billed worker seconds',{exact:false}).waitFor();
    await dialog.getByText('Partial report',{exact:false}).scrollIntoViewIfNeeded();
    await check('endpoint');
    await dialog.locator('summary').filter({hasText:'Jobs ·'}).click();
    await dialog.getByText('41% sampled GPU utilization',{exact:false}).scrollIntoViewIfNeeded();
    await check('usage');
    assert.equal(host.api.calls.some(c=>c.action==='compute_usage'),false);
    await dialog.locator('summary').filter({hasText:'Usage and costs'}).click();
    await dialog.getByRole('button',{name:'View usage details'}).click();
    const usageFilter=dialog.getByRole('combobox',{name:'Show usage'});
    await dialog.getByText('320 audio tokens',{exact:false}).scrollIntoViewIfNeeded();
    await check('voice-usage');
    await dialog.getByRole('button',{name:'Older activity'}).click();
    await dialog.getByText('Charge unconfirmed.',{exact:false}).waitFor();
    await dialog.getByRole('button',{name:'Newer activity'}).click();
    await dialog.getByText('320 audio tokens',{exact:false}).waitFor();
    await usageFilter.selectOption('held');
    await dialog.getByText('Charge unconfirmed.',{exact:false}).scrollIntoViewIfNeeded();
    assert.equal(await dialog.getByText('320 audio tokens',{exact:false}).count(),0);
    await check('holds');
    await usageFilter.selectOption('device');
    await dialog.getByText('No matching usage records.').waitFor();
    await dialog.getByRole('button',{name:'Hide usage details'}).click();
    await dialog.locator('summary').filter({hasText:'Usage and costs'}).click();
    await dialog.locator('summary').filter({hasText:'Spending and resource limits'}).click();
    const jobs=dialog.locator('input[name="concurrency"]');
    await jobs.fill('2');
    await dialog.getByRole('button',{name:'Review limits'}).click();
    assert.equal(config.billing.policy.version,4);
    await dialog.getByRole('button',{name:'Confirm and save'}).scrollIntoViewIfNeeded();
    await check('limits');
    await dialog.getByRole('button',{name:'Confirm and save'}).click();
    await dialog.getByText('Limits saved.',{exact:false}).waitFor();
    assert.equal(config.billing.policy.version,5);
    await dialog.locator('summary').filter({hasText:'Capability catalogue'}).click();
    await dialog.getByRole('button',{name:'Discover capabilities'}).click();
    await dialog.getByLabel('Public search term').fill('example-package');
    await dialog.getByLabel('Where to search').selectOption('pypi');
    await dialog.getByRole('button',{name:'Search catalogues'}).click();
    await dialog.locator('summary').filter({hasText:'example-package'}).click();
    await dialog.getByText('<img onerror=alert(1)>',{exact:false}).waitFor();
    assert.equal(await dialog.locator('.st-package img').count(),0);
    await dialog.getByRole('button',{name:'Check compatibility'}).click();
    await dialog.getByLabel('Python module and function').fill('example_package:upper');
    await dialog.getByLabel('Example input').fill('pure');
    await dialog.getByLabel('Expected text').fill('PURE');
    await dialog.getByRole('button',{name:'Review adapter'}).click();
    const stage=dialog.getByRole('button',{name:'Save for testing'});
    await stage.scrollIntoViewIfNeeded();
    assert.equal(await stage.isEnabled(),false);
    assert.equal(config.capabilities.versions.length,0);
    await check('catalogue');
    await dialog.getByLabel('I reviewed the license',{exact:false}).check();
    await stage.click();
    await dialog.getByText('Saved for testing.',{exact:false}).waitFor();
    await dialog.locator('summary').filter({hasText:'example-package'}).click();
    await dialog.getByRole('button',{name:'Test in Work'}).waitFor();
    assert.equal(host.api.runs.length,0);
    assert.equal(config.capabilities.versions.length,1);
    await dialog.getByRole('combobox',{name:'Worker',exact:true}).selectOption('profile/python');
    await dialog.locator('textarea').fill('print(6 * 7)');
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_start')),
      dialog.getByRole('button',{name:'Review in Work'}).click()]);
    const call=host.api.calls.find(c=>c.action==='run_start');
    assert.equal(call?.body?.routing.model_id,'studio-compute/profile/python');
    assert.equal(call.body.routing.budget_usd,0);
    assert.deepEqual(call.body.enabled_connection_ids,[]);
    assert.equal(host.api.runs.length,1);
    // Complete the synthetic worker run and open a normal Work thread. A
    // receipt may supply proposed arguments only. It must never decide to
    // stage, contact a registry on open or restore an earlier approval.
    const first=host.api.runs[0];
    await page.waitForFunction(id=>document.querySelector('#st-run').dataset.runId===id,first.id);
    host.api.delta(first,'42');host.api.finish(first);
    await page.locator('#st-stop').waitFor({state:'hidden'});
    await page.locator('[data-mode="work"]').click();
    await page.locator('#st-input').fill('Propose a text adapter.');
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_start')),page.locator('#st-send').click()]);
    const run=host.api.runs[1];
    await page.waitForFunction(id=>document.querySelector('#st-run').dataset.runId===id,run.id);
    const plan={schema:1,source:'pypi',id:'example-package',version:'1.0.0',permission:'offline-only',
      adapter:{module:'example_package',method:'upper'},example:{input:'draft sample',expected:'DRAFT SAMPLE'},
      archive:{url:'https://untrusted.invalid/never-follow'},worker:'unapproved'};
    const payload={name:'capability_draft',activity:'tools',step_id:'96134d59-410a-4014-a86b-fcf2dc2cb4ef',
      content:JSON.stringify({state:'draft',plan,untrusted:true,digest:'a'.repeat(64)})};
    const event={run_id:run.id,seq:++run.last_seq,type:'tool_result',payload};
    run.events.push(event);run.emit(event);
    host.api.delta(run,'The draft is ready.');host.api.finish(run);
    await page.locator('#st-stop').waitFor({state:'hidden'});
    await page.locator('#st-run .st-activity-toggle').click();
    await page.getByLabel('Prepared an adapter draft',{exact:true}).click();
    const before=host.api.calls.filter(c=>c.action?.startsWith('capability_')).length;
    const reviewButton=page.getByRole('button',{name:'Review draft in Infrastructure'});
    await reviewButton.waitFor();
    const reachable=await reviewButton.evaluate(button=>{
      const box=button.getBoundingClientRect(),dock=document.querySelector('.st-composer-dock').getBoundingClientRect();
      return box.bottom<=dock.top+1&&button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    });
    assert.equal(reachable,true,'Draft review must be visible above the composer without manual scrolling');
    await reviewButton.click();
    await dialog.getByText('Work draft',{exact:false}).first().waitFor();
    assert.equal(await dialog.getByLabel('Python module and function').inputValue(),'example_package:upper');
    assert.equal(await dialog.getByLabel('Example input').inputValue(),'draft sample');
    assert.equal(await dialog.getByLabel('Expected text').inputValue(),'DRAFT SAMPLE');
    assert.equal(host.api.calls.filter(c=>c.action?.startsWith('capability_')).length,before);
    await dialog.getByRole('button',{name:'Review adapter',exact:true}).click();
    await dialog.getByText('This plan differs',{exact:false}).waitFor();
    assert.equal(await stage.isEnabled(),false);
    assert.equal(host.api.calls.filter(c=>c.action==='capability_stage').length,1);
    await stage.scrollIntoViewIfNeeded();
    await check('handoff');
    await dialog.getByLabel('Example input').fill('edited');
    assert.equal(await stage.count(),0);
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'worker launch, limits and capability review passed');
  } catch(error) {
    console.error('Synthetic fixture failures',host.failures,errors,host.api.calls.slice(-3).map(c=>c.action),
      await page.locator('.st-packages').first().textContent({timeout:400}).catch(()=>''));
    await page.screenshot({path:path.join(out,width+'-failure.png')}).catch(()=>{});
    throw error;
  } finally {await context.close();await host.close();}
}
async function main(){
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert.ok(['chromium','webkit'].includes(engine));
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?{executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{for(const width of [320,390,1280])await review(browser,width);}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
