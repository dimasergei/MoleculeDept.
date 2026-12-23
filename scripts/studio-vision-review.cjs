'use strict';

// Signed Studio Work and local object storage with an entirely synthetic
// provider. Verify exactly when the provider is allowed to read the image.
const assert=require('node:assert/strict');
const path=require('node:path');
const {serve}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const {storage_origin}=require('../tests/helpers/studio-worker.cjs');
const venice=require('../tests/helpers/studio-venice-fixture.cjs');
async function vision(browser,width,engine,out){
  const host=await serve(),errors=[];
  const model={...host.api.models.find(m=>m.id==='test/paid'),provider:'Venice AI',
    architecture:{input_modalities:['text','image'],output_modalities:['text']}};
  host.api.models=[model];
  host.api.hostedQuote=true;
  const f=await workbench(host.api,{config:{worker:'local',profiles:[{id:'reader',task:'text-generation',
    engine:'ollama',location:'local',max_usd:0,version:'v1',seconds:40,
    metadata:{context_length:2048,max_output:128}}],bindings:{reader:{}}},
    options:{testHostedImage:true,engines:{ollama:{probe:async()=>true,run:assert.fail}}}});
  const bytes=await require('studio-sharp')({create:{width:64,height:64,channels:3,background:'blue'}}).png().toBuffer();
  const draft='What color is the attached swatch?';
  f.env.VENICE_API_KEY='local-synthetic-vision-fixture';
  let sent=false,posts=0,uploads=0,lookups=0;
  delete f.dependencies.provider;
  f.dependencies.fetchImpl=async(url,init)=>{
    const u=new URL(url);
    if(u.origin!=='https://api.venice.ai')return new Response('',{status:503});
    assert(!url.includes('swatch'));
    if(u.pathname.endsWith('/rate_limits'))return Response.json(venice.limits());
    if(u.pathname.endsWith('/models')){
      assert(!init.body);
      lookups++;
      return Response.json({data:[venice.model(model)]});
    }
    assert.equal(u.pathname,'/api/v1/chat/completions');
    assert(sent&&++posts===1);
    const payload=JSON.parse(init.body);
    assert.equal(payload.model,model.id);
    const parts=payload.messages.flatMap(row=>Array.isArray(row.content)?row.content:[]);
    const images=parts.filter(part=>part.type==='image_url');
    assert.equal(images.length,1);
    const response=await f.storage.request(images[0].image_url.url,{method:'GET',redirect:'error'});
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
    const stream=[{id:'synthetic',choices:[{delta:{content:'The synthetic image is blue.'},finish_reason:null}]},
      {choices:[{delta:{},finish_reason:'stop'}]},{choices:[],usage:{prompt_tokens:100,completion_tokens:10},cost:{usd:0.00012,diem:0}}];
    return new Response(stream.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')+'data: [DONE]\n\n',
      {headers:{'content-type':'text/event-stream'}});
  };
  for(const action of ['files','upload_init','upload_complete','hosted_quote'])f.routes.add(action);
  const fetchApi=host.api.fetch;
  host.api.fetch=async(input,opts)=>{
    const action=new URL(input,'https://studio.example').searchParams.get('studio');
    const response=await fetchApi(input,opts);
    if(action!=='upload_init'||!response.ok)return response;
    const row=await response.json();
    assert(f.storage.tickets.has(row.upload.url));
    row.upload.url=row.upload.url.replace(storage_origin,host.origin+'/test-storage');
    return Response.json(row);
  };
  host.api.testStorage=async(url,req,data)=>{
    const token=storage_origin+url.pathname.slice('/test-storage'.length);
    assert(f.storage.tickets.has(token));
    assert(!req.headers.authorization&&!req.headers.cookie&&!req.headers['x-pure-admin-csrf']);
    assert.equal(req.method,'PUT');assert(data.equals(bytes));uploads++;
    const response=await f.storage.request(token,{method:'PUT',redirect:'error',body:data});
    return {status:response.status,type:'application/json',body:Buffer.from('{}')};
  };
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
  const dialog=page.locator('#st-dialog'),button=name=>dialog.getByRole('button',{name,exact:true});
  const shot=async name=>{
    const sizes=await dialog.evaluate(el=>[document.documentElement,el,el.querySelector('#st-dialog-content')]
      .map(x=>[x.clientWidth,x.scrollWidth]));
    assert(sizes.every(([client,scroll])=>client>0&&scroll<=client+1),JSON.stringify(sizes));
    await page.screenshot({path:path.join(out,width+'-vision-'+name+'.png')});
  };
  try{
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-add-open').click();
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-attach-open').click()]);
    await picker.setFiles({name:'swatch.png',mimeType:'image/png',buffer:bytes});
    await page.locator('#st-attachments').getByText('Ready',{exact:false}).waitFor();
    assert.equal(uploads,1);
    await page.locator('#st-input').fill(draft);
    await page.locator('#st-header-settings').click();
    await button('Infrastructure').click();
    await dialog.locator('summary').filter({hasText:'Compare routes'}).click();
    await dialog.getByLabel('Where to run').selectOption('local');
    await button('Compare options').click();
    await dialog.getByText('No compatible route is ready',{exact:false}).waitFor();
    assert.equal(lookups,0);
    await dialog.getByLabel('Where to run').selectOption('connected');
    await dialog.getByLabel('Maximum per run (USD)').fill('0.25');
    await button('Compare options').click();
    await button('Review model').waitFor();
    assert(lookups>0);
    await shot('options');
    await button('Review model').click();
    await dialog.getByText('can read the attached image',{exact:false}).waitFor();
    await dialog.getByText('swatch.png',{exact:true}).waitFor();
    await shot('consent');
    await button('Use up to $0.25').click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(posts,0);
    assert.equal(host.api.calls.filter(c=>c.action==='run_start').length,0);
    assert.equal([...f.storage.tickets.values()].filter(g=>g.method==='GET').length,0);
    assert.equal(await page.locator('#st-input').inputValue(),draft);
    sent=true;
    await page.locator('#st-send').click();
    await page.getByText('The synthetic image is blue.',{exact:false}).last().waitFor({timeout:15000});
    const start=host.api.calls.find(c=>c.action==='run_start').body;
    assert.equal(start.routing.budget_usd,0.25);
    assert.match(start.routing.price_lock,/^[a-f0-9]{64}$/);
    const price=host.api.calls.filter(c=>c.action==='hosted_quote');
    assert.equal(price.length,1);
    assert.deepEqual(price[0].body.attachments,['image']);
    assert.ok(!JSON.stringify(price).includes('swatch'));
    assert.equal(start.routing.model_id,model.id);
    assert.equal(start.message.attachment_ids.length,1);
    assert.equal(posts,1);
    const {totals}=await f.store.resourceSettings();
    assert.equal(totals.provider_usd,0.00012);
    assert.equal(totals.reserved_usd,0);
    assert.equal((await f.store.computeOverview()).jobs.length,0);
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,width,'Vision route, consent, Send, private image and synthetic hosted reply passed');
  }catch(error){
    console.error('Browser failures',host.failures,errors,{posts,uploads,lookups},host.api.calls.slice(-8).map(c=>[c.action,c.error]));
    await page.screenshot({path:path.join(out,width+'-vision-failure.png')}).catch(()=>{});
    throw error;
  }finally{await context.close();await f.close();await host.close();}
}
module.exports={vision};
