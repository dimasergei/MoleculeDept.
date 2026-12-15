'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-batches',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const profile={engine:'comfy',location:'local',max_usd:0,version:'r1',license:'Fixture',seconds:180};
  const profiles=[{...profile,id:'diffusion',task:'text-to-image',model:'Fixture image'}];
  const size={width:128,height:96};
  const bindings={diffusion:{workflow:'sd-v1',...size}};
  if(process.env.STUDIO_MEDIA_IMAGE){
    profiles.push({...profile,id:'motion',task:'image-to-video',model:'Fixture pan'});
    bindings.motion={workflow:'pan-v1',media_image:process.env.STUDIO_MEDIA_IMAGE};
  }
  const seeds=[];
  const f=await workbench(host.api,{config:{worker:'local',profiles,bindings},options:{engines:{comfy:{
    probe:async()=>true,async run({args}){
      assert.equal(args.task,'text-to-image');
      seeds.push(args.seed);
      const data=await require('studio-sharp')({create:{...size,channels:3,
        background:args.seed===100?'blue':'green'}}).png().toBuffer();
      return {state:'completed',artifact:{mime:'image/png',data}};
    }
  }}}});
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
    const metrics=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content'),el.querySelector('.st-variations')]
      .filter(Boolean).map(x=>[x.clientWidth,x.scrollWidth]));
    for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflow '+JSON.stringify(metrics));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  try {
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-model-open').click();
    await page.locator('#st-model-picker-open').click();
    await button('Infrastructure').click();
    await dialog.getByLabel('Worker',{exact:true}).selectOption('profile/diffusion');
    await dialog.getByLabel('Task',{exact:true}).fill('A ceramic vase on a white background.');
    await dialog.getByText('Variations',{exact:true}).click();
    const count=dialog.getByLabel('Number of variations');
    await count.selectOption('2');
    const seed=dialog.getByLabel('First seed');
    await seed.fill('2147483647');
    await dialog.getByText('Choose a whole seed',{exact:false}).waitFor();
    assert.equal(await button('Review in Work').isDisabled(),true);
    await seed.fill('100');
    if(process.env.STUDIO_MEDIA_IMAGE){
      const motion=dialog.getByLabel('Follow-up videos');
      await motion.selectOption('motion');
      await count.selectOption('4');
      await dialog.getByText('Choose up to three images',{exact:false}).waitFor();
      assert.equal(await button('Review in Work').isDisabled(),true);
      await count.selectOption('2');
      await dialog.getByText('Variations · 4 tasks').waitFor();
      await check('follow-up');
      await motion.selectOption('');
    }
    await check('variations');
    await button('Review batch in Work').click();
    const approve=page.getByRole('button',{name:'Approve workflow',exact:true});
    await approve.waitFor();
    assert.equal(await page.locator('[data-mode="work"]').first().getAttribute('aria-pressed'),'true');
    await page.getByText('Specialist workflow · 2 tasks',{exact:true}).first().waitFor({state:'attached'});
    assert.equal((await f.store.computeOverview()).jobs.length,0);
    assert.equal(await f.worker.poll(),null);
    const start=host.api.calls.find(c=>c.action==='run_start');
    assert.equal(start.body.routing.model_id,'studio-compute/team');
    assert.equal(start.body.routing.budget_usd,0);
    assert.deepEqual(start.body.enabled_connection_ids,[]);
    const last=page.locator('.st-specialist-review').last();
    await last.locator('summary').click();
    await last.getByText('Seed 101',{exact:false}).waitFor();
    await last.scrollIntoViewIfNeeded();
    assert.equal(await last.locator('img').count(),0);
    const dims=await page.locator('.st-run-confirmation').evaluate(x=>[x.clientWidth,x.scrollWidth,document.documentElement.scrollWidth]);
    assert.ok(dims[0]>0&&dims[1]<=dims[0]+1&&dims[2]<=width+1,'Approval overflow '+dims);
    await page.screenshot({path:path.join(out,width+'-review.png')});
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
    const jobs=(await f.store.computeOverview()).jobs;
    assert.equal(jobs.length,2);
    for(const job of jobs)assert.deepEqual(job.route.image_size,size);
    for(let i=0;i<2;i++)assert.equal((await f.worker.poll()).state,'completed');
    assert.deepEqual(seeds.sort(),[100,101]);
    await page.getByText('Verified artifact',{exact:false}).last().waitFor({timeout:15000});
    const result=await f.store.computeOverview();
    assert.equal(result.jobs.filter(j=>j.state==='completed').length,2);
    assert.equal(new Set(result.jobs.flatMap(j=>j.artifact_ids)).size,2);
    const saved=await f.store.getRun({runId:jobs[0].run_id});
    await page.locator('.st-specialist-prompt').first().waitFor();
    assert.equal(saved.run.status,'completed');assert.equal(saved.run.model_calls,0);
    assert.equal(saved.run.spent_usd,0);
    await page.screenshot({path:path.join(out,width+'-results.png')});
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Creative variation limits, seed review and two verified Work files passed');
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
