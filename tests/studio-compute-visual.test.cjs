'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const {profile}=require('../lib/studio-compute/profiles');
const {classify}=require('../lib/studio-compute/registry');
const visual=require('../lib/studio-compute/visual');
const {configure}=require('../scripts/studio-worker.cjs');
const {visualProfiles}=require('../scripts/studio-worker/vision/profiles.cjs');
const image=process.env.STUDIO_VISION_IMAGE;
const config={worker:'local',server,...visualProfiles(image||'sha256:'+'a'.repeat(64),true)};
test('offline vision contracts check exact model, workflow, license, format, size and labels',()=>{
  const profiles=configure(config).profiles;
  assert.throws(()=>visualProfiles('latest',true));
  assert.throws(()=>visualProfiles('sha256:'+'a'.repeat(64),false));
  for(const raw of profiles){
    const p=profile(raw);
    for(const patch of [{version:'other'},{sha256:'8'.repeat(64)},{location:'private'},{workflow:'other'},{license:'other'}])
      assert.throws(()=>profile({...raw,...patch}));
    const file={bytes:120000,mime:p.task==='document-analysis'?'application/pdf':'image/png'};
    assert.equal(visual.accepts(p,file),true);
    assert.equal(visual.accepts(p,{...file,bytes:13*1024**2}),false);
    assert.equal(visual.accepts(p,{...file,mime:'text/html'}),false);
  }
  assert.equal(classify('Perform OCR',{mime:'application/pdf'}),'document-analysis');
  assert.equal(classify('Read the text',{mime:'image/png'}),'ocr');
  assert.equal(classify('{"labels":["chair","book"]}',{mime:'image/jpeg'}),'image-classification');
  for(const s of ['{}','{"labels":["cat"]}','{"labels":["Cat","cat"]}','{"labels":["cat","dog"],"file":"secret"}',
    '{"labels":["cat","http://fixture.com"]}','{"labels":["cat","dog"],"labels":["x","y"]}'])assert.equal(visual.labels(s),false);
});
test('broker rejects stale, empty, synthetic or out-of-order visual results and detected credential disclosures',()=>{
  const route={model:'clip-vit-base-patch32',version:'6b7c5237-int8',operation:'image-classification',input:{sha256:hash('image')}};
  const ranked=[{label:'book',cosine:0.30},{label:'boat',cosine:0.13}];
  const data={model:route.model,version:route.version,schema:1,source_sha256:route.input.sha256,ranked};
  const result=patch=>visual.result(route,Buffer.from(JSON.stringify({...data,...patch})),'application/json');
  result({});
  assert.throws(()=>visual.result(route,Buffer.from(JSON.stringify(data)),'application/json','{"labels":["another","boat"]}'));
  for(const patch of [{source_sha256:hash('other')},{ranked:[...ranked].reverse()},{ranked:[ranked[0],ranked[0]]},
    {ranked:[]},{ranked:[{label:'x',cosine:2},ranked[0]]},{copy:'extra'}])assert.throws(()=>result(patch));
  for(const text of ['','nothing','Page 1 · embedded\n','Page 1 · OCR 88/100\napi_key=syntheticsecret42'])
    assert.throws(()=>visual.result({model:'tesseract-fast-eng',operation:'ocr'},Buffer.from(text),'text/plain'));
});
if(image)test('real CPU OCR, native and scanned PDF pages and CLIP return private artifacts in signed Work',async t=>{
  const {PDFDocument}=require('pdf-lib');
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="400">'+
    '<rect width="100%" height="100%" fill="#fff"/><g fill="#161616" font-family="DejaVu Sans" font-size="70">'+
    '<text x="55" y="115">Studio inventory report</text><text x="55" y="235">Order number 4279</text>'+
    '<text x="55" y="345">Wednesday morning</text></g></svg>');
  const png=await require('sharp')(svg).png().toBuffer();
  const pdf=await PDFDocument.create();
  pdf.addPage([620,490]).drawText('Embedded document reference 5317',{x:48,y:390,size:22});
  pdf.addPage([660,230]).drawImage(await pdf.embedPng(png),{x:10,y:15,width:640,height:200});
  const bytes=Buffer.from(await pdf.save());
  const f=await fixture(t,config,{telemetry:m=>t.diagnostic(JSON.stringify(m))});
  const job=async(text,file,task)=>{
    const start=await f.start(text,{auto:'local',file});
    assert.equal(start.pending.route.operation,task);
    const {job,run,output}=await start.execute();
    assert.equal(run.status,'completed',JSON.stringify(job));
    assert.equal(run.spent_usd,0);
    assert.equal(run.model_calls,0);
    assert.equal(job.artifact_ids.length,1);
    assert.equal(job.metrics.input_bytes,file.size);
    const payload=[...f.storage.objects.values()].at(-1);
    assert.equal(payload.length,job.metrics.uploaded_bytes);
    t.diagnostic(JSON.stringify({task,ms:job.metrics.runtime_ms,bytes:payload.length,excerpt:output.slice(0,300)}));
    return payload;
  };
  const photo=await f.attachment('scan.png','image/png',png);
  const ocr=await job('Read the text in the image',photo,'ocr');
  assert.match(ocr.toString(),/OCR \d+\/100/);
  assert.match(ocr.toString(),/Order number 4279/i);
  const file=await f.attachment('report.pdf','application/pdf',bytes);
  const doc=await job('OCR this PDF',file,'document-analysis');
  assert.match(doc.toString(),/Page 1 · embedded\nEmbedded document reference 5317/);
  assert.match(doc.toString(),/Page 2 · OCR [\s\S]+Order number 4279/);
  const ranked=JSON.parse(await job('{"labels":["a photograph of a cat","a document with printed text","a mountain landscape"]}',photo,'image-classification'));
  assert.equal(ranked.source_sha256,hash(png));
  assert.equal(ranked.ranked[0].label,'a document with printed text');
  if(process.env.STUDIO_VISION_SAMPLE){
    const bowl=await f.attachment('still.png','image/png',await fs.readFile(process.env.STUDIO_VISION_SAMPLE));
    const scored=JSON.parse(await job('{"labels":["a blue bowl on a table","a printed report","a yellow submarine"]}',bowl,'image-classification'));
    assert.equal(scored.ranked[0].label,'a blue bowl on a table');
  }
});
