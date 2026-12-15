'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {memory,quote,micros}=require('../lib/studio-compute/hardware');
const MiB=1024**2;
const base={parameters:8*1024**3,bitsPerParameter:4,workspaceMiB:1024,cacheBytesPerToken:131072,context:8192,headroomPercent:0};
const card={id:'A',stock:'Medium',count:1,memoryMiB:8192,hourly:0.5,rateUnit:'per_card',region:'US-1',architecture:'Ada'};
const terms={id:'A',count:1,seconds:180,maxHourly:1,architecture:'Ada'};
const limits={authorized:[terms],budgetMicros:100000,maxSeconds:600,region:'US-1',diskMicros:2500,extraMicros:25};

test('measured memory includes quantization, activations, batches, concurrent sessions and safety margin',()=>{
  assert.equal(memory(base),6144);
  assert.equal(memory({...base,bitsPerParameter:8}),10240);
  assert.equal(memory({...base,concurrent:2,batch:2,headroomPercent:25}),11520);
  assert.equal(memory({...base,width:1024,height:512,frames:16,bytesPerPixel:128}),7168);
  assert.throws(()=>memory({...base,cacheBytesPerToken:undefined}),/workload/);
  assert.throws(()=>memory({...base,frames:20000,batch:512,width:32768,height:32768,bytesPerPixel:1e6}),/overflow/);
  assert.throws(()=>memory({}),/Missing/);
});
test('a measured parallel placement must fit each card and each card is charged',()=>{
  const big={...base,bitsPerParameter:8};
  const dual={...card,count:2};
  const cap={...limits,budgetMicros:200000,authorized:[terms,{...terms,count:2}]};
  assert.equal(quote([card,dual],big,cap),null);
  for(const mode of ['data','tensor','pipeline']){
    const measured={...big,parallel:{2:{mode,peakMiB:[7168,6144]}}};
    if(mode==='data') assert.equal(quote([dual],measured,cap),null);
    else {
      const match=quote([card,dual],measured,cap);
      assert.equal(match.requiredMiB,7168);
      assert.equal(match.count,2);
      assert.equal(match.hourlyMicros,1000000);
      assert.equal(match.estimatedMicros,52525);
      assert.equal(match.maximumMicros,169192);
      assert.equal(quote([{...dual,rateUnit:'total'}],measured,cap).hourlyMicros,500000);
      assert.equal(quote([dual],{...measured,parallel:{2:{mode,peakMiB:[9000,1000]}}},cap),null);
    }
  }
});
test('only offers with verified stock, compatibility, locality and maximum runtime under budget compete',()=>{
  assert.equal(micros(0.0000001),1);
  assert.equal(micros(0.120001),120001);
  assert.throws(()=>micros(-1));
  assert.equal(quote([card],base,limits).maximumMicros,85859);
  assert.equal(quote([card],base,{...limits,budgetMicros:85858}),null);
  assert.equal(quote([card],base,{...limits,maxSeconds:179}),null);
  assert.equal(quote([card],{...base,architectures:['Ampere']},limits),null);
  for (const patch of [{stock:'None'},{memoryMiB:6000},{id:'B'},{count:2},{architecture:'Turing'},
    {region:null},{region:'EU-1'},{rateUnit:undefined},{hourly:NaN},{hourly:0},{hourly:2}])
    assert.equal(quote([{...card,...patch}],base,limits),null,JSON.stringify(patch));
  const cheaper={...card,id:'B',hourly:0.35};
  const fastest={...card,id:'C',hourly:0.55};
  const chosen=quote([cheaper,card,fastest],base,{...limits,authorized:[terms,{...terms,id:'B',seconds:400},{...terms,id:'C',seconds:110}]});
  assert.equal(chosen.id,'C');
  assert.equal(chosen.estimatedMicros,19331);
});

test('replicated data parallelism charges the full weights plus the largest integral batch on each card',()=>{
  const data={...base,batch:3,parallel:{2:{mode:'data',peakMiB:[5300,5300]}}};
  assert.equal(memory(data,2),7168); // 4 GiB weights, 2 full inputs and 1 GiB workspace.
  assert.equal(memory({...data,batch:1},2),6144);
  assert.equal(memory({...data,concurrent:2},2),8192);
  assert.equal(memory({...data,minimumMiB:8192},2),8192);
  assert.equal(memory({...data,headroomPercent:25},2),8960);
  assert.equal(memory({...data,parallel:{2:{mode:'data',peakMiB:[6000,7777]}}},2),7777);
  const small={...card,count:2,memoryMiB:7000,hourly:0.1};
  const cap={...limits,budgetMicros:210000,authorized:[terms,{...terms,count:2}]};
  assert.equal(quote([small],data,cap),null);
  assert.equal(quote([small,card],data,cap).count,1);
  assert.equal(quote([{...small,memoryMiB:7168},card],data,cap).count,2);
});
