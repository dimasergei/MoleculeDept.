'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sharp=require('studio-sharp');
const {hash}=require('../lib/studio-compute/protocol');
const {preflight}=require('../scripts/studio-worker/creative-input.cjs');
const {simulation}=require('./helpers/studio-runpod.cjs');

function raster(alpha,width=96,height=64,options={}){
  const data=Buffer.alloc(width*height*4,255);
  for(let i=0;i<width*height;i++)data[4*i+3]=alpha??(i%width<width/2?0:255);
  return sharp(data,{raw:{width,height,channels:4}}).png(options).toBuffer();
}
function file(input,mime='image/png'){
  return {mime,bytes:input.length,sha256:hash(input)};
}
test('inpainting checks the actual alpha band, resolution and crop before uploading the private input',async()=>{
  const valid=await raster();
  const request=(input,mime)=>preflight({profile:{task:'image-to-image',engine:'comfy'},binding:{workflow:'inpaint-v1'},
    args:{text:'paint a fence'},route:{input:file(input,mime)},input});
  await request(valid);
  for(const data of [await raster(0),await raster(255),await raster(128),await raster(null,100),
    await raster(null,48),await raster(null,96,64,{palette:true}),await sharp(valid).removeAlpha().png().toBuffer(),
    await sharp(valid).jpeg().toBuffer(),valid.subarray(0,24),Buffer.from('image')])await assert.rejects(request(data));
  await assert.rejects(request(valid,'image/jpeg'));
});
test('an invalid image or missing mask cannot create a paid Pod or submit an endpoint request',async t=>{
  for(const mode of ['pod','serverless']){
    const fixture=await simulation(t,mode,{deployment:{profile:{task:'image-to-image'},
      binding:{workflow:'inpaint-v1',workload:{minimumMiB:2048,architectures:['Ampere'],width:96,height:64,frames:1}}}});
    const ctx=await fixture.context();
    const count=fixture.calls.length;
    for(const data of [await raster(0),await raster(255),await raster(null,104),await raster(null,96,72),Buffer.from('invalid')]){
      ctx.input=data;
      ctx.route.input=file(data);
      assert.deepEqual(await fixture.engine.run(ctx),{state:'failed',cost_usd:0,basis:'not_started',code:'INPUT_PREFLIGHT'});
      assert.equal(fixture.calls.length,count);
    }
    ctx.input=await raster();
    ctx.route.input=file(ctx.input);
    await preflight(ctx);
    ctx.args.text='a'.repeat(12001);
    assert.equal((await fixture.engine.run(ctx)).basis,'not_started');
    assert.equal(fixture.calls.length,count);
  }
});

test('image routing matches explicit dimensions and ratios and distinguishes the subject from the format',async()=>{
  const {matches,fields,project}=require('../lib/studio-compute/image-size');
  const {accepts,summary}=require('../lib/studio-compute/media-intent');
  const pair={width:384,height:256},workflow='sd-v1';
  const row={engine:'comfy',task:'text-to-image',workflow,...fields(workflow,pair)};
  assert.deepEqual(project(row),{image_size:pair});
  assert.deepEqual(fields('matte-v1'),{});
  assert.deepEqual(fields('sdxl-v1'),{image_size:{width:1024,height:1024}});
  assert.match(summary(row),/384 × 256 PNG/);
  for(const text of ['384×256','384 X 256px','384 by 256 pixels','aspect ratio of 3:2','Create a portrait of a cat.',
    'A landscape format photo of a square','Draw a square on green.'])assert(matches(pair,text),text);
  for(const text of ['image in portrait format','aspect ratio 16:9','256x384','1024×1024','384x256 and 512x512','square orientation']){
    assert(!accepts(row,null,text),text);
    assert(!accepts(row,null,text,true),text);
  }
  for(const image_size of [true,{},null,[],{width:384},{height:256},{...pair,height:2049},{...pair,width:101},
    {...pair,width:undefined},{...pair,height:'256'},{...pair,secret:'private'}])assert.throws(()=>project({...row,image_size}));
  assert.throws(()=>project({...row,engine:'audio'}));
  assert.throws(()=>project({...row,workflow:'matte-v1'}));
  const {verifyOutput}=require('../lib/studio-compute/image-size');
  const input=await raster(),different=await raster(null,128);
  for(const workflow of ['inpaint-v1','matte-v1']){
    const ctx={input,route:{input:file(input)},binding:{workflow},profile:{engine:'comfy'}};
    await verifyOutput(ctx,input,'image/png');
    await assert.rejects(verifyOutput(ctx,different,'image/png'),{workerCode:'IMAGE_SIZE_MISMATCH'});
    await assert.rejects(verifyOutput(ctx,input,'image/jpeg'));
  }
});
