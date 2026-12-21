'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const api = require('../api/customer-config.js');
const {reports} = require('../data/supplier-coas.json');
const {validReport} = require('../supplier-coas.js');
const files = reports.filter(r=>validReport(r)&&r.document_type!=='images');
const id = files[0].id;
const bytes = Buffer.from('%PDF-1.7\nSample\n%%EOF');
const limit = 4 * 1024 * 1024;

async function call(query='report_file='+id,method='GET') {
  const req={method,url:'/api/customer-config?'+query,headers:{
    cookie:'private-session',authorization:'Bearer private',range:'bytes=2-6'
  }};
  const res={headers:{},setHeader(name,value){this.headers[name]=value},
    status(code){this.code=code;return this},end(body){this.body=body}};
  await api(req,res);
  return res;
}

test('all published PDF IDs fetch their exact supplier URL with no caller headers or redirects',async t=>{
  const fetchMock=t.mock.method(global,'fetch',async()=>new Response(bytes,{
    headers:{'Set-Cookie':'supplier-cookie','Content-Type':'text/plain'}
  }));
  for(const row of files) {
    const {code,body,headers}=await call('report_file='+row.id);
    assert.equal(code,200,row.id);
    assert.deepEqual(body,bytes);
    assert.equal(headers['Content-Type'],'application/octet-stream');
    assert.equal(headers['Content-Disposition'],'attachment; filename="report-'+row.id+'.pdf"');
    assert.equal(headers['Content-Length'],String(bytes.length));
    assert.equal(headers['X-Content-Type-Options'],'nosniff');
    assert.equal(headers['Cross-Origin-Resource-Policy'],'same-origin');
    assert.match(headers['Cache-Control'],/^public, max-age=60, s-maxage=300/);
    assert(!headers['Set-Cookie']);
    const [url,opts]=fetchMock.mock.calls.at(-1).arguments;
    assert.equal(url,row.document_url);
    assert.equal(opts.method,'GET');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.deepEqual(opts.headers,{Accept:'application/pdf'});
    assert(opts.signal instanceof AbortSignal);
  }
  assert.equal(fetchMock.mock.callCount(),files.length);
});

test('wrong method, image record, unknown ID, URL or ambiguous query never reaches a supplier',async t=>{
  const upstream=t.mock.method(global,'fetch',async()=>{throw Error('unexpected fetch')});
  for (const method of ['POST','HEAD','PUT','DELETE','OPTIONS']) {
    const r=await call(undefined,method);
    assert.equal(r.code,405);
    assert.equal(r.headers.Allow,'GET');
  }
  for(const unknown of ['', 'unknown', 'toString', reports.find(r=>r.document_type==='images').id,
    files[0].document_url, 'https://api.purityanalytics.com/verify/coa/unpublished/pdf']) {
    const r=await call('report_file='+encodeURIComponent(unknown));
    assert.equal(r.code,404);
    assert.equal(r.headers['Cache-Control'],'no-store');
    assert.equal(r.body,undefined);
  }
  for(const extra of ['report_file='+id,'url=other','gift_order=sync','customer=someone']) {
    assert.equal((await call('report_file='+id+'&'+extra)).code,400);
  }
  assert.equal(upstream.mock.callCount(),0);
});

test('failures, redirects, partial responses and mislabeled upstream HTML are never exposed',async t=>{
  const upstream=t.mock.method(global,'fetch');
  for(const response of [
    new Response(null,{status:302,headers:{Location:files[1].document_url}}),
    new Response(bytes,{status:206}), new Response(bytes,{status:503}),
    new Response('<html>not a report</html>',{headers:{'Content-Type':'application/pdf'}}),
    new Response(''),new Response(bytes,{headers:{'Content-Length':String(limit+1)}})
  ]) {
    upstream.mock.mockImplementation(async()=>response);
    const r=await call();
    assert.equal(r.code,502);
    assert.equal(r.body,undefined);
    assert.equal(r.headers['Cache-Control'],'no-store');
  }
  upstream.mock.mockImplementation(async()=>{throw new Error('Network unavailable')});
  assert.equal((await call()).code,502);
  upstream.mock.mockImplementation(async()=>{throw new DOMException('Expired','TimeoutError')});
  assert.equal((await call()).code,504);
});

test('decoded stream cap accepts exactly 4 MiB, rejects overflow and handles a split PDF signature',async t=>{
  const upstream=t.mock.method(global,'fetch');
  for (const n of [limit,limit+1]) {
    upstream.mock.mockImplementation(async()=>new Response(new ReadableStream({start(stream){
      stream.enqueue(bytes.subarray(0,2));
      stream.enqueue(bytes.subarray(2));
      stream.enqueue(new Uint8Array(n-bytes.length));
      stream.close();
    }}),{headers:{'Content-Length':'12'}}));
    const r=await call();
    assert.equal(r.code,n===limit?200:502);
    if(n===limit)assert.equal(r.body.length,limit);
    else assert.equal(r.body,undefined);
  }
});
