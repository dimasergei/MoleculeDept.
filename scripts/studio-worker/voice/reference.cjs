'use strict';

// Inspect a reference without storing it, inferring an identity or granting consent.
const {createHash}=require('node:crypto');
const {wav}=require('../../../lib/studio-compute/artifacts');
const limit=1000000;
function check(ok){if(!ok)throw Error('Invalid voice reference.');}
function inspect(data){
  check(Buffer.isBuffer(data)&&data.length>=48044&&data.length<=limit);
  const {channels,bits,rate,offset,size}=wav(data);
  const samples=size/2;
  check(channels===1&&bits===16&&rate<=48000&&samples>=rate*3&&samples<=rate*10);
  let total=0,squares=0;
  for(let n=offset;n<offset+size;n+=2){
    const sample=data.readInt16LE(n);
    total+=sample;squares+=sample*sample;
  }
  check(squares/samples-(total/samples)**2>(32768*0.003)**2);
  return {reference_sha256:createHash('sha256').update(data).digest('hex'),bytes:data.length,sample_rate:rate,samples};
}

async function read(stream){
  const parts=[];
  let size=0;
  for await(const part of stream){
    size+=part.length;
    check(size<=limit);
    parts.push(part);
  }
  return inspect(Buffer.concat(parts,size));
}
if(require.main===module)(async()=>{
  check(process.argv.length===3&&process.argv[2]==='--inspect-stdin'&&!process.stdin.isTTY);
  console.log(JSON.stringify(await read(process.stdin)));
})().catch(()=>{
  console.error('Use --inspect-stdin with a 3–10 second mono 16-bit PCM WAV at 8–48 kHz, at most 1,000,000 bytes.');
  process.exitCode=1;
});
module.exports={inspect,read};
