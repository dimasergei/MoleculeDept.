'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sharp=require('studio-sharp');
const {image}=require('../lib/studio-compute/raster');
const {validate}=require('../lib/studio-compute/artifacts');
const create=()=>sharp({create:{width:16,height:32,channels:3,background:'blue'}});
test('Studio decodes only bounded raster formats and uses a dedicated patched native runtime',async()=>{
  assert.equal(sharp.versions.sharp,'0.35.6');
  for(const format of ['png','jpeg','webp']){
    const mime='image/'+format;
    const bytes=await create()[format]().toBuffer();
    const value=image(bytes,mime);
    assert.equal((await value.metadata()).format,format);
    assert.equal((await value.raw().toBuffer()).length,16*32*3);
    if(format!=='webp')await validate(bytes,mime);
    for(const other of ['image/svg+xml','application/octet-stream','image/png','image/jpeg','image/webp'].filter(x=>x!==mime))
      assert.throws(()=>image(bytes,other));
    assert.throws(()=>image(bytes.subarray(0,bytes.length-4),mime));
    await assert.rejects(async()=>image(bytes,mime,128).raw().toBuffer());
  }
});
test('renaming an SVG, PDF, HEIF or TIFF cannot trigger the native loaders, even with a PNG trailer',async()=>{
  const tail=Buffer.from('0000000049454e44ae426082','hex');
  for(const other of [Buffer.from('<svg width="10" height="20"></svg>'),Buffer.from('%PDF-1.7\nextra header'),
    Buffer.from('0000001c667479706865696300000000','hex'),await create().tiff().toBuffer()]){
    const bytes=Buffer.concat([other,tail]);
    for(const type of ['image/png','image/jpeg','image/webp'])assert.throws(()=>image(bytes,type));
    await assert.rejects(validate(bytes,'image/png'));
  }
  const actual=await create().png().toBuffer();
  actual.writeUInt32BE(0xffffffff,16);
  assert.throws(()=>image(actual,'image/png'));
  const invalid=await create().png().toBuffer();
  invalid[invalid.length-16]^=255;
  await assert.rejects(validate(invalid,'image/png'));
});

test('background removal requires a decoded foreground and transparent area in the same PNG',async()=>{
  const validateMask=bytes=>validate(bytes,'image/png','background-removal');
  const rgb=await create().png().toBuffer();
  await validate(rgb,'image/png','text-to-image');
  await assert.rejects(validateMask(rgb));
  await assert.rejects(validate(rgb,'image/jpeg','background-removal'));
  for(const alpha of [0,0.4,1])await assert.rejects(validateMask(await create().ensureAlpha(alpha).png().toBuffer()));
  const pixels=Buffer.alloc(32*32*4,255);
  pixels.fill(0,0,32*16*4);
  await validateMask(await sharp(pixels,{raw:{width:32,height:32,channels:4}}).png().toBuffer());
});
