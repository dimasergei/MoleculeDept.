'use strict';

// Browser, Studio API, SQL and worker exercise with private in-memory storage.
// Every URL must resolve inside the fixture. No production account or bucket.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {workbench}=require('../tests/helpers/studio-workbench.cjs');
const {storage_origin}=require('../tests/helpers/studio-worker.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-media',engine);
const image=process.env.STUDIO_MEDIA_IMAGE,creative=process.env.STUDIO_CREATIVE_IMAGE;

const train=process.env.PURE_UI_TRAIN==='1';
const sequence=process.env.PURE_UI_SEQUENCE==='1';
const mesh=process.env.PURE_UI_MESH==='1',tables=process.env.PURE_UI_ROWS==='1';
function tone(hz){
  const data=Buffer.alloc(32044);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32);
  data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40);
  for(let i=0;i<16000;i++)data.writeInt16LE(Math.round(Math.sin(i*hz*Math.PI/8000)*5000),44+i*2);
  return data;
}
function settings(video){
  if(video){
    assert(image&&creative);
    const spec={mode:'offline',stack:'cpu',license_reviewed:true,workflow:'reframe-v1',
      profile:{engine:'comfy',model:'reframe',task:'video-to-video',seconds:300,version:'v1',license:'GPL-3.0'},
      recipe:{storage:'image',assets:{},width:192,height:128}};
    const setup=require('./studio-worker/local-comfy.cjs').configs(spec,undefined,creative,image,4096,'video');
    return {config:{worker:'graphics',...setup}};
  }
  const config={worker:'media',profiles:[{id:'level',engine:'audio',location:'local',task:'audio-enhancement',
    model:'speech-level',version:'dsp-v1',max_usd:0,seconds:90,license:'Reviewed CPU image'}],
    bindings:{level:{image:image||'sha256:'+'1'.repeat(64),workflow:'audio-enhancement',license_reviewed:true,memory_mb:1280,cpus:2}}};
  if(sequence){
    config.profiles.push({...config.profiles[0],id:'describe',task:'audio-classification',model:'signal-analysis'});
    config.bindings.describe={...config.bindings.level,workflow:'audio-classification'};
  }
  const audio={probe:async()=>true,run:async({input,args})=>{
    if(args.task==='audio-classification'){
      assert(input.equals(tone(330)));
      return {state:'completed',text:JSON.stringify({signal:'audible',seconds:1,rms:0.1,clipping_fraction:0})};
    }
    assert(input.equals(tone(440)));
    return {state:'completed',artifact:{data:tone(330),mime:'audio/wav'}};
  }};
  return {config,options:image?{}:{engines:{audio}}};
}
async function review(browser,width,video=false,painting=null){
  const host=await serve(),errors=[];
  host.api.configured=false;host.api.models=[];
  const custom=train?require('./studio-training-review.cjs'):tables?require('./studio-rows-review.cjs'):mesh?require('./studio-mesh-review.cjs'):null;
  const sample=custom?.setup(width);
  const f=await workbench(host.api,sample||painting||settings(video));
  await painting?.prepare?.(f);
  const mime=train||tables?sample.mime:mesh?'model/gltf-binary':painting?'image/png':video?'video/mp4':'audio/wav',kind=painting?'image':video?'video':'audio',prefix=(train?'training':tables?'rows':mesh?'mesh':sequence?'sequence':kind)+'-'+width;
  const source=train||tables?sample.source:video?await fs.readFile(path.join(__dirname,'studio-worker','fixtures','creative-sample.mp4')):tone(440);
  const name=video?'square.mp4':'note.wav';
  const status=await f.request(undefined,'status','GET');
  assert.equal(status.code,200);
  assert.equal(status.data.capabilities.workers.local_free,train?sample.config.profiles.length:mesh||painting||sequence?2:1);
  for(const action of ['files','upload_init','upload_complete','file_download'])f.routes.add(action);
  const api=host.api.fetch;
  let corrupt=false,checksum,uploaded=0,fetched=0;
  host.api.fetch=async(input,opts)=>{
    const action=new URL(input,'https://studio.example').searchParams.get('studio');
    if(action==='status')return Response.json(status.data);
    const result=await api(input,opts);
    if(!result.ok||!['upload_init','file_download'].includes(action))return result;
    const row=await result.json(),target=action==='upload_init'?row.upload:row;
    assert(f.storage.tickets.has(target.url));
    target.url=target.url.replace(storage_origin,host.origin+'/test-storage');
    if(action==='file_download')checksum=row.sha256;
    return Response.json(row);
  };
  const context=await browser.newContext({viewport:{width,height:width<600?700:900},isMobile:width<600,hasTouch:width<600,
    ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==host.origin){errors.push('unexpected external request');return route.abort();}
    return route.continue();
  });
  host.api.testStorage=async(url,req,data)=>{
    const token=storage_origin+url.pathname.slice('/test-storage'.length);
    assert(f.storage.tickets.has(token));
    const {headers}=req;
    assert.ok(!headers.authorization&&!headers.cookie&&!headers['x-pure-admin-csrf']);
    if(req.method==='PUT'){
      assert(data.equals(source));
      uploaded++;
      const response=await f.storage.request(token,{method:'PUT',redirect:'error',body:data});
      return {status:response.status,type:'application/json',body:Buffer.from('{}')};
    }
    assert.equal(req.method,'GET');
    assert(!headers.referer);
    fetched++;
    const result=await f.storage.request(token,{redirect:'error'});
    const body=Buffer.from(await result.arrayBuffer());
    if(corrupt)body[body.length-1]^=1;
    return {status:result.status,type:mime,body};
  };
  const dialog=page.locator('#st-dialog'),close=()=>page.locator('#st-dialog-close').click();
  const shot=async step=>{
    const dimensions=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll(
      '#st-dialog[open],#st-artifacts:not([hidden]),.st-run-confirmation,.st-media-preview,.st-mesh-preview,.st-mesh-tools,.st-table-preview,.st-table-pager')].map(n=>[n.clientWidth,n.scrollWidth]));
    assert(dimensions.every(([width,total])=>total<=width+1),step+' overflow '+JSON.stringify(dimensions));
    await page.screenshot({path:path.join(out,prefix+'-'+step+'.png'),animations:'disabled'});
  };
  try{
    await page.goto(host.origin+'/admin-studio.html');
    if(!tables||process.env.PURE_UI_RESEARCH!=='1'){
      await page.getByRole('button',{name:'Choose workers',exact:true}).click();
      await dialog.getByRole('button',{name:'Use local workers only'}).click();
      await dialog.waitFor({state:'hidden'});
    }
    if(custom){
      await custom.review({width,page,host,f,dialog,shot,close,engine,source,mime,
        corrupt:()=>{corrupt=true;},stats:()=>({uploaded,fetched,checksum})});
      assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
      return;
    }
    if(painting){
      await require('./studio-image-review.cjs').paint({page,host,f,dialog,shot,close,engine,prefix,
        stats:()=>({uploaded,fetched,checksum}),real:!!painting.prepare});
      assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
      return;
    }
    await page.locator('#st-add-open').click();
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-attach-open').click()]);
    await picker.setFiles({name,mimeType:mime,buffer:source});
    await page.locator('#st-attachments').getByText('Ready for workers',{exact:false}).waitFor();
    assert.equal(uploaded,1);
    const draft=video?'Resize this video.':sequence?'Enhance this audio, then classify the audio signal.':'Enhance this audio.';
    await page.locator('#st-input').fill(draft);
    await page.locator('#st-send').click();
    const approve=page.getByRole('button',{name:sequence?'Approve workflow':'Approve job',exact:true});
    await approve.waitFor();
    if(sequence){
      const cards=page.locator('.st-specialist-review');
      assert.equal(await cards.count(),2);
      await cards.last().locator('summary').click();
      assert.equal(await cards.last().locator('summary').textContent(),'Step 2 · Signal analysis');
      await cards.last().getByText('Read the verified audio file from step 1.',{exact:true}).waitFor();
      await cards.last().getByText('classify the audio signal.',{exact:true}).waitFor();
      await cards.last().scrollIntoViewIfNeeded();
    }
    const start=host.api.calls.find(c=>c.action==='run_start').body;
    assert.equal(start.message.text,draft);
    assert.equal(start.message.attachment_ids.length,1);
    assert.equal(start.routing.model_id,'studio-compute/local');
    assert.equal(start.routing.allow_paid,false);
    assert.deepEqual(start.enabled_connection_ids,[]);
    assert.equal(await f.worker.poll(),null);
    await shot('approval');
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
    if(sequence)await page.locator('.st-activity-label').filter({hasText:'0 of 2 done · Queued'}).waitFor({timeout:18000});
    assert.equal((await f.worker.poll()).state,'completed');
    const [receipt]=(await f.store.computeOverview()).jobs;
    if(sequence){
      assert.equal(receipt.route.profile,'level');
      const deadline=Date.now()+25000;
      let second;
      while(Date.now()<deadline){
        const {jobs}=await f.store.computeOverview();
        if((second=jobs.find(j=>j.route.profile==='describe')))break;
        await page.waitForTimeout(120);
      }
      assert.equal(second?.state,'queued');
      assert.equal(second.route.input.id,receipt.artifact_ids[0]);
      await page.locator('.st-activity-label').filter({hasText:'1 of 2 done · Queued'}).waitFor({timeout:18000});
      assert.equal((await f.worker.poll()).state,'completed');
      await page.getByText('audible',{exact:false}).last().waitFor({timeout:25000});
      await page.locator('.st-activity-count').filter({hasText:'2 tasks'}).waitFor();
      const {run,checkpoint}=await f.store.getRun({runId:receipt.run_id});
      assert.equal(run.status,'completed');
      assert.equal(run.tool_calls,1);
      assert.match(checkpoint.output_text,/1\. Audio enhancement · Verified audio file/);
      assert.match(checkpoint.output_text,/2\. Sound analysis · Signal is audible/);
      const {jobs}=await f.store.computeOverview();
      assert.equal(jobs.length,2);
      assert.ok(jobs.every(j=>j.state==='completed'&&j.run_id===receipt.run_id));
      console.log(engine,prefix,'one approval, two verified local audio steps',jobs.map(j=>[j.route.profile,j.metrics.runtime_ms]));
    }
    assert.equal(receipt.route.input.sha256,hash(source));
    assert.equal(receipt.state,'completed');
    const [file]=receipt.artifact_ids;
    const saved=await f.store.computeFile(receipt.run_id,file);
    assert.notEqual(saved.sha256,hash(source));
    const card=page.locator('#st-artifacts [data-file-id="'+file+'"]');
    await card.waitFor({timeout:25000});
    assert.equal(fetched,0);
    await shot('result');
    const preview=card.getByRole('button',{name:'Preview',exact:true});
    await preview.click();
    const player=dialog.locator(kind+'.st-media-preview');
    await player.waitFor();
    await page.waitForFunction(k=>document.querySelector('#st-dialog '+k)?.readyState>=1,kind);
    const details=await player.evaluate(el=>({url:el.src,controls:el.controls,duration:el.duration,
      autoplay:el.autoplay,width:el.videoWidth,height:el.videoHeight}));
    assert(details.url.startsWith('blob:')&&details.controls&&!details.autoplay);
    assert.equal(checksum,saved.sha256);
    assert.equal(fetched,1);
    if(video){
      assert.equal(details.width,192);assert.equal(details.height,128);
      assert(Math.abs(details.duration-0.5)<0.01);
    }else assert(Math.abs(details.duration-1)<0.02);
    assert(!await dialog.evaluate(el=>el.innerHTML.includes('/test-storage/')));
    await shot('preview');
    // Explicit user activation, including in mobile layouts. Decode to the end
    // so a browser that recognizes the container alone cannot pass this test.
    await player.evaluate(el=>el.play());
    await page.waitForFunction(k=>document.querySelector('#st-dialog '+k)?.ended,kind);
    await close();assert.equal(await player.count(),0);
    corrupt=true;
    await preview.click();
    await dialog.getByText('The file checksum changed.',{exact:false}).waitFor();
    assert.equal(await player.count(),0);
    await close();
    await card.getByRole('button',{name:'Download',exact:true}).click();
    await dialog.getByText('The file checksum changed.',{exact:false}).waitFor();
    assert.equal(await dialog.locator('a[download]').count(),0);
    await close();corrupt=false;
    await card.getByRole('button',{name:'Attach '+saved.name,exact:true}).click();
    const label=video?'Video · MP4':'Audio · WAV';
    await page.locator('#st-attachments').getByText(label,{exact:false}).waitFor();
    assert.equal(await card.locator('strong').getAttribute('title'),saved.name);
    await card.getByRole('button',{name:'Detach '+saved.name,exact:true}).waitFor();
    await shot('attached');
    assert.equal(host.api.calls.filter(c=>c.action==='run_start').length,1);
    assert.equal(host.api.calls.filter(c=>c.action==='voice_speech').length,0);
    const {run}=await f.store.getRun({runId:receipt.run_id});
    assert.equal(run.model_calls,0);assert.equal(run.spent_usd,0);
    assert.deepEqual(host.failures,[]);assert.deepEqual(errors,[]);
    console.log(engine,prefix,image?'CPU':'fixture','upload, approval, signed playback, tamper checks and reuse passed',
      JSON.stringify(receipt.metrics));
  }catch(e){
    console.error('Fixture failures',host.failures,errors,host.api.calls.slice(-9).map(c=>[c.action,c.error]));
    await page.screenshot({path:path.join(out,prefix+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{await context.close();await f.close();await host.close();}
}
async function main(){
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert(['chromium','webkit'].includes(engine));
  assert([tables,mesh,train].filter(Boolean).length<=1);
  assert(!(mesh||tables||train)||!sequence&&!creative&&process.env.PURE_UI_PAINT!=='1');
  assert(!sequence||!creative&&process.env.PURE_UI_PAINT!=='1');
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?
    {executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{
    if(process.env.PURE_UI_PAINT==='1'){
      const sample=process.env.STUDIO_CREATIVE_SD_SAMPLE;
      const root=sample?await fs.mkdtemp(path.join(require('node:os').tmpdir(),'studio-paint-')):null;
      try{
        const painting=await require('./studio-image-review.cjs').setup(root,creative,sample);
        await review(browser,390,false,painting);
      }finally{if(root)await fs.rm(root,{recursive:true,force:true});}
    }else if(train&&process.env.STUDIO_TABULAR_IMAGE)await review(browser,390);
    else if(creative)await review(browser,390,true);
    else for(const width of [320,390,1280])await review(browser,width);
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
