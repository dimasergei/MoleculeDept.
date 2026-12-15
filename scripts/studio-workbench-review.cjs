'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-workbench',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const f=await workbench(host.api);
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
    const metrics=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content'),el.querySelector('.st-knowledge,.st-research')]
      .filter(Boolean).map(x=>[x.clientWidth,x.scrollWidth]));
    for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflow '+JSON.stringify(metrics));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  try {
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-model-open').waitFor();
    await page.locator('#st-model-open').click();
    assert.equal(await button('Infrastructure').count(),0);
    await page.locator('#st-dialog-close').click();
    if(!await page.locator('#st-workspace-open').isVisible()&&!await page.locator('#st-rail-settings').isVisible())
      await page.locator('#st-history-open').click();
    await page.locator('#st-workspace-open:visible,#st-rail-settings:visible').first().click();
    await button('Memory and context').click();
    await button('Manage saved memory').click();
    await button('Knowledge library').click();
    await button('New indexed note').click();
    await dialog.getByLabel('Library title').fill('Field notes');
    await dialog.getByLabel('Note text').fill('Ember Labs is based in Toronto. The courier delivers on Tuesday. <img onerror=alert(1)>');
    await button('Preview note').click();
    await button('Confirm and index').scrollIntoViewIfNeeded();
    assert.equal((await f.store.knowledgeLibrary()).entries.length,0);
    await check('preview');
    await button('Confirm and index').click();
    await dialog.getByText('Indexed version 1.').waitFor();
    const entries=(await f.store.knowledgeLibrary()).entries;
    assert.equal(entries.length,1);
    await dialog.getByLabel('Search knowledge').fill('Toronto');
    await button('Search index').click();
    await dialog.getByText('Suggested relationships').click();
    await dialog.getByText('Ember Labs · based in · Toronto').scrollIntoViewIfNeeded();
    assert.equal(await dialog.locator('.st-knowledge img').count(),0);
    await check('graph');
    await dialog.locator('summary').filter({hasText:'Field notes · v1'}).click();
    await button('Edit').click();
    await dialog.getByLabel('Note text').fill('Ember Labs uses PostgreSQL.');
    await button('Preview note').click();
    await button('Confirm and index').click();
    await dialog.getByText('Indexed version 2.').waitFor();
    await dialog.locator('summary').filter({hasText:'Field notes · v2'}).click();
    await button('Version history').click();
    await dialog.getByText('Version 1 · Field notes').waitFor();
    await button('Back to library').click();
    await dialog.locator('summary').filter({hasText:'Field notes · v2'}).click();
    await button('Delete index').click();
    await button('Keep').waitFor();
    assert.equal((await f.store.knowledgeLibrary()).entries.length,1);
    await button('Delete').click();
    await button('Knowledge library').waitFor();
    assert.equal((await f.store.knowledgeLibrary()).entries.length,0);
    assert.deepEqual(await f.store.knowledgeHistory(entries[0].id),[]);
    const reads=[];
    f.dependencies.researchRequest=async url=>{
      const root='https://observations.example.org';
      reads.push(url);
      assert.ok([root+'/robots.txt',root+'/catalog/'].includes(url));
      const robots=url.endsWith('robots.txt');
      return {text:robots?'User-agent: *\nDisallow: /hidden/':'<title>Weather observations</title><article>Rainfall in Seattle</article>',
        status:200,headers:{'content-type':robots?'text/plain':'text/html'}};
    };
    f.dependencies.researchWait=async()=>f.pg.query("update pure_admin.studio_research_hosts set available_at=now()");
    await page.locator('#st-dialog-close').click();
    await page.locator('#st-header-settings').click();
    await button('Infrastructure').click();
    await dialog.locator('summary').filter({hasText:'Research sources'}).click();
    await button('Open research').click();
    await button('Add source').click();
    await dialog.getByLabel('Source name').fill('Weather readings');
    await dialog.getByLabel('Public HTTPS address').fill('https://observations.example.org/catalog/');
    await dialog.getByText('I have reviewed the source terms',{exact:false}).click();
    await button('Save source').click();
    await button('Review collection').click();
    assert.equal(reads.length,0);
    await button('Collect now').click();
    await button('View evidence').click();
    await dialog.locator('summary').filter({hasText:'Weather observations'}).click();
    await dialog.getByText('Rainfall in Seattle',{exact:false}).scrollIntoViewIfNeeded();
    assert.equal(reads.length,2);
    const pipeline=(await f.store.researchList())[0];
    assert.equal(pipeline.checks[0].state,'changed');
    await check('evidence');
    await button('Delete source').click();
    assert.equal((await f.store.researchList()).length,1);
    await button('Confirm removal').click();
    await dialog.getByText('No sources saved.').waitFor();
    assert.equal((await f.store.researchList()).length,0);
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'SQL-backed knowledge, research review and erasure passed');
  }catch(e){
    console.error('Synthetic failures',host.failures,errors);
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
