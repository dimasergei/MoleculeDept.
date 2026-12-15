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
    await dialog.getByRole('combobox').selectOption('profile/python');
    await dialog.locator('textarea').fill('print(6 * 7)');
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_start')),
      dialog.getByRole('button',{name:'Review in Work'}).click()]);
    const call=host.api.calls.find(c=>c.action==='run_start');
    assert.equal(call?.body?.routing.model_id,'studio-compute/profile/python');
    assert.equal(call.body.routing.budget_usd,0);
    assert.deepEqual(call.body.enabled_connection_ids,[]);
    assert.equal(host.api.runs.length,1);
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
