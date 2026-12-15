'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-library',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'studio-library-ui-'));
  const {policy,plans}=require('../tests/helpers/studio-models.cjs');
  const {defaults}=require('../lib/studio-compute/policy');
  const {hash}=require('../lib/studio-compute/protocol');
  const p={...policy(),tasks:['text-generation']};
  const {file,revision,repository}=plans(p).chat.files[0];
  const body=Buffer.from('Synthetic model'),sha256=hash(body),size=body.length;
  const question='What is six times seven?';
  let downloads=0,runs=0;
  const f=await workbench(host.api,{config:{worker:p.worker,profiles:[],model_directory:root,model_library:p},options:{
    libraryImageCheck:async image=>assert.equal(image,p.image),
    modelFetch:async url=>{
      assert.equal(String(url),'https://huggingface.co/'+repository+'/resolve/'+revision+'/'+file);
      downloads++;
      return new Response(body);
    },
    engines:{compatible:{probe:async()=>true,run:async({args})=>{
      assert.equal(args.text,question);runs++;
      return {state:'completed',text:'The verified answer is 42.'};
    }}}
  }});
  for(const action of ['model_plan','model_stage','model_change','capability_inspect','capability_search'])f.routes.add(action);
  const item={private:false,gated:false,sha:revision,id:repository,tags:['license:apache-2.0'],
    siblings:[{rfilename:file,size,lfs:{size,sha256}}]};
  f.dependencies.fetchImpl=async(url,init)=>{
    assert.equal(init.credentials,'omit');assert(!new Headers(init.headers).has('authorization'));
    const u=new URL(url);
    assert.equal(u.origin,'https://huggingface.co');
    if(u.pathname==='/api/models'&&u.searchParams.get('search')==='Qwen')return Response.json([item]);
    if(u.pathname==='/api/models/'+repository+'/revision/'+revision)return Response.json(item);
    assert.equal(u.pathname,'/'+repository+'/raw/'+revision+'/README.md');
    return new Response('Synthetic model card. Test only.');
  };
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:1024**3,download_bytes:1000}});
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
    const metrics=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content'),el.querySelector('.st-compute-sections')]
      .filter(Boolean).map(x=>[x.clientWidth,x.scrollWidth]));
    for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflow '+JSON.stringify(metrics));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  const summary=name=>dialog.locator('summary').filter({hasText:name});
  async function openLibrary(){
    await page.locator('#st-model-open').click();
    await page.locator('#st-model-picker-open').click();
    await button('Infrastructure').click();
    await summary('Local model library').click();
  }
  async function approveJob(expected){
    const approve=page.getByRole('button',{name:'Approve job',exact:true});
    await approve.waitFor();
    assert.equal(await f.worker.poll(),null);
    const start=host.api.calls.filter(c=>c.action==='run_start').at(-1);
    assert.equal(start.body.routing.budget_usd,0);
    assert.deepEqual(start.body.enabled_connection_ids,[]);
    const dims=await page.locator('.st-run-confirmation').evaluate(x=>[x.clientWidth,x.scrollWidth,document.documentElement.scrollWidth]);
    assert.ok(dims[0]>0&&dims[1]<=dims[0]+1&&dims[2]<=width+1,'Approval overflow '+dims);
    await page.screenshot({path:path.join(out,width+'-approve-'+expected+'.png')});
    assert.equal(downloads,expected===1?0:1);assert.equal(runs,0);
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
    const jobs=(await f.store.computeOverview()).jobs;
    assert.equal(jobs.length,expected);
    const current=jobs.find(j=>j.state==='queued');
    const job=await f.worker.poll();
    assert.equal(job.state,'completed');
    await page.locator('#st-stop').waitFor({state:'hidden',timeout:16000});
    const saved=await f.store.getRun({runId:current.run_id});
    assert.equal(saved.run.status,'completed');assert.equal(saved.run.model_calls,0);
    assert.equal(saved.run.spent_usd,0);
    await f.worker.poll({claim:false});
  }
  try {
    await page.goto(host.origin+'/admin-studio.html');
    await openLibrary();
    await button('Find a public model').click();
    assert.equal(await dialog.getByLabel('Where to search').inputValue(),'huggingface');
    await dialog.getByLabel('Public search term').fill('Qwen');
    await button('Search catalogues').click();
    await summary(repository).click();
    await button('Check compatibility').click();
    await dialog.getByLabel('Runtime format').selectOption('chatml');
    await button('Review model plan').click();
    const save=button('Save model plan');
    await save.waitFor();
    assert.equal(await save.isDisabled(),true);
    await dialog.getByLabel('Output tokens').fill('64');
    assert.equal(await save.count(),0);
    await button('Review model plan').click();
    await dialog.getByLabel('I reviewed the pinned model card').check();
    await check('plan');
    await save.click();
    await summary('Waiting for the worker').waitFor();
    assert.equal(downloads,0);assert.equal((await f.store.computeOverview()).jobs.length,0);
    await f.worker.poll({claim:false});
    await button('Refresh').click();
    await summary('Ready to install').click();
    await check('review');
    await button('Review download in Work').click();
    await approveJob(1);
    assert.equal(downloads,1);assert.equal(runs,0);
    await page.getByText('Installed and verified 1 model file.',{exact:false}).last().waitFor();
    await page.locator('#st-run .st-activity-toggle').click();
    await page.locator('#st-run .st-step-heading').last().click();
    await page.getByRole('button',{name:'Open local model library'}).click();
    await summary('Verified · staged').click();
    assert.equal(await button('Select in Work').count(),0);
    await button('Enable model').click();
    await check('enable');
    await button('Confirm activation').click();
    await summary('Ready to use').click();
    await button('Select in Work').click();
    await dialog.getByLabel('Task',{exact:true}).fill(question);
    await button('Review in Work').click();
    await approveJob(2);
    await page.getByText('The verified answer is 42.',{exact:false}).last().waitFor({timeout:15000});
    assert.equal(downloads,1);assert.equal(runs,1);
    await page.screenshot({path:path.join(out,width+'-completed.png')});
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Search, review, stage, sync, download, verify, enable and run passed');
  }catch(e){
    console.error('Synthetic failures',host.failures,errors,host.api.calls.slice(-10).map(c=>[c.action,c.error]));
    await page.screenshot({path:path.join(out,width+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{await context.close();await f.close();await host.close();await fs.rm(root,{recursive:true,force:true});}
}
async function main(){
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert.ok(['chromium','webkit'].includes(engine));
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?{executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{for(const width of [320,390,1280])await review(browser,width);}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
