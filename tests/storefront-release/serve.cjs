'use strict';

// node tests/storefront-release/serve.cjs /path/to/compiled-checkout 43911
// Offline simulation of the storefront routes used by the release tests.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const {randomBytes} = require('node:crypto');
const {match} = require('path-to-regexp');

const root = fs.realpathSync(process.argv[2] || '.');
const port = Number(process.argv[3] || 43911);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Expected a port between 1 and 65535.');
const origin = 'http://127.0.0.1:' + port;
const build = fs.realpathSync(path.join(root, 'public-build'));
const load = file => require(path.join(root, file));
const config = load('vercel.json');
const rules = rows => rows.map(row => ({...row, match:match(row.source, {strict:true, sensitive:true})}));
const headers = rules(config.headers);
const redirects = rules(config.redirects);
const rewrites = rules(config.rewrites);
const products = new Set(load('lib/catalog.json').map(p => p.id));
const commonHeaders = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'};
const mime = {
  html:'text/html; charset=utf-8', txt:'text/plain; charset=utf-8', csv:'text/csv', xml:'application/xml',
  json:'application/json', js:'application/javascript; charset=utf-8', css:'text/css; charset=utf-8',
  woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', jpg:'image/jpeg', jpeg:'image/jpeg',
  png:'image/png', svg:'image/svg+xml', webp:'image/webp', ico:'image/x-icon', mp4:'video/mp4',
  pdf:'application/pdf', avif:'image/avif', webmanifest:'application/manifest+json'
};
const representations = new Map();
// The actual cart handler signs its estimate with a disposable local-only key.
// These URLs are never contacted and no payment/order handler is mounted.
const env = {
  ...require('../helpers/fake-stripe.cjs').stripeEnv, SITE_URL:origin, CHECKOUT_RATE_LIMIT_SECRET:randomBytes(32).toString('hex'),
  STRIPE_CURRENCIES:'USD,CAD'
};
const card = {id:'00000000-0000-4000-8000-000000000001', kind:'hosted_link', currency:'USD',
  native_provider:'pure_gateway', sale_scope:'goods', label:'Fixture card', active:true, countries:['CA','US'], version:1, display_order:10};
const tables = {
  commerce_payment_methods:[card], commerce_delivery_options:load('lib/delivery-options').defaults,
  commerce_second_unit_variants:[], commerce_gateway_accounts:[{method_id:card.id, provider:'pure_gateway',
    mode:'live', countries:card.countries, account_tag:load('lib/gateway-config').configuration('pure_gateway',env).account_tag}]
};
const db = {from(table) {
  if (!Object.hasOwn(tables, table)) throw Error('Unavailable fixture table');
  return {select(){return this;}, order(){return this;}, then(resolve,reject){return Promise.resolve({data:tables[table]}).then(resolve,reject);}};
}};
const checkout = load('lib/direct-checkout');
const emptyReview = {count:0, rating:null, distribution:[0,0,0,0,0]};
const anonymousKey = 'local-test-key-with-no-authority';

function applicable(rule, url) {
  const test = clause => {
    if (clause.type === 'host') return clause.value === 'getpurelabs.com';
    if (clause.type !== 'query') throw Error('Unsupported release routing condition: ' + clause.type);
    return url.searchParams.has(clause.key) && (!clause.value || new RegExp('^(?:' + clause.value + ')$').test(url.searchParams.get(clause.key)));
  };
  return (rule.has || []).every(test) && !(rule.missing || []).some(test);
}

function destination(rule, params, url) {
  const output = rule.destination.replace(/:([a-zA-Z_]\w*)[*+?]?/g, (token,key) =>
    Object.hasOwn(params,key) ? [params[key]].flat().join('/') : token);
  const target = new URL(output, origin);
  if (![origin, 'https://getpurelabs.com'].includes(target.origin)) throw Error('External route destination');
  for (const [key,value] of url.searchParams) if (!target.searchParams.has(key)) target.searchParams.append(key,value);
  return target;
}

function diskFile(pathname) {
  const absolute = path.resolve(build, '.' + decodeURIComponent(pathname));
  if (absolute !== build && !absolute.startsWith(build + path.sep)) return null;
  let real;
  try {
    real = fs.realpathSync(absolute);
    if (fs.statSync(real).isDirectory()) real = fs.realpathSync(path.join(real,'index.html'));
    if (real.startsWith(build + path.sep) && fs.statSync(real).isFile()) return real;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
  }
  return null;
}

function serveFile(req,res,filename) {
  if (!filename) {
    res.statusCode = 404;
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    filename = diskFile('/404.html');
    if (!filename) return res.end();
  }
  const type = mime[path.extname(filename).slice(1).toLowerCase()] || 'application/octet-stream';
  res.setHeader('Content-Type',type);
  if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control','public, max-age=0, must-revalidate');
  const compressible = /^(?:text\/|application\/(?:javascript|json|xml)|image\/svg)/.test(type);
  const accepted = (req.headers['accept-encoding'] || '').split(',').map(s => s.trim().toLowerCase());
  const encoding = compressible && ['br','gzip'].find(value => accepted.includes(value));
  if (compressible) res.setHeader('Vary','Accept-Encoding');
  if (encoding) {
    const key = filename + '|' + encoding;
    if (!representations.has(key)) {
      const bytes = fs.readFileSync(filename);
      const encoded = encoding === 'gzip' ? zlib.gzipSync(bytes)
        : zlib.brotliCompressSync(bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4}});
      representations.set(key,encoded);
    }
    const bytes = representations.get(key);
    res.setHeader('Content-Encoding',encoding);
    res.setHeader('Content-Length',bytes.length);
    return res.end(req.method === 'HEAD' ? undefined : bytes);
  }
  res.setHeader('Content-Length',fs.statSync(filename).size);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filename).on('error',() => res.destroy()).pipe(res);
}

