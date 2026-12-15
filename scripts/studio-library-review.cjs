'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-library',engine);
async function review(browser,width,creative=false) {
  const prefix=(creative?'creative-':'')+width;
  const host=await serve(),errors=[];
  const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'studio-library-ui-'));
  const {policy,plans}=require('../tests/helpers/studio-models.cjs');
  const {defaults}=require('../lib/studio-compute/policy');
  const {hash}=require('../lib/studio-compute/protocol');
  const gguf={...policy(),tasks:['text-generation']};
  const {file,revision,repository}=creative?{file:'models/example.safetensors',repository:'Example/Creative',
    revision:'8'.repeat(40)}:plans(gguf).chat.files[0];
  const search=creative?'Creative':'Qwen';
  const lora='models/identity.safetensors',additional=Buffer.from('Synthetic LoRA accessory');
  const total=creative?2:1;
  const imageRule={file,repository,task:'text-to-image',recipe:'character-v1',license:'apache-2.0',
    settings:{width:256,height:160,steps:4}};
  const p=creative?{worker:'graphics',engine:'comfy',image:gguf.image,memory_mb:4096,max_bytes:1024**3,
    rules:[{...imageRule,dependencies:{lora}},{...imageRule,recipe:'sdxl-v1'}],seconds:300,slots:3}:gguf;
  const body=Buffer.from('Synthetic model'),sha256=hash(body),size=body.length;
  const question=creative?'Draw a green square character.':'What is six times seven?';
  let downloads=0,runs=0;
  const f=await workbench(host.api,{config:{worker:p.worker,profiles:[],model_directory:root,model_library:p},options:{
    libraryImageCheck:async image=>assert.equal(image,p.image),
    modelFetch:async url=>{
      const origin='https://huggingface.co/'+repository+'/resolve/'+revision+'/';
      const extra=creative&&String(url)===origin+lora;
      if(!extra)assert.equal(String(url),origin+file);
      downloads++;
      return new Response(extra?additional:body);
    },
    engines:{comfy:{probe:async()=>true,run:async({args,profile})=>{
      assert(creative);assert.equal(profile.workflow,'character-v1');assert.equal(args.text,question);runs++;
      const data=await require('studio-sharp')({create:{width:256,height:160,channels:3,background:'green'}}).png().toBuffer();
      return {state:'completed',artifact:{mime:'image/png',data}};
    }},compatible:{probe:async()=>true,run:async({args})=>{
      assert.equal(args.text,question);runs++;
      return {state:'completed',text:'The verified answer is 42.'};
    }}}
  }});
  for(const action of ['model_discovery','model_plan','model_stage','model_change','capability_inspect','capability_search'])f.routes.add(action);
  const item={private:false,gated:false,sha:revision,id:repository,tags:['license:apache-2.0'],
    siblings:[{rfilename:file,size,lfs:{size,sha256}},...(creative?[{rfilename:lora,size:additional.length,
      lfs:{size:additional.length,sha256:hash(additional)}},{rfilename:'unapproved.safetensors',
      size,lfs:{size,sha256}}]:[])]};
  f.dependencies.fetchImpl=async(url,init)=>{
    assert.equal(init.credentials,'omit');assert(!new Headers(init.headers).has('authorization'));
    const u=new URL(url);
    assert.equal(u.origin,'https://huggingface.co');
    if(u.pathname==='/api/models'&&u.searchParams.has('pipeline_tag')){
      const task=creative?'text-to-image':'text-generation';
      assert.equal(u.searchParams.get('pipeline_tag'),task);
      assert.equal(u.searchParams.has('search'),false);
      return Response.json([{...item,pipeline_tag:task}]);
    }
    if(u.pathname==='/api/models'&&u.searchParams.get('search')===search)return Response.json([item]);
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
    await page.screenshot({path:path.join(out,prefix+'-'+name+'.png')});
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
    await page.screenshot({path:path.join(out,prefix+'-approve-'+expected+'.png')});
    assert.equal(downloads,expected===1?0:total);assert.equal(runs,0);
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
    if(width===390){
      await summary('Search model registry').click();
      await summary('Check more sources').click();
      await dialog.getByLabel('Public task',{exact:true}).selectOption(creative?'text-to-image':'text-generation');
      await button('Check Hugging Face').click();
      await dialog.getByText(/1 public candidates?/).waitFor();
      await check('catalogue');
    }else{
      await button('Find a public model').click();
      assert.equal(await dialog.getByLabel('Where to search').inputValue(),'huggingface');
      await dialog.getByLabel('Public search term').fill(search);
      await button('Search catalogues').click();
    }
    await summary(repository).click();
    await button('Check compatibility').click();
    if(creative){
      assert.equal(await dialog.getByLabel('Model file').inputValue(),file);
      assert.equal(await dialog.getByLabel('Context tokens').isVisible(),false);
      assert.equal(await dialog.getByLabel('Output tokens').isVisible(),false);
    }
    await dialog.getByLabel('Runtime format').selectOption(creative?'sdxl-v1':'chatml');
    await button('Review model plan').click();
    const save=button('Save model plan');
    await save.waitFor();
    assert.equal(await save.isDisabled(),true);
    if(creative){
      await dialog.getByLabel('Runtime format').selectOption('character-v1');
      await dialog.getByText('This version also needs 1 file from the same revision.').waitFor();
      await dialog.getByText(lora,{exact:true}).last().waitFor();
    }
    else await dialog.getByLabel('Output tokens').fill('64');
    assert.equal(await save.count(),0);
    await button('Review model plan').click();
    await dialog.getByLabel('I reviewed the pinned model card').check();
    if(creative){
      await dialog.getByText('256 × 160 · 4 steps',{exact:false}).last().waitFor();
      await dialog.getByText(hash(additional),{exact:false}).last().waitFor();
    }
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
    assert.equal(downloads,total);assert.equal(runs,0);
    await page.getByText(creative?'Installed and verified 2 model files.':'Installed and verified 1 model file.',{exact:false}).last().waitFor();
    await page.locator('#st-run .st-activity-toggle').click();
    await page.locator('#st-run .st-step-heading').last().click();
    await page.getByRole('button',{name:'Open local model library'}).click();
    if(width===390){
      const task=dialog.getByLabel('Task',{exact:true});
      await summary('Compare routes').click();
      if(creative){
        await task.fill('A green square.');
        await button('Compare options').click();
        await dialog.getByText(/text generation.*No compatible route/).waitFor();
        assert.equal(await button('Review model version').count(),0);
        // A character LoRA is not a general-purpose image model.
        await task.fill('Draw a green square.');
        await button('Compare options').click();
        await dialog.getByText(/text to image.*No compatible route/).waitFor();
        assert.equal(await button('Review model version').count(),0);
      }
      await task.fill(question);
      await button('Compare options').click();
      await button('Review model version').click();
      assert.equal(await summary('Verified · staged').evaluate(el=>el.parentElement.open),true);
      assert.equal(downloads,total);
      assert.equal(runs,0);
      assert.equal((await f.store.computeOverview()).jobs.length,1);
    }else await summary('Verified · staged').click();
    assert.equal(await button('Select in Work').count(),0);
    await button('Enable model').click();
    await check('enable');
    await button('Confirm activation').click();
    if(width===390){
      const section=dialog.locator('.st-registry');
      await summary('Ready to use').waitFor();
      const models=summary('Models and workers');
      await models.evaluate(el=>el.scrollIntoView({block:'center'}));
      if(!await models.evaluate(el=>el.parentElement.open))await models.click();
      const heading=section.locator('summary').first();
      await heading.evaluate(el=>el.scrollIntoView({block:'center'}));
      await heading.click();
      await section.getByLabel('Model source').selectOption('library');
      await section.getByLabel('Show models').selectOption('installed');
      await section.locator('summary').filter({hasText:repository}).click();
      await check('version');
      await button('Review version').click();
      await button('Select in Work').waitFor();
      await button('Choose worker').click();
      assert.equal(await dialog.getByLabel('Task',{exact:true}).inputValue(),question);
    }else{
      await summary('Ready to use').click();
      await button('Select in Work').click();
    }
    await dialog.getByLabel('Task',{exact:true}).fill(question);
    await button('Review in Work').click();
    await approveJob(2);
    await page.getByText(creative?'The worker returned a verified file.':'The verified answer is 42.',{exact:false}).last().waitFor({timeout:15000});
    assert.equal(downloads,total);assert.equal(runs,1);
    await page.screenshot({path:path.join(out,prefix+'-completed.png')});
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,prefix,'Search, review, stage, sync, download, verify, enable and run passed');
  }catch(e){
    console.error('Synthetic failures',host.failures,errors,host.api.calls.slice(-10).map(c=>[c.action,c.error]));
    await page.screenshot({path:path.join(out,prefix+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{await context.close();await f.close();await host.close();await fs.rm(root,{recursive:true,force:true});}
}
async function main(){
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert.ok(['chromium','webkit'].includes(engine));
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?{executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{for(const creative of [false,true])for(const width of [320,390,1280])await review(browser,width,creative);}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
