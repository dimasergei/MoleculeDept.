'use strict';

// Used by studio-media-review. The sample option is an explicit selection of
// the operator's already reviewed local SD 1.5 file. Never fetch model data.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {server}=require('../tests/helpers/studio-worker.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const {publishedFile}=require('../lib/studio-compute/weights');
const {hash}=require('../lib/studio-compute/protocol');
const {assemble}=require('./studio-worker/cpu.cjs');
const {configs}=require('./studio-worker/local-comfy.cjs');
const size={width:384,height:256};
const operations=['text-to-image','image-to-image'];
async function setup(root,image,sample){
  if(!sample){
    const config={worker:'paint',profiles:operations.map(task=>({id:task,task,engine:'comfy',model:'Fixture',version:'v1',
      location:'local',seconds:120,max_usd:0,license:'Fixture'})),
    bindings:Object.fromEntries(operations.map(task=>[task,{workflow:'sd-v1',...size}]))};
    const comfy={probe:async()=>true,async run({profile,input}){
      const sharp=require('studio-sharp');
      const data=profile.task==='image-to-image'?await sharp(input).negate().png().toBuffer():
        await sharp({create:{...size,channels:3,background:'teal'}}).png().toBuffer();
      return {state:'completed',artifact:{mime:'image/png',data}};
    }};
    return {config,options:{engines:{comfy}}};
  }
  assert(image&&root);
  const files=require('./studio-worker/gateway/example.sd-files.json').map(f=>({...f,license_reviewed:true}));
  const {filename}=publishedFile(files[0]);
  const stat=await fs.lstat(sample);
  assert(stat.isFile()&&stat.size===files[0].size);
  await fs.copyFile(sample,path.join(root,filename),fs.constants.COPYFILE_EXCL);
  const parts=operations.map(task=>{
    const spec=structuredClone(require('./studio-worker/gateway/example.cpu.json'));
    spec.mode='offline';
    spec.profile.task=task;
    spec.profile.seconds=600;
    spec.license_reviewed=spec.recipe.assets.checkpoint.license_reviewed=true;
    // The five-step dependency smoke preset is inadequate for a style
    // transfer. Exercise the classifier with a meaningful sampling budget.
    spec.recipe.steps=task==='image-to-image'?20:14;
    if(task==='image-to-image')spec.recipe.denoise=0.68;
    return configs(spec,files,image,undefined,8192,task);
  });
  const config=assemble({worker:'paint',server,model_directory:root},parts,true);
  const prepare=async f=>{
    await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:4*1024**3,runtime_seconds:3600,download_bytes:0}});
    const task=await f.start('Verify this local file.',{id:parts[0].profiles[1].id});
    const {job}=await task.execute();
    assert.equal(job.state,'completed',JSON.stringify(job));
    assert.equal(job.metrics.download_bytes,0);
    await f.worker.poll({claim:false});
  };
  return {config,options:{modelFetch:assert.fail,inferenceFetch:assert.fail},prepare};
}

async function paint({page,host,f,dialog,shot,close,engine,prefix,stats,real}){
  let last;
  for(const [index,task] of operations.entries()){
    const text=index?
      'Restyle this image as a cobalt blue ink drawing of a teapot on white paper. Monochrome blue pen and ink illustration, fine blue crosshatching.':
      'Create a 384 x 256 image of a single orange ceramic teapot on a tea table, white background. Studio still life photograph.';
    await page.locator('#st-input').fill(text);
    await page.locator('#st-send').click();
    const approve=page.getByRole('button',{name:'Approve job',exact:true});
    await approve.waitFor();
    await page.getByText('Render a 384 × 256 PNG',{exact:false}).waitFor();
    const requests=host.api.calls.filter(c=>c.action==='run_start');
    assert.equal(requests.length,index+1);
    const start=requests.at(-1).body;
    assert.deepEqual(start.message.attachment_ids||[],last?[last.id]:[]);
    assert.equal(start.routing.model_id,'studio-compute/local');
    assert.equal(start.routing.allow_paid,false);
    assert.deepEqual(start.enabled_connection_ids,[]);
    assert.equal(await f.worker.poll(),null);
    await shot(task+'-approval');
    await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
    const response=await f.worker.poll();
    const receipt=(await f.store.computeOverview()).jobs.find(j=>j.route.operation===task);
    assert.equal(response?.state,'completed',JSON.stringify(receipt));
    assert.equal(receipt.state,'completed');
    assert.deepEqual(receipt.route.image_size,size);
    if(last)assert.equal(receipt.route.input.sha256,last.sha256);
    const [file]=receipt.artifact_ids;
    const saved=await f.store.computeFile(receipt.run_id,file);
    const bytes=[...f.storage.objects.values()].at(-1);
    assert.equal(saved.sha256,hash(bytes));
    assert.notEqual(saved.sha256,last?.sha256);
    const {run}=await f.store.getRun({runId:receipt.run_id});
    assert.equal(run.spent_usd,0);assert.equal(run.model_calls,0);
    const card=page.locator('#st-artifacts [data-file-id="'+file+'"]');
    await card.waitFor({timeout:25000});
    assert.equal(stats().fetched,index);
    await card.getByRole('button',{name:'Preview',exact:true}).click();
    const img=dialog.locator('img.st-image-preview');
    await img.waitFor();
    const measured=await img.evaluate(async el=>{
      await el.decode();
      return {width:el.naturalWidth,height:el.naturalHeight,blob:el.src.startsWith('blob:')};
    });
    assert.deepEqual(measured,{...size,blob:true});
    assert.equal(stats().checksum,saved.sha256);
    await shot(task+'-preview');
    await close();
    if(!index){
      await card.getByRole('button',{name:'Attach '+saved.name,exact:true}).click();
      await page.locator('#st-attachments').getByText('Image · PNG',{exact:false}).waitFor();
    }
    const pixels=await require('studio-sharp')(bytes).removeAlpha().raw().toBuffer();
    let blue=0,light=0,orange=0;
    for(let i=0;i<pixels.length;i+=3){
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      if(b>=r+28&&b>=g+12)blue++;
      if(Math.min(r,g,b)>=190)light++;
      if(r>g+18&&g>b+18)orange++;
    }
    const total=size.width*size.height;
    const coverage={blue:blue/total,light:light/total,orange:orange/total};
    console.log(engine,prefix,real?'CPU':'fixture',task,JSON.stringify({...size,coverage,sha256:saved.sha256,bytes:bytes.length,
      elapsed_ms:receipt.metrics.runtime_ms,spent_usd:run.spent_usd}));
    last=saved;
  }
  assert.equal(stats().fetched,2);
  assert.equal(stats().uploaded,0);
  assert.equal(host.api.calls.filter(c=>c.action==='voice_speech').length,0);
  await shot('edited');
}
module.exports={setup,paint};
