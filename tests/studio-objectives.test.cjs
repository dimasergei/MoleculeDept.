'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {digest}=require('../lib/studio-crypto');
const objectives=require('../lib/studio-objectives');

test('opening a Chrome tab is treated as an explicit visible action',()=>{
  for (const prompt of [
    'Open a Chrome tab at https://example.org/',
    'Open a new tab in my paired Chrome browser.',
    'Open chrome tab'
  ]) assert.equal(objectives.intent(prompt).visible,true,prompt);
  assert.equal(objectives.intent('Open a Chrome tab in the background.').visible,false);
});

test('a visible open remains verified when a legacy Chrome snapshot omits foreground metadata',()=>{
  const device=randomUUID(),step={id:randomUUID(),idempotency_key:'local:legacy:2'};
  const run={created_at:new Date().toISOString(),text:'Open a visible page in my paired Chrome browser.'};
  const receipt={job_id:device+':'+digest(step.idempotency_key),device_id:device,completed_at:new Date().toISOString()};
  const proof=objectives.proof({scope:'local-work',run,step,tool:'computer_action',
    args:{device_id:device,operation:'browser_snapshot',args:{}},
    result:{receipt,content:{url:'https://example.org/',title:'Example Domain',text:'Example Domain page content'}},app:'chrome'});
  assert.equal(proof.outcome,'verified');
  assert.equal(proof.visible,false);
  assert.equal(objectives.surfaceCall('computer_action',{operation:'browser_accessibility'}),false);
});
test('visible paired Chrome snapshots and structural inspections produce verified receipts',()=>{
  const device=randomUUID(),step={id:randomUUID(),idempotency_key:'local:test:1'};
  const run={created_at:new Date().toISOString(),text:'Open a visible page in my paired Chrome browser.'};
  const receipt={job_id:device+':'+digest(step.idempotency_key),device_id:device,completed_at:new Date().toISOString()};
  const metadata={url:'https://example.org/',title:'Example Domain',transport:'chrome_extension',
    extension_version:'0.3.6',verified:true,visible:true,active:true,focused:true,index:0};
  for(const operation of ['browser_snapshot','browser_accessibility']){
    const result={receipt,content:operation==='browser_snapshot'
      ? {...metadata,text:'Example Domain page content'}
      : {...metadata,roles:[{role:'RootWebArea'}],notice:'Structural roles only.'}};
    const proof=objectives.proof({scope:'local-work',run,step,tool:'computer_action',
      args:{device_id:device,operation,args:{}},result,app:'chrome'});
    assert.equal(proof.outcome,'verified',operation);
    assert.equal(proof.visible,true,operation);
    assert.equal(proof.title,true,operation);
  }
});
