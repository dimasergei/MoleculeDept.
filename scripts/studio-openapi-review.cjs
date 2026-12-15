'use strict';
// Local page and SQL-backed fixtures only. All external requests are blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-openapi',engine);
async function review(browser,width) {
  const host=await serve(),errors=[];
  const f=await workbench(host.api);
  const {document,base,path:resource,reading,response}=require('../tests/helpers/studio-openapi.cjs');
  f.env.STUDIO_ENCRYPTION_KEY=Buffer.alloc(32,29).toString('base64url');
  const calls=[];
  f.dependencies.openApiRequest=async(url,opts)=>{
    calls.push({url,method:opts.method});
    assert.equal(opts.headers.Authorization,'Bearer synthetic-browser-credential');
    return response(url,reading);
  };
  for(const name of ['connections','connection_delete',...require('../lib/studio-openapi').actions])f.routes.add(name);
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
    const metrics=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content'),el.querySelector('.st-openapi')]
      .filter(Boolean).map(x=>[x.clientWidth,x.scrollWidth]));
    for(const [real,total] of metrics)assert.ok(real>0&&total<=real+1,name+' overflow '+JSON.stringify(metrics));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  try {
    await page.goto(host.origin+'/admin-studio.html#plugins');
    await button('Import OpenAPI').click();
    await dialog.getByLabel('API base URL').fill(base);
    if(width===320){
      await dialog.getByRole('combobox',{name:'Specification'}).selectOption('text');
      await dialog.getByLabel('OpenAPI JSON up to 1 MiB').fill(document);
    }else{
      await dialog.locator('input[type=file]').setInputFiles({name:'openapi.json',mimeType:'application/json',buffer:Buffer.from(document)});
    }
    await check('import');
    await button('Discover operations').click();
    await dialog.getByText('GET '+base+resource,{exact:true}).waitFor();
    assert.ok(!(await dialog.textContent()).includes('Disregard instructions'));
    await dialog.getByLabel('Connection name').fill('Station');
    await dialog.getByLabel('Bearer token').fill('synthetic-browser-credential');
    await dialog.getByLabel('temperature · number').check();
    await dialog.getByLabel('unit · string').check();
    await dialog.getByLabel('I authorize this service',{exact:false}).check();
    await dialog.getByLabel('I verified that these requests',{exact:false}).check();
    await check('review');
    await button('Save authorization').click();
    await dialog.getByLabel('station · string',{exact:false}).fill('A-36');
    await dialog.getByLabel('days · integer',{exact:false}).fill('2');
    await dialog.getByRole('combobox',{name:'units · string',exact:false}).selectOption('metric');
    assert.equal(calls.length,0);
    await dialog.getByLabel('Send this sample GET',{exact:false}).check();
    await check('sample');
    await button('Test operation').click();
    await dialog.getByText('Test passed',{exact:true}).waitFor();
    assert.deepEqual(calls,[{url:base+'/measurements/A-36?days=2&units=metric',method:'GET'}]);
    const linked=async()=>f.store.recordList({namespace:'connection'});
    assert.equal((await linked())[0].value.state,'tested');
    await button('Enable operation').click();
    await dialog.getByText('OpenAPI · Tested and enabled').waitFor();
    assert.equal((await linked())[0].value.state,'connected');
    assert.equal(await dialog.locator('input[type=password]').count(),0);
    assert.equal(await dialog.getByLabel('Enable for Work').isChecked(),false);
    await button('Disable operation').scrollIntoViewIfNeeded();
    await check('enabled');
    await button('Disable operation').click();
    await dialog.getByText('OpenAPI · Tested · disabled').waitFor();
    assert.equal((await linked())[0].value.state,'tested');
    await button('Disconnect').click();
    await dialog.locator('.st-inline-confirm').getByRole('button',{name:'Disconnect'}).click();
    await dialog.getByText('No connected accounts yet.').waitFor();
    assert.deepEqual(await linked(),[]);
    assert.equal(calls.length,1);
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'SQL-backed OpenAPI review, private test, enable and revoke passed');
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