async function publicApi(req,res,params) {
  for (const [key,value] of Object.entries(commonHeaders)) res.setHeader(key,value);
  // The response emulates HEAD by running the same GET handler without sending its body.
  req.method = 'GET';
  if (params.size === 0) return res.json({supabaseUrl:origin + '/offline-auth', anonKey:anonymousKey});
  if (params.get('checkout') === 'public') return checkout.handle(req,res,params,{db,env});
  if (['shop','coas'].includes(params.get('catalog_view'))) return load('lib/public-catalog-view.cjs').handle(req,res,params);
  if (params.get('display_locale') === 'country') return load('lib/display-locale').handle(req,res,params);
  if (params.get('display_locale') === 'rates') return res.json(load('lib/display-fx').unavailable());
  if (['prompt','exit'].includes(params.get('age_gate'))) return load('lib/age-consent').handle(req,res,params);
  switch (params.get('reviews')) {
    case 'summary': return res.json({count:0,rating:null});
    case 'product':
      if (products.has(params.get('id'))) return res.json({...emptyReview,reviews:[]});
      break;
    case 'products': {
      const ids = (params.get('ids') || '').split(',');
      if (ids.length <= 50 && ids.every(id => products.has(id))) return res.json(Object.fromEntries(ids.map(id => [id,emptyReview])));
      break;
    }
  }
  if (params.get('gift_order') === 'availability') return res.json({available:false});
  if (params.get('repeat_orders') === 'status') return res.json({available:false});
  if (params.has('spin_save')) return res.json({active:false});
  if (['active','window'].includes(params.get('campaign'))) return res.json({ends_at:null,scope:null,eligible_variants:[],second_unit:null});
  if (params.get('dispatch') === 'cutoff') return res.json({cutoff:null});
  return res.status(404).end();
}

async function serve(req,res) {
  const head = req.method === 'HEAD';
  res.status = value => {res.statusCode = value; return res;};
  res.json = data => {res.setHeader('Content-Type','application/json');return res.end(head ? undefined : JSON.stringify(data));};
  res.send = data => res.end(head ? undefined : data);
  if (!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)) return res.status(403).end();
  if (!req.url.startsWith('/') || new URL(req.url,origin).origin !== origin) return res.status(400).end();
  const url = new URL(req.url,origin);
  if (req.method === 'POST') {
    if (url.pathname !== '/api/customer-config' || url.search !== '?checkout=cart') return res.status(405).end();
    if (req.headers.origin !== origin || !/^application\/json\b/i.test(req.headers['content-type'] || '')) return res.status(403).end();
    let length=0;
    const chunks=[];
    for await (const chunk of req) {
      length+=chunk.length;
      if (length>65536) return res.status(413).end();
      chunks.push(chunk);
    }
    try {req.body=JSON.parse(Buffer.concat(chunks));} catch {return res.status(400).end();}
    return checkout.cartPreview(req,res,db,env,{});
  }
  if (!['GET','HEAD'].includes(req.method)) return res.status(405).end();
  for (const row of headers) {
    if (row.match(url.pathname) && applicable(row,url)) {
      for (const {key,value} of row.headers) res.setHeader(key,value);
    }
  }
  for (const row of redirects) {
    const found = row.match(url.pathname);
    if (!found || !applicable(row,url)) continue;
    const dest = destination(row,found.params,url);
    res.setHeader('Location',dest.pathname + dest.search + dest.hash);
    return res.status(row.statusCode || (row.permanent ? 308 : 307)).end();
  }
  let served = url;
  if (!fs.statSync(path.resolve(build,'.'+decodeURIComponent(url.pathname)),{throwIfNoEntry:false})?.isFile()) {
    for (const row of rewrites) {
      const found = row.match(url.pathname);
      if (found && applicable(row,url)) {served = destination(row,found.params,url);break;}
    }
  }
  if (served.pathname === '/api/customer-config') return publicApi(req,res,served.searchParams);
  if (served.pathname.startsWith('/api/')) return res.status(404).end();
  return serveFile(req,res,diskFile(served.pathname));
}

// Defense against an accidental network fallback in an application handler.
globalThis.fetch = async () => { throw Error('Offline storefront fixture'); };
http.createServer((req,res) => serve(req,res).catch(error => {
  if (res.headersSent) return res.destroy();
  res.statusCode = Number.isInteger(error.status) ? error.status : 500;
  res.end('Fixture request unavailable');
})).listen(port,'127.0.0.1',() => console.log('Offline release fixture listening on ' + origin));
