'use strict';

const {image}=require('../../lib/studio-compute/raster');
const {templates}=require('./creative.cjs');
const {TASKS}=require('../../lib/studio-compute/registry');
const check=ok=>{if(!ok)throw Object.assign(Error('Check the image and the approved workflow.'),{workerCode:'INVALID_IMAGE'});};

// Validate the actual file before any cloud submission. The compositor
// consumes a real alpha band. A palette transparency entry can be expanded
// by libvips while a fallback Pillow decoder sees no separate alpha band.
async function preflight({profile:p,binding:b,route,input,args}){
  const flow=b.workflow;
  if(!Object.hasOwn(templates,flow))return;
  check(templates[flow].includes(p.task)&&(args.text||'').length<=12000);
  if(TASKS[p.task][0]!=='image'&&flow!=='train-sd-v1')return;
  if(flow==='train-sd-v1')check(args.text?.trim()&&args.text.length<=1024);
  const mime=route.input?.mime;
  check(mime==='image/png'||mime==='image/jpeg');
  const source=image(input,mime);
  const data=await source.metadata();
  check(data.format===mime.slice(6)&&(data.pages??1)===1);
  const {width,height}=data.autoOrient||data;
  if(p.engine==='runpod'&&['inpaint-v1','matte-v1'].includes(flow))
    check(width<=b.workload?.width&&height<=b.workload?.height);
  if(flow==='inpaint-v1'){
    check(mime==='image/png'&&input[24]===8&&[4,6].includes(input[25])&&data.hasAlpha&&
      width>=64&&height>=64&&width%8===0&&height%8===0);
    const mask=await source.extractChannel('alpha').raw().toBuffer();
    check(mask.some(x=>x<64)&&mask.some(x=>x>=192));
  }else await source.raw().toBuffer();
}
module.exports={preflight};
