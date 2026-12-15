'use strict';
// The same private file transport, authentication and approval path as the
// audio/video review. Optionally run the entire container protocol.
const assert=require('node:assert/strict');
const {profiles}=require('./studio-worker/mesh/pack.cjs');
const {build}=require('./studio-worker/mesh/geometry.cjs');
const {parse}=require('../lib/studio-compute/mesh');
const {inspect}=require('../lib/studio-compute/glb');
const image=process.env.STUDIO_MESH_IMAGE;
function setup(){
  const config={worker:'studio',...profiles(image||'sha256:'+'c'.repeat(64),true)};
  const container={probe:async()=>true,async run({args}){
    const data=await build(parse(args.text));
    return {state:'completed',artifact:{mime:'model/gltf-binary',data}};
  }};
  return {config,options:image?{}:{engines:{container}}};
}

async function review({width,engine,page,host,f,dialog,close,shot,stats,corrupt}){
  const [draft,dimensions]=width===320?['Create a blue 3D vase 8 cm wide and 180 mm tall.','80 × 180 × 80 mm']:
    width===390?['Create a gold 3D torus 3 inches in diameter.','76.2 × 19.05 × 76.2 mm']:
    ['Make a teal 3D bottle with a height of 21 cm and a radius of 4 cm.','80 × 210 × 80 mm'];
  const format=width===320?'Vase':width===390?'Torus':'Bottle';
  const action=name=>dialog.getByRole('button',{name,exact:true});
  await page.locator('#st-input').fill(draft);
  await page.locator('#st-send').click();
  const approve=page.getByRole('button',{name:'Approve job',exact:true});
  await approve.waitFor();
  const card=page.locator('.st-run-confirmation');
  assert.ok((await card.innerText()).includes(draft));
  assert.ok((await card.innerText()).includes(dimensions),'The user must see the interpreted dimensions before approval.');
  assert.doesNotMatch(await page.locator('#st-run').innerText(),/approval_required/);
  const start=host.api.calls.find(c=>c.action==='run_start');
  assert.equal(start.body.routing.model_id,'studio-compute/local');
  assert.deepEqual(start.body.enabled_connection_ids,[]);
  assert.equal(await f.worker.poll(),null);
  await shot('approval');
  await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
  assert.equal((await f.worker.poll()).state,'completed');
  const [job]=(await f.store.computeOverview()).jobs;
  const [id]=job.artifact_ids;
  const bytes=[...f.storage.objects.values()].at(-1);
  const {vertices,triangles}=inspect(bytes);
  const file=await f.store.computeFile(job.run_id,id);
  assert.equal(file.mime,'model/gltf-binary');
  const row=page.locator('#st-artifacts [data-file-id="'+id+'"]');
  await row.waitFor({timeout:25000});
  assert.equal(stats().fetched,0);
  const button=row.getByRole('button',{name:'Preview',exact:true});
  await button.click();
  const canvas=dialog.locator('.st-mesh-canvas');
  await canvas.waitFor();
  const el=await canvas.elementHandle();
  assert.equal(stats().checksum,file.sha256);
  assert.equal(stats().fetched,1);
  assert.equal(stats().uploaded,0);
  await dialog.getByText(format+' · ',{exact:false}).waitFor();
  const description=await dialog.locator('.st-mesh-preview').innerText();
  assert.ok(description.includes(dimensions),'Measured dimensions differ from the approved size.');
  assert.ok(description.includes(triangles.toLocaleString()));
  const snapshot=async()=>canvas.evaluate(c=>{
    const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let n=0,h=37;
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      n++;h=(Math.imul(h,31)+data[i]+data[i+1]*17+data[i+2]*41+i)>>>0;
    }
    return {n,h};
  });
  const update=async op=>{
    await op();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
    return snapshot();
  };
  const initial=await snapshot();
  assert.ok(initial.n>18000&&initial.n<400000);
  await shot('model');
  const turn=await update(()=>canvas.press('ArrowUp'));
  assert.notDeepEqual(turn,initial);
  const enlarged=await update(()=>action('Zoom in').click());
  assert.ok(enlarged.n>turn.n);
  assert.notDeepEqual(await update(()=>action('View from above').click()),initial);
  assert.deepEqual(await update(()=>action('Reset view').click()),initial);
  const box=await canvas.boundingBox();
  assert.ok(box.width>=200&&box.x>=0&&box.x+box.width<=width+1);
  const rotated=await update(async()=>{
    await page.mouse.move(box.x+box.width*.4,box.y+box.height*.5);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width*.55,box.y+box.height*.73,{steps:4});
    await page.mouse.up();
  });
  assert.notDeepEqual(rotated,initial);
  await shot('rotated');
  assert.equal(stats().fetched,1);
  await close();
  assert.ok(await el.evaluate(c=>!c.isConnected&&c.width===0&&c.height===0));
  corrupt();
  await button.click();
  await dialog.getByText('The file checksum changed.',{exact:false}).waitFor();
  assert.equal(await canvas.count(),0);
  assert.equal(stats().fetched,2);
  const {run}=await f.store.getRun({runId:job.run_id});
  assert.equal(run.model_calls,0);assert.equal(run.spent_usd,0);
  console.log(engine,width,image?'CPU worker':'in-process geometry',format,'verified GLB, controls, cleanup and tamper refusal',
    JSON.stringify({vertices,triangles,size:bytes.length,visible:initial.n,ms:job.metrics.runtime_ms}));
}
module.exports={setup,review};
