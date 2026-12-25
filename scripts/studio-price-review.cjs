'use strict';

// Local Studio owner session, actual private schema and browser asset bundle.
// Both the connected list and provider completion are synthetic. No API key
// or inference request is sent to any external service.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const path=require('node:path');
const {serve}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const {normalizeModel}=require('../lib/studio-provider');
async function price(browser,width,engine,out){
  const host=await serve(),errors=[];
  host.api.hostedQuote=true;
  host.api.providers=[{id:'venice',connected:true,configured:true}];
  const f=await workbench(host.api);
  for(const key of ['hosted_quote','threads','thread','thread_save',...require('../lib/studio-agent').ACTIONS,...require('../lib/studio-scheduler').ACTIONS])f.routes.add(key);
  f.env.VENICE_API_KEY=randomBytes(32).toString('hex');
  const model=normalizeModel({id:'sample-model',type:'text',model_spec:{name:'Sample model',availableContextTokens:131072,maxCompletionTokens:8192,
    capabilities:{supportsFunctionCalling:true},pricing:{input:{usd:1,diem:1},output:{usd:4,diem:4}}}});
  const message='Sample cost check for a private chat.';
  let sent=false,posts=0;
  f.dependencies.fetchImpl=()=>assert.fail('Unexpected external request');
  f.dependencies.provider={...require('../lib/studio-provider'),catalog:async options=>{
    assert.equal(options.catalogProvider,'venice');
    return [model];
  },streamTurn:async({route,messages})=>{
    assert.ok(sent);
    posts++;
    assert.equal(route.model_id,model.id);
    assert.ok(JSON.stringify(messages).includes(message));
    assert.ok(!JSON.stringify(messages).includes(route.policy.price_lock));
    return {assistant:{role:'assistant',content:'Approved synthetic answer.'},usage:{cost:0.00012}};
  }};
  const context=await browser.newContext({viewport:{width,height:width<600?700:900},isMobile:width<600,hasTouch:width<600,
    ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
  await context.addInitScript(()=>localStorage.setItem('pure-studio-price-review-v1','on'));
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin!==host.origin){errors.push('unexpected external request');return route.abort();}
    return route.continue();
  });
  const dialog=page.locator('#st-dialog'),input=page.locator('#st-input');
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const review=async()=>{
    await page.locator('#st-send').click();
    await dialog.getByText('Review Venice credits',{exact:true}).waitFor();
    await dialog.getByText('Estimated model call',{exact:false}).waitFor();
  };
  const calls=action=>host.api.calls.filter(c=>c.action===action);
  try{
    await page.goto(host.origin+'/admin-studio.html');
    await input.fill(message);
    await review();
    const sizes=await dialog.evaluate(el=>[document.documentElement,el,el.querySelector('#st-dialog-content')]
      .map(x=>[x.clientWidth,x.scrollWidth]));
    assert.ok(sizes.every(([client,scroll])=>client>0&&scroll<=client+1),JSON.stringify(sizes));
    const price=calls('hosted_quote')[0].body;
    assert.deepEqual(price,{mode:'chat',model_id:model.id,attachments:[],draft_bytes:Buffer.byteLength(JSON.stringify(message))});
    await page.evaluate(()=>Promise.allSettled(document.getAnimations()
      .filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)));
    await page.screenshot({path:path.join(out,width+'-chat-price.png')});
    await button('Cancel').click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),message);
    assert.equal(calls('thread_save').length,0);
    assert.equal(calls('run_start').length,0);
    assert.equal(posts,0);
    await review();
    const cap=dialog.getByLabel('Run limit (USD)');
    const suggested=await cap.inputValue();
    assert.ok(Number(suggested)>0);
    await cap.fill('0.00001');
    assert.ok(await button('Send').isDisabled());
    await cap.fill(suggested);
    sent=true;
    await button('Send up to $'+Number(suggested).toFixed(2)).click();
    await page.getByText('Approved synthetic answer.',{exact:false}).last().waitFor({timeout:15000});
    assert.equal(posts,1);
    assert.equal(calls('run_start').length,1);
    const start=calls('run_start')[0].body;
    assert.equal(start.routing.budget_usd,Number(suggested));
    assert.match(start.routing.price_lock,/^[a-f0-9]{64}$/);
    const {totals}=await f.store.resourceSettings();
    assert.equal(totals.provider_usd,0);
    assert.equal(totals.estimated_usd,0.00012);
    const billed=await f.pg.query("select reserved_usd from pure_admin.studio_usage where basis='estimate'");
    assert.equal(billed.rows.length,1);
    assert.ok(Number(billed.rows[0].reserved_usd)<=Number(suggested));
    console.log('Synthetic Chat reservation and limit in USD',billed.rows[0].reserved_usd,suggested);
    assert.equal(totals.reserved_usd,0);
    assert.equal((await f.store.computeOverview()).jobs.length,0);
    const tasks=page.locator('[data-st-workspace="tasks"]:visible,#st-rail-tasks:visible').first();
    if(!await tasks.isVisible())await page.locator('#st-history-open').click();
    await tasks.click();
    await button('New task').click();
    await dialog.getByLabel('Task name').fill('Private scheduled sample');
    await dialog.getByLabel('Task instructions').fill('Only calculate a column total.');
    await dialog.getByLabel('Model routing').selectOption('auto_paid:venice');
    await button('Check per-run price').click();
    const schedule=dialog.locator('.st-schedule-review');
    await schedule.getByText('Venice · 1 model',{exact:false}).waitFor();
    const check=schedule.getByRole('checkbox');
    await check.check();
    await schedule.getByLabel('Limit per run (USD)').fill('3.25');
    assert.equal(await check.isChecked(),false);
    await schedule.getByText('This is below the context estimate.',{exact:false}).waitFor();
    await check.check();
    const layout=await schedule.evaluate(el=>[el,el.closest('form'),el.closest('#st-dialog-content')]
      .map(x=>[x.clientWidth,x.scrollWidth]));
    assert.ok(layout.every(([client,scroll])=>client>0&&scroll<=client+1),JSON.stringify(layout));
    await page.screenshot({path:path.join(out,width+'-task-price.png')});
    await button('Save task').click();
    await dialog.getByText('Private scheduled sample',{exact:true}).waitFor();
    const saved=calls('schedule_save')[0].body;
    assert.equal(saved.routing.budget_usd,3.25);
    assert.equal(saved.routing.provider_scope,'venice');
    assert.match(saved.routing.scope_lock,/^[a-f0-9]{64}$/);
    const {value}=await f.store.recordGet({namespace:'schedule',key:saved.request_id});
    assert.deepEqual(value.routing,saved.routing);
    assert.equal(posts,1);
    assert.equal(calls('run_start').length,1);
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Price review, cancellation, bounded Chat, receipt and private scheduled terms passed');
  }catch(error){
    console.error('Synthetic failures',host.failures,errors,host.api.calls.slice(-8).map(c=>[c.action,c.error]));
    await page.screenshot({path:path.join(out,width+'-price-failure.png')}).catch(()=>{});
    throw error;
  }finally{await context.close();await f.close();await host.close();}
}
module.exports={price};
