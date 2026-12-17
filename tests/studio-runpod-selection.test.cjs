'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(require.resolve('../admin-studio-routes.js'),'utf8');
test('RunPod selection requires a matching live quote and an explicit ceiling, never executes',async()=>{
  for(const [limit,free,quote,local,expected] of [[1,false,true,false,1],[0,false,true,false,0],[0.1,false,true,false,0],[1,true,true,false,0],[1,false,false,false,0],[1,false,true,true,0]]) {
    const dom=new JSDOM('<main></main>',{runScripts:'outside-only'});
    const w=dom.window,d=w.document;
    w.eval(source);
    const node=(tag,cls,label)=>{const n=d.createElement(tag);n.textContent=label||'';return n;};
    const button=(label,cls,click)=>{const n=node('button',cls,label);n.onclick=click;return n;};
    const input=node('textarea');input.value='Create a chart';
    const panel=d.querySelector('main'),selected=[],runs=[];
    const profile={id:'gpu',engine:'runpod',state:'ready',quote:quote?{}:null,max_usd:0.5};
    const choices=[{kind:'worker',id:'gpu',provider:'runpod',maximum_usd:0.5}];
    if(free)choices.push({kind:'worker',id:'cpu',maximum_usd:0});
    w.PureStudioModules.routes({node,button,files:[],privacy:local?'local':'workers',canRun:()=>true,
      run:r=>runs.push(r),api:async()=>({task:'chart',blocked:[],install:[],choices})},
      [profile],panel,input,{text:t=>node('p','',t),row:()=>node('div'),usd:String,line:String,clean:String,choose:p=>selected.push(p)});
    panel.querySelector('input').value=String(limit);
    panel.querySelector('button').click();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(selected.length,expected);
    if(expected)assert.equal(selected[0],profile);
    assert.equal(runs.length,0);
    dom.window.close();
  }
});
