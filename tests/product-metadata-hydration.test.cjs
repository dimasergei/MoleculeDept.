'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {render}=require('../scripts/single-product-viewer.cjs');
const old='a:{"metadata":[["$","title","0",{"children":"Old"}],["$","meta","1",{"name":"description","content":"Old description"}],["$","meta","2",{"property":"og:type","content":"website"}],["$","meta","3",{"name":"robots","content":"index, follow"}]],"error":null,"digest":"$undefined"}';
const metadata='<title>PURE test &amp; title</title><meta name="description" content="A &lt;/script&gt; example"><meta property="og:type" content="product"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="https://getpurelabs.com/product/test"><link rel="alternate" hreflang="en-US" href="https://getpurelabs.com/product/test">';
const detail='<head>'+metadata+'</head><main><h1>Test</h1><p>Public reference.</p></main>';
const bootstrap=chunk=>'<script>self.__next_f.push('+JSON.stringify([1,chunk])+')</script>';
const viewer=(...pieces)=>'<head><title>Old</title></head><body><main class="pure-viewer"><button id="pure-product-information">Info</button><svg><title>Keep image title</title></svg></main>'+pieces.map(bootstrap).join('')+'</body>';
function data(doc){
 return [...doc.querySelectorAll('script')].map(n=>JSON.parse(n.textContent.slice(19,-1))[1]).join('');
}
test('canonical viewer metadata agrees in parsed HTML and hydration even across chunks',()=>{
 const html=render(viewer('0:{"untouched":true}\n'+old.slice(0,85),old.slice(85)+'\n9:{"other":"keep"}\n'),detail,'test');
 const {window}=new JSDOM(html);
 try{
  const d=window.document, stream=data(d), model=JSON.parse(stream.split('\n')[1].slice(2));
  assert.equal(d.title,model.metadata.find(el=>el[1]==='title')[3].children);
  for(const [tag,attr,key] of [['meta','name','description'],['meta','name','robots'],['meta','property','og:type'],['link','rel','canonical'],['link','rel','alternate']]){
   const elements=d.head.querySelectorAll(tag+'['+attr+'="'+key+'"]');
   assert.equal(elements.length,1,key);
   const hydrated=model.metadata.filter(el=>el[1]===tag&&el[3][attr]===key);
   assert.equal(hydrated.length,1,key);
   assert.equal(hydrated[0][3][tag==='meta'?'content':'href'],elements[0].getAttribute(tag==='meta'?'content':'href'));
  }
  assert.equal(model.metadata.find(el=>el[3].hrefLang)?.[3].hrefLang,'en-US');
  assert.match(stream,/^0:\{"untouched":true\}/);assert.match(stream,/9:\{"other":"keep"\}/);
  assert.equal(d.querySelector('svg title').textContent,'Keep image title');
  assert.equal(d.head.querySelector('meta[property="og:type"]').content,'product');
 }finally{window.close();}
});
test('noncanonical viewer keeps its original metadata',()=>{
 const {window}=new JSDOM(render(viewer(old+'\n'),detail,'test',{alias:true}));
 try{assert.equal(window.document.title,'Old');assert.equal(data(window.document),old+'\n');}
 finally{window.close();}
});
test('fails the publisher if an unfamiliar hydrated metadata payload is encountered',()=>{
 assert.throws(()=>render(viewer('a:{"unfamiliar":[]}\n'),detail,'test'),/Expected one Next product metadata row/);
});
