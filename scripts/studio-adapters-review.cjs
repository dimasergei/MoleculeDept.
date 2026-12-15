'use strict';
// Explicit opt-in. Private SQL and HTTP fixtures with real public package
// metadata, OSV, a pinned wheel and disposable, credential-free containers.
// As in other Work functional tests the host feature check is simulated.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const {server}=require('../tests/helpers/studio-worker.cjs');
const {assemble}=require('./studio-worker/cpu.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-adapters',engine);
const draft='Convert to snake case: PrivateOrderID';
const pin='f38b2b640938a4f35ade69ac3d053042959b62a0f1076a5bbaa1b9526605a8a2';

async function review(browser,width) {
  const host=await serve(),errors=[],external=[];
  host.api.configured=false;host.api.models=[];
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-adapter-review-'));
  const config=assemble({worker:'local',server,model_directory:dir,packages:['pypi:inflection'],sandbox:['python']},[],true);
  const fetchImpl=async(url,init)=>{
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'error');
    assert.equal(new Headers(init.headers).has('authorization'),false);
    assert.doesNotMatch(JSON.stringify({url,init}),/PrivateOrder|studio_work|StudioWork|@/i);
    if(url==='https://api.osv.dev/v1/query')
      assert.deepEqual(JSON.parse(init.body),{package:{name:'inflection',ecosystem:'PyPI'},version:'0.5.1'});
    else assert.ok(url==='https://pypi.org/pypi/inflection/0.5.1/json'||
      /^https:\/\/files\.pythonhosted\.org\/packages\/[0-9a-f/]+\/inflection-0\.5\.1-py2\.py3-none-any\.whl$/.test(url));
    external.push(new URL(url).hostname);
    return fetch(url,init);
  };
  let f,context,page;
  try {
    f=await workbench(host.api,{config,options:{extensionFetch:fetchImpl}});
    await f.store.resourceSettings({version:0,limits:{...defaults,download_bytes:1048576,storage_bytes:2097152}});
    f.dependencies.fetchImpl=fetchImpl;
    for(const action of require('../lib/studio-capabilities/catalogue').actions)f.routes.add(action);
    const status=await f.request(undefined,'status','GET');
    assert.equal(status.code,200);
    assert.equal(status.data.connected,false);
    assert.equal(status.data.capabilities.workers.local_free,1);
    const api=host.api.fetch;
    host.api.fetch=async(input,opts)=>{
      if(new URL(input,server).searchParams.get('studio')==='status')return Response.json(status.data);
      return api(input,opts);
    };
    context=await browser.newContext({viewport:{width,height:width<600?700:900},isMobile:width<600,
      hasTouch:width<600,ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
    page=await context.newPage();
    page.setDefaultTimeout(14000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin!==host.origin){errors.push('unexpected external request');return route.abort();}
      return route.continue();
    });
    const dialog=page.locator('#st-dialog');
    const button=name=>dialog.getByRole('button',{name,exact:true});
    const shot=async name=>{
      const dims=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll(
        '#st-dialog[open],#st-dialog[open] #st-dialog-content,.st-run-confirmation,.st-package[open],.st-route-review[open]')]
        .filter(x=>x.clientWidth).map(x=>[x.clientWidth,x.scrollWidth]));
      for(const [a,b] of dims)assert.ok(b<=a+1,name+' overflow '+JSON.stringify(dims));
      await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
    };
    const accept=async(index,profile,result)=>{
      const approve=page.getByRole('button',{name:'Approve job',exact:true});
      await approve.waitFor();
      assert.equal(await f.worker.poll(),null);
      const card=page.locator('.st-run-confirmation');
      assert.doesNotMatch(await page.locator('#st-run').innerText(),/approval_required/);
      if(index===1){
        await card.getByText('Review offline adapter test',{exact:true}).waitFor();
        await card.getByText('StudioWork',{exact:true}).waitFor();
        await card.getByText('studio_work',{exact:true}).waitFor();
      }else{
        await card.getByText('Review offline text adapter',{exact:true}).waitFor();
        await card.getByText('PrivateOrderID',{exact:true}).waitFor();
        assert.ok(!(await card.innerText()).includes('Convert to snake case'));
      }
      const details=card.locator('summary').filter({hasText:'Technical details'});
      await details.click();
      assert.ok((await card.innerText()).includes(pin));
      await details.click();
      await shot('approve-'+profile);
      await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
      const jobs=(await f.store.computeOverview()).jobs;
      assert.equal(jobs.length,index);
      const job=jobs.find(j=>j.route.profile===profile);
      assert.equal(job.state,'queued');
      assert.equal(job.route.extension.plan.archive.checksum,pin);
      assert.equal(job.route.max_usd,0);
      const original=await f.store.getRun({runId:job.run_id});
      assert.equal(original.run.model_calls,0);
      assert.equal((await f.worker.poll()).state,'completed');
      await page.locator('#st-messages .is-assistant .st-message-content').filter({hasText:result}).last().waitFor({timeout:30000});
      await page.locator('#st-stop').waitFor({state:'hidden'});
      const saved=await f.store.getRun({runId:job.run_id});
      assert.equal(saved.run.status,'completed');
      assert.equal(saved.run.spent_usd,0);
      assert.equal(saved.run.tool_calls,1);
      assert.equal(saved.run.model_calls,0);
      return saved;
    };
    await page.goto(host.origin+'/admin-studio.html');
    const input=page.locator('#st-input'),send=page.locator('#st-send');
    await input.fill(draft);
    await page.getByRole('button',{name:'Choose workers',exact:true}).click();
    await button('Use local workers only').click();
    await dialog.waitFor({state:'hidden'});
    await send.click();
    await button('Review suggested adapter').click();
    const entry=dialog.getByLabel('Python module and function');
    assert.equal(await entry.inputValue(),'inflection:underscore');
    assert.equal(await entry.isEditable(),false);
    assert.equal(await dialog.getByLabel('Example input').inputValue(),'StudioWork');
    assert.equal(await dialog.getByLabel('Expected text').inputValue(),'studio_work');
    assert.deepEqual(external,[]);
    await shot('draft');
    await button('Review adapter').click();
    const save=button('Save for testing');
    await save.waitFor();
    assert.ok(await save.isDisabled());
    assert.equal((await f.store.capabilities()).versions.length,0);
    assert.ok(!external.includes('files.pythonhosted.org'));
    await dialog.getByLabel('I reviewed the license',{exact:false}).check();
    await save.click();
    await dialog.getByText('Saved for testing.',{exact:false}).waitFor();
    await button('Test in Work').waitFor();
    assert.equal(await dialog.locator('details.st-package[open]').filter({hasText:'inflection'}).count(),1);
    await button('Test in Work').click();
    assert.equal((await f.store.capabilities()).versions[0].state,'candidate');
    assert.ok(!external.includes('files.pythonhosted.org'));
    await accept(1,'adapter-check','Both offline tests passed.');
    const [v]=(await f.store.capabilities()).versions;
    assert.equal(v.state,'verified');
    assert.equal(v.test_evidence.tests_passed,2);
    assert.equal(external.filter(h=>h==='files.pythonhosted.org').length,1);
    const calls=external.length;
    await f.worker.poll({claim:false});
    assert.equal(await input.inputValue(),draft);
    await send.click();
    await button('Check adapter status').click();
    await button('Enable').click();
    assert.equal((await f.store.capabilities()).versions[0].state,'verified');
    await shot('activation');
    await button('Confirm activation').click();
    await dialog.getByText('Capability enabled.',{exact:false}).waitFor();
    assert.equal((await f.store.capabilities()).versions[0].state,'enabled');
    await page.locator('#st-dialog-close').click();
    assert.equal(await input.inputValue(),draft);
    await send.click();
    const saved=await accept(2,'adapter-run','private_order_id');
    assert.equal(saved.checkpoint.output_text,'private_order_id');
    assert.equal(external.length,calls);
    const requests=host.api.calls.filter(c=>c.action==='run_start').map(c=>c.body);
    assert.equal(requests.length,2);
    assert.equal(requests[1].message.text,draft);
    assert.equal(requests[1].routing.model_id,'studio-compute/local');
    assert.ok(requests.every(r=>!r.enabled_connection_ids.length&&!r.routing.allow_paid&&!r.routing.budget_usd));
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    await shot('completed');
    console.log(engine,width,'public review, pinned archive, offline tests, activation, automatic route, private result passed',v.test_evidence.inspected);
  }catch(e){
    console.error('Synthetic failures',host.failures,errors,host.api.calls.slice(-10).map(c=>[c.action,c.error]));
    await page?.screenshot({path:path.join(out,width+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{
    await context?.close();await f?.close();await host.close();
    await fs.rm(dir,{recursive:true,force:true});
  }
}
async function main(){
  assert.deepEqual(process.argv.slice(2),['--reviewed'],'Review inflection 0.5.1, public reads and the offline test environment first.');
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert.ok(['chromium','webkit'].includes(engine));
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?{executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{for(const width of [320,390,1280])await review(browser,width);}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
