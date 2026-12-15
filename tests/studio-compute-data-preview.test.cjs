'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {run}=require('../lib/studio-compute/rows');
const window={};
vm.runInNewContext(fs.readFileSync(require.resolve('../admin-studio-data.js'),'utf8'),{window,TextDecoder},{timeout:1000});
const {inspect,preview}=window.PureStudioModules.dataPreview;
const bytes=v=>Uint8Array.from(Buffer.from(typeof v==='string'?v:JSON.stringify(v))).buffer;
const json='application/json',csv='text/csv';
const models={schema:1,rows:40,features:['Weight','Size'],kind:'linear-model',
  target:'Height',coefficients:[1.2,-0.25],center:[1.25,127],scale:[0.5,0.4],bias:0.3};
test('model previews distinguish test metrics, population summaries and predictions from source records',()=>{
  const numeric=inspect(bytes({...models,kind:'numeric-summary',minimum:[1,1],mean:[2,3],maximum:[3,4],stddev:[1,1.25]}),json);
  assert.equal(numeric.title,'Column statistics');
  assert.match(numeric.note,/40 observations/);
  assert.equal(numeric.rows[1][4],1.25);
  for(const [workflow,metrics,pattern] of [['ridge-v1',{rmse:1.2,mae:1.1},/RMSE 1.2/],
    ['logistic-v1',{accuracy:.9,log_loss:.25},/Accuracy 90%/]]){
    const data=inspect(bytes({...models,workflow,evaluation:{...metrics,training_rows:32,test_rows:8}}),json);
    assert.match(data.note,/Height · 32 training rows · 8 test rows/);
    assert.match(data.note,pattern);
    assert.equal(data.rows[1][1],-.25);
  }
  const result={...models,rows:2,kind:'predictions',unit:'probability',predictions:[.8,.2]};
  const output=inspect(bytes(result),json);
  assert.match(output.note,/estimates/);
  assert.equal(output.rows[1].join(','),'2,0.2');
  assert.throws(()=>inspect(bytes({...result,predictions:[1.1,.2]}),json));
});

test('CSV and JSON previews display the same quoted table and empty results, bounded to the supported shapes',()=>{
  const input=Buffer.from('Area,Label\r\nWest,"Blue ""Heights"""\r\n"East, End","Winter\nSpring"\r\n');
  for(const format of ['CSV','JSON']){
    const {data,mime}=run(input,csv,'Sort by Area as '+format);
    const output=inspect(bytes(data.toString()),mime);
    assert.equal(output.rows[1][1],'Blue "Heights"');
    assert.equal(output.rows[0][1],'Winter\nSpring');
    assert.equal(output.rows[0][0],'East, End');
    const empty=run(input,csv,'Filter where Area is Unknown as '+format);
    assert.equal(inspect(bytes(empty.data.toString()),mime).rows.length,0);
  }
  for(const [s,mime] of [['A,B\n1',csv],['A,B\n"x',csv],['A,A\n1,2',csv],['A\n'+'a'.repeat(4097),csv],
    ['A\n'+'b\n'.repeat(25001),csv],['a','text/html'],['A\n"ab"c',csv],['{}','application/javascript'],
    ['{"schema":1,"kind":"table","workflow":"rows-v1","input_rows":4,"columns":["A"],"rows":[[{}]]}',json],
    ['x'.repeat(2*1024**2+1),csv],['{bad}',json]])assert.throws(()=>inspect(bytes(s),mime));
  assert.throws(()=>inspect(new Uint8Array([65,10,255]).buffer,csv));
});

test('rendering is inert, never follows data as markup and limits the live DOM to one page',t=>{
  const dom=new JSDOM('<div id="content"></div>');
  t.after(()=>dom.window.close());
  const document=dom.window.document;
  const node=(tag,cls,text)=>{
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!==undefined)el.textContent=text;
    return el;
  };
  const button=(text,cls,fn)=>{
    const el=node('button',cls,text);
    el.addEventListener('click',fn);
    return el;
  };
  const content=document.querySelector('#content'),payload='<img src=/leak><script>unsafe()</script>';
  const raw=run(Buffer.from(JSON.stringify(Array.from({length:500},(_,i)=>({Label:i===499?payload:'row '+i})))),json,'Copy');
  preview({content,node,button,buffer:bytes(raw.data.toString()),mime:json});
  assert.equal(document.querySelectorAll('tbody tr').length,10);
  const search=document.querySelector('input');
  search.value='unsafe';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.equal(document.querySelector('td').textContent,payload);
  assert.equal(document.querySelectorAll('tbody tr').length,1);
  assert.equal(document.querySelectorAll('script,img,a').length,0);
  content.replaceChildren();
  preview({content,node,button,buffer:bytes({raw:payload+'a'.repeat(20000)}),mime:json});
  assert.equal(document.querySelector('pre').textContent.length,16000);
  assert.equal(document.querySelectorAll('script,img,a').length,0);
});
