'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const { buildStudioAssets, groups } = require('../scripts/build-studio-assets.cjs');
const { fixture } = require('./helpers/admin-studio-work-fixture.cjs');
const root = path.resolve(__dirname, '..');
const settle = async () => { for (let i = 0; i < 15; i++) await new Promise(resolve => setImmediate(resolve)); };
async function output(t) {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-assets-'));
  t.after(() => fs.rm(out, { recursive: true, force: true }));
  return out;
}

test('published Studio bundles execute the real authenticated chat in source order', async t => {
  const out = await output(t), manifest = await buildStudioAssets({ root, out });
  const html = await fs.readFile(path.join(out, 'admin-studio.html'), 'utf8');
  const api = fixture(), errors = [], console = new VirtualConsole();
  console.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(html, { url: 'https://www.moleculedept.com/admin-studio.html', runScripts: 'outside-only', virtualConsole: console });
  const { window } = dom;
  window.Headers = Headers; window.TextDecoder = TextDecoder;
  const BrowserAbort = window.AbortController;
  window.AbortController = AbortController;
  window.fetch = api.fetch;
  window.matchMedia = () => ({ matches: true, addEventListener() {} });
  window.HTMLElement.prototype.getClientRects = function () { return this.closest('[hidden]') ? [] : [{}]; };
  t.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); });
  const scripts = [...window.document.querySelectorAll('script[src]')];
  assert.equal(scripts.length, 5);
  assert.equal(new URL(scripts.at(-1).src).pathname, '/admin-studio-journal.js');
  assert.equal(window.document.querySelectorAll('link[rel="stylesheet"]').length, 2);
  assert.ok(window.document.querySelector('link[rel="stylesheet"][href^="/admin-studio-journal.css"]'));
  for (const element of scripts) {
    const name = new URL(element.src).pathname.slice(1);
    const directory = name.startsWith('admin-studio-core.') ? out : root;
    window.eval(await fs.readFile(path.join(directory, name), 'utf8'));
    if (name === 'admin-auth.js') await window.PureAdminAuth.ready();
    if (name === 'admin-experience.js') window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  }
  await settle();
  assert.equal(window.document.getElementById('st-app').hidden, false);
  const prompt = window.document.getElementById('st-input');
  // Local Suite commands must neither reach a model nor replay on connecting.
  const local = { closed: false }, commands = [], notices = () => window.document.getElementById('st-notice').textContent;
  const submit = async text => {
    prompt.value = text;
    prompt.dispatchEvent(new window.Event('input',{bubbles:true}));
    window.document.getElementById('st-composer').dispatchEvent(new window.Event('submit',{cancelable:true,bubbles:true}));
    await settle();
  };
  window.open = url => { assert.equal(url,'http://localhost:8000/intelligence#connect'); return local; };
  await submit('/suite grow');
  assert.match(notices(),/Connect Admin Studio/);
  const port = {postMessage(data) { commands.push(data); }, close() { this.closed=true; }};
  function offer(origin, source,extra={}) {
    const event = new window.Event('message');
    Object.assign(event, {origin, source, ports:[port], data:{type:'offer',protocol:'pure-suite.v1',...extra}});
    window.dispatchEvent(event);
  }
  offer('https://example.org',local);
  offer('http://localhost:8000',{closed:false});
  assert.equal(commands.length,0);
  offer('http://localhost:8000',local);
  assert.deepEqual(commands.map(m=>m.type),['connected']);
  await submit('/suite run a site audit');
  assert.equal(commands.length,2);
  assert.equal(commands[1].action,'audit');
  assert.deepEqual(Object.keys(commands[1]).sort(), ['action','id','type']);
  port.onmessage({data:{type:'result',id:'another',ok:true,message:'wrong receipt'}});
  assert.doesNotMatch(notices(),/wrong receipt/);
  port.onmessage({data:{type:'result',id:commands[1].id,ok:true,message:'Audit #42 started.'}});
  assert.match(notices(),/Audit #42 started/);
  await submit('/suite publish https://example.org');
  assert.equal(commands.length,2);
  await submit('/suite disconnect');
  assert.ok(port.closed);
  assert.equal(api.runs.length,0);
  // Hosted performance runs independently of a Mac, local model or provider chat.
  // Use the window's own abort signals for browser event listeners.
  window.AbortController = BrowserAbort;
  window.HTMLDialogElement.prototype.showModal = function(){this.open=true;};
  window.HTMLDialogElement.prototype.close = function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  await submit('/suite attribution');
  const evidence=window.document.getElementById('brandEvidence');
  assert.equal(evidence.open,true);
  const sources=evidence.querySelector('textarea');
  sources.value='https://otherbrand.com/doc\n\nhttps://www.moleculedept.com/guide?auth=redact\n\nhttps://purelabsresearch.wordpress.com/info';
  evidence.querySelector('input').value='otherbrand.com';
  evidence.querySelector('button.primary').click();
  assert.deepEqual([...evidence.querySelectorAll('.beNum')].map(n=>n.textContent),['3','1','1','1']);
  assert.equal(evidence.querySelectorAll('tbody tr').length,3);
  assert.ok(!evidence.textContent.includes('redact'));
  const pick=evidence.querySelector('select');
  pick.value='collision';pick.dispatchEvent(new window.Event('change'));
  assert.equal(evidence.querySelectorAll('tbody tr').length,1);
  assert.match(evidence.querySelector('tbody').textContent,/otherbrand\.com/);
  const clickEvidence = text => [...evidence.querySelectorAll('button')].find(el=>el.textContent===text).click();
  clickEvidence('Cited domains');
  assert.equal(evidence.querySelectorAll('tbody tr').length,3);
  assert.match(evidence.querySelector('[role=status]').textContent,/3 valid answers/);
  clickEvidence('moleculedept.com');
  assert.match(evidence.querySelector('tbody').textContent,/^2https:\/\/www\.moleculedept\.com\/guide/);
  assert.equal(evidence.querySelectorAll('tbody tr').length,1);
  clickEvidence('← Back to domains · moleculedept.com');
  const byDomain=evidence.querySelector('[aria-label="Filter domains"]');
  byDomain.value='similar';byDomain.dispatchEvent(new window.Event('change'));
  assert.equal(evidence.querySelectorAll('tbody tr').length,1);
  assert.match(evidence.querySelector('tbody').textContent,/otherbrand\.com/);
  sources.value=Array.from({length:53},(_,i)=>'https://source'+i+'.org/').join('\n\n')+'\n\nhttps://www.moleculedept.com/\nbad';
  sources.dispatchEvent(new window.Event('input'));clickEvidence('Review sources');
  assert.deepEqual([...evidence.querySelectorAll('.beNum')].map(n=>n.textContent),['53','0','0','0']);
  clickEvidence('Cited domains');
  assert.equal(evidence.querySelectorAll('tbody tr').length,50);
  clickEvidence('Next');
  assert.equal(evidence.querySelectorAll('tbody tr').length,3);
  const query=evidence.querySelector('[aria-label="Find a source host"]');
  query.value='source1.org';query.dispatchEvent(new window.Event('input'));
  assert.equal(evidence.querySelectorAll('tbody tr').length,1);
  clickEvidence('source1.org');
  assert.match(evidence.querySelector('tbody').textContent,/^2—.*source1\.org/);
  sources.value='<img src=bad>';sources.dispatchEvent(new window.Event('input'));
  assert.equal(evidence.querySelectorAll('tbody tr').length,0);
  evidence.querySelector('button.primary').click();
  assert.equal(evidence.querySelector('img'),null);
  assert.match(evidence.querySelector('[role=status]').textContent,/1 rejected/);
  evidence.close();
  assert.equal(sources.value,'');
  assert.equal(window.document.getElementById('brandEvidence'),null);
  assert.equal(api.runs.length,0);
  let reads = 0, breakdownReads = 0;
  const inspected = [], sitemapRequests = [];
  const home='https://www.moleculedept.com/', study=home+'lab-reports';
  const excluded=home+'research-documentation/sample-identifiers', mismatch=home+'research-tools/unit-converter';
  const normal=home+'research-documentation/measurement-uncertainty', pending=home+'research-library/study-design';
  const rejected=[home+'research-documentation/account',home+'research-tools/private-notes',
    home+'research-glossary/api-token','https://example.org/research-documentation',home+'products/item',
    home+'admin-studio.html',study+'?session=redact',study+'#fragment',home+'research-tools/../account'];
  let pendingSignal;
  window.fetch = async (url,opt={}) => {
    if (new URL(url,window.location.href).pathname==='/sitemap.xml') {
      sitemapRequests.push([url,opt.credentials,opt.redirect]);
      const links=[study,excluded,...rejected,mismatch,study,excluded];
      return new Response('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+
        links.map(link=>'<url><loc>'+link+'</loc></url>').join('')+'</urlset>',{headers:{'Content-Type':'application/xml'}});
    }
    if (new URL(url,window.location.href).searchParams.get('studio') !== 'suite_performance') return api.fetch(url,opt);
    assert.equal(opt.method,'POST');
    if (JSON.parse(opt.body).inspection) {
      const url=JSON.parse(opt.body).inspection;
      assert.deepEqual(JSON.parse(opt.body),{inspection:url});
      inspected.push(url);
      if (url===pending) {
        pendingSignal=opt.signal;
        return new Promise((_,reject)=>opt.signal.addEventListener('abort',()=>reject(opt.signal.reason),{once:true}));
      }
      return Response.json({inspection:{url,site:'sc-domain:moleculedept.com',checked_at:'2026-12-21T00:00:00.000Z',
        verdict:url===excluded?'NEUTRAL':'PASS',coverage_state:url===excluded?'Crawled - currently not indexed':'Indexed',
        page_fetch_state:'SUCCESSFUL',robots_txt_state:'ALLOWED',indexing_state:'INDEXING_ALLOWED',last_crawl_time:null,
        google_canonical:url===mismatch?study:url,user_canonical:url}});
    }
    if (JSON.parse(opt.body).segments===true) {
      assert.deepEqual(JSON.parse(opt.body),{segments:true});
      breakdownReads++;
      const metric={clicks:1,impressions:25,ctr:0.04,position:8};
      const paired={current:metric,previous:null};
      const query='data provenance',root='https://www.moleculedept.com/';
      return Response.json({segments:{site:root,
        current:{start:'2026-11-20',end:'2026-12-17'},previous:{start:'2026-10-23',end:'2026-11-19'},
        days:[{date:'2026-12-17',...metric}],devices:[{device:'MOBILE',...paired}],
        countries:[{country:'CAN',...paired}],
        overlaps:[{query,page:root+'research-tools',...metric},{query,page:root+'research-glossary',...metric},
          {query:'pure',page:root+'faq',...metric},{query,page:root+'private',...metric}]
      }});
    }
    assert.deepEqual(JSON.parse(opt.body),{});
    reads++;
    const metrics = {clicks:2,impressions:10,ctr:0.2,position:4};
    return Response.json({report:{
      current:{start:'2026-11-20',end:'2026-12-17'},previous:{start:'2026-10-23',end:'2026-11-19'},
      gsc:{status:'ok',site:'https://www.moleculedept.com/',current:metrics,previous:null,
        pages:[{page:'https://www.moleculedept.com/research-tools',current:metrics,previous:null}],
        queries:[{query:'data provenance',current:metrics,previous:null}]},
      ga4:{status:'unavailable',reason:'Private analytics sample unavailable.'}
    }});
  };
  await submit('/suite performance');
  const panel = window.document.querySelector('#suitePerformance');
  assert.ok(panel?.open);
  const control = text => [...panel.querySelectorAll('button')].find(b=>b.textContent===text);
  assert.equal(reads,0);
  control('URL Inspection').click();
  assert.equal(inspected.length,0);
  const publicUrl=panel.querySelector('[aria-label="Public Pure URL"]');
  publicUrl.value='https://www.moleculedept.com/account?x=1';
  control('Inspect URL').click();await settle();
  assert.equal(inspected.length,0);
  control('Check five core pages').click();await settle();await settle();
  assert.equal(inspected.length,5);
  assert.equal(new Set(inspected).size,5);
  assert.equal(panel.querySelectorAll('#suiteInspection tbody tr').length,5);
  assert.match(panel.querySelector('#suiteInspection').textContent,/Indexed/);
  assert.equal(control('Export inspection JSON').hidden,false);
  assert.equal(control('Save inspections to paired Mac').hidden,true);
  assert.equal(commands.some(item=>item.type==='google-history-v1'),false);
  // Loading the public sitemap prepares a batch without a Google read.
  const list=panel.querySelector('textarea[aria-label="Research URLs"]');
  const filter=panel.querySelector('select[aria-label="Inspection filter"]');
  const inspectionRows=()=>[...panel.querySelectorAll('#suiteInspection tbody tr')];
  const checkList=async urls=>{
    list.value=urls.join('\n');
    list.dispatchEvent(new window.Event('input',{bubbles:true}));
    control('Check list').click();await settle();await settle();
  };
  assert.deepEqual(sitemapRequests,[]);
  control('Load research sitemap').click();await settle();
  assert.deepEqual(sitemapRequests,[['/sitemap.xml','omit','error']]);
  assert.deepEqual(list.value.trim().split(/\s+/).sort(),[study,excluded,mismatch].sort());
  assert.equal(inspected.length,5);
  // Even a valid first row cannot dispatch if a later row is private, off-site or over the limit.
  for (const bad of rejected) {
    await checkList([normal,bad]);
    assert.equal(inspected.length,5);
  }
  await checkList(Array.from({length:501},(_,i)=>home+'research-tools/example-'+i));
  assert.equal(inspected.length,5);
  await checkList([study,excluded,mismatch,excluded]);
  assert.deepEqual(inspected.slice(5).sort(),[excluded,mismatch].sort());
  assert.equal(inspectionRows().length,7);
  await checkList([excluded,mismatch]);
  assert.equal(inspected.length,7);
  const allValue=filter.value;
  filter.value='attention';filter.dispatchEvent(new window.Event('change'));
  assert.equal(inspectionRows().length,2);
  for(const page of [excluded,mismatch]) assert.ok(inspectionRows().some(r=>r.textContent.includes(page.slice(home.length))));
  filter.value=allValue;filter.dispatchEvent(new window.Event('change'));
  // Abort in the middle. Preserve completed records and never dispatch the tail.
  const tail=home+'research-documentation/research-literacy';
  await checkList([normal,pending,tail]);
  assert.deepEqual(inspected.slice(7),[normal,pending]);
  assert.equal(pendingSignal.aborted,false);
  control('Stop').click();await settle();
  assert.equal(pendingSignal.aborted,true);
  assert.equal(inspected.length,9);
  assert.equal(inspectionRows().length,8);
  assert.ok(inspectionRows().some(r=>r.textContent.includes(normal.slice(home.length))));
  const beforeClear=list.value;
  control('Clear results').click();await settle();
  assert.equal(list.value,beforeClear);
  assert.equal(inspectionRows().length,0);
  assert.equal(control('Export inspection JSON').hidden,true);
  await checkList([study,study]);
  assert.deepEqual(inspected.slice(9),[study]);
  assert.equal(inspectionRows().length,1);
  assert.equal(commands.some(item=>item.type==='google-inspection-v1'),false);
  control('Refresh from Google').click(); await settle();
  assert.equal(reads,1);
  assert.match(panel.textContent,/research-tools/);
  assert.match(panel.textContent,/Private analytics sample unavailable/);
  control('Queries').click();
  assert.match(panel.textContent,/data provenance/);
  assert.equal(control('Export queries CSV').disabled,false);
  control('Close').click();
  assert.equal(window.document.querySelector('#suitePerformance'),null);
  assert.equal(list.value,'');
  assert.equal(publicUrl.value,'');
  assert.equal(inspectionRows().length,0);
  assert.equal(api.runs.length,0);
  assert.equal(commands.filter(item=>item.type==='command').length,1);
  assert.equal(reads,1);
  await submit('/suite connect');
  port.closed=false;
  offer('http://localhost:8000',local,{actions:['paired_google','references','status'],features:['google-history-v1','google-inspection-v1']});
  await submit('/suite reports');
  assert.match(notices(),/Available on this Mac .2./);
  assert.match(notices(),/Google history/);
  assert.doesNotMatch(notices(),/Source history/);
  const beforeUnsupported = commands.length;
  await submit('/suite Source history');
  assert.match(notices(),/requires an updated local dashboard/);
  assert.equal(commands.length,beforeUnsupported);
  await submit('/suite performance');
  const p=window.document.querySelector('#suitePerformance');
  const press = text=>[...p.querySelectorAll('button')].find(b=>b.textContent===text).click();
  press('Refresh from Google');await settle();
  assert.equal(reads,2);
  assert.equal(breakdownReads,0);
  press('Search breakdown');await settle();
  assert.equal(breakdownReads,1);
  const extra=p.querySelector('#suiteSearchBreakdown');
  assert.equal(extra.querySelectorAll('table[aria-label="Page overlap"] tbody tr').length,2);
  assert.match(extra.textContent,/MOBILE/);
  assert.match(extra.textContent,/CAN/);
  assert.doesNotMatch(extra.textContent,/com\/(?:faq|private)/);
  const selector=extra.querySelector('select[aria-label="Daily metric"]');
  selector.value='ctr';
  selector.dispatchEvent(new window.Event('change'));
  assert.match(extra.querySelector('.readouts').textContent,/4%/);
  const slider=extra.querySelector('input[type="range"]');
  slider.value='20';
  slider.dispatchEvent(new window.Event('input'));
  assert.doesNotMatch(extra.querySelector('.readouts').textContent,/4%/);
  press('Hide');
  assert.equal(extra.textContent,'');
  press('Search breakdown');await settle();
  assert.equal(breakdownReads,2);
  assert.equal(commands.some(item=>item.type==='google-history-v1'),false);
  const daily=p.querySelector('input[type="checkbox"]');
  assert.ok(!daily.checked);
  daily.click();assert.ok(daily.checked);
  press('Save to paired Mac');press('Save to paired Mac');
  const transfer=commands.at(-1);
  assert.equal(transfer.type,'google-history-v1');
  assert.equal(transfer.report.gsc.current.clicks,2);
  assert.doesNotMatch(JSON.stringify(transfer),/MOBILE|research-glossary|segments/);
  assert.deepEqual(Object.keys(transfer).sort(),['id','report','type']);
  assert.equal(commands.filter(item=>item.type==='google-history-v1').length,1);
  port.onmessage({data:{type:'result',id:transfer.id,ok:true,message:'Google history saved.'}});
  await settle();
  assert.match(p.textContent,/Google history saved/);
  assert.equal(commands.some(msg=>msg.type==='google-inspection-v1'),false);
  press('URL Inspection');press('Inspect URL');await settle();
  const inspectSave=[...p.querySelectorAll('button')].find(b=>b.textContent==='Save inspections to paired Mac');
  assert.equal(inspectSave.hidden,false);
  inspectSave.click();inspectSave.click();
  const checks=commands.at(-1);
  assert.equal(checks.type,'google-inspection-v1');
  assert.deepEqual(Object.keys(checks.report),['inspections']);
  assert.equal(checks.report.inspections.length,1);
  assert.equal(commands.filter(msg=>msg.type==='google-inspection-v1').length,1);
  port.onmessage({data:{type:'result',id:checks.id,ok:true,message:'Inspection saved.'}});
  await settle();
  assert.match(p.textContent,/Inspection saved/);
  press('Close');
  assert.equal(daily.checked,false);
  await submit('/suite disconnect');
  assert.equal(api.runs.length,0);
  // Check both command keys and visible report titles on a compatible Mac.
  const additions = {
    lab: 'Performance lab', portfolio_watch: 'Source history',
    model_panel: 'Model comparison', inbox: 'Report inbox'
  };
  await submit('/suite reports');
  assert.match(notices(),/Report commands.*\(54\)/);
  await submit('/suite connect');
  port.closed=false;
  offer('http://localhost:8000',local,{actions:[...Object.keys(additions),'unknown_report']});
  await submit('/suite reports');
  assert.match(notices(),/Available on this Mac \(4\)/);
  const listing = notices();
  for (const [key,title] of Object.entries(additions)) {
    assert.ok(listing.includes('/suite '+key+' · '+title));
    for (const phrase of [key,title]) {
      const before = commands.length;
      await submit('/suite '+phrase);
      assert.equal(commands.length,before+1);
      const request = commands.at(-1);
      assert.equal(request.type,'command');
      assert.equal(request.action,key);
      assert.deepEqual(Object.keys(request).sort(),['action','id','type']);
      port.onmessage({data:{type:'result',id:request.id,ok:true,message:title+' ready'}});
      assert.ok(notices().includes(title+' ready'));
    }
  }
  await submit('/suite disconnect');
  assert.equal(api.runs.length,0);
  window.fetch=api.fetch;
  window.AbortController=AbortController;
  prompt.value = 'Return a synthetic build verification result.';
  prompt.dispatchEvent(new window.Event('input', { bubbles: true }));
  window.document.getElementById('st-composer').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(api.runs.length, 1);
  assert.equal(api.runs[0].status, 'completed');
  assert.match(window.document.getElementById('st-messages').textContent, /A useful result/);
  assert.deepEqual(errors, []);
  for (const asset of Object.values(manifest.assets)) {
    const bytes = await fs.readFile(path.join(out, asset.file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256);
    assert.ok(asset.gzip_bytes < asset.source_gzip_bytes);
  }
});

test('content changes get a new URL while identical builds keep the cache key', async t => {
  const out = await output(t), first = await buildStudioAssets({ root, out });
  assert.deepEqual(await buildStudioAssets({ root, out }), first);
  // Earlier publish transformations, not a stale source copy, become the bytes
  // actually served by the generated page.
  await fs.writeFile(path.join(out, 'admin-studio-apps.js'), await fs.readFile(path.join(root, 'admin-studio-apps.js'), 'utf8') + '\n/* published transform */\n');
  const changed = await buildStudioAssets({ root, out });
  assert.notEqual(changed.assets.js.file, first.assets.js.file);
  assert.equal(changed.assets.css.file, first.assets.css.file);
  const html = await fs.readFile(path.join(out, 'admin-studio.html'), 'utf8');
  assert.ok(html.includes(changed.assets.js.file));
  assert.ok(!html.includes(first.assets.js.file));
  const config = JSON.parse(await fs.readFile(path.join(root, 'vercel.json'), 'utf8'));
  // Other independently hashed assets can also be immutable. Require Studio's
  // exact rule once, without limiting cache rules for the rest of the site.
  const studioRules = config.headers.filter(rule => rule.source === '/admin-studio-core.:hash([a-f0-9]{16}).:ext(css|js)');
  assert.equal(studioRules.length, 1);
  const studioCache = studioRules[0].headers.filter(header => header.key.toLowerCase() === 'cache-control');
  assert.equal(studioCache.length, 1);
  assert.deepEqual(studioCache[0].value.split(',').map(value => value.trim()), ['public', 'max-age=31536000', 'immutable']);
  const pageRules = config.headers.filter(rule => rule.source === '/admin-studio.html');
  assert.equal(pageRules.length, 1);
  const pageCache = pageRules[0].headers.filter(header => header.key.toLowerCase() === 'cache-control');
  assert.equal(pageCache.length, 1);
  assert.deepEqual(pageCache[0].value.split(',').map(value => value.trim()), ['public', 'max-age=0', 'must-revalidate']);
});

test('bundling preserves published branding, font preloads, metadata and labels across rebuilds', async t => {
  const out = await output(t);
  const source = await fs.readFile(path.join(root, 'admin-studio.html'), 'utf8');
  const branding = '<link rel="preload" href="/assets/fonts/archivo-latin-variable.woff" as="font" crossorigin><link rel="stylesheet" href="/pure-brand.css?v=published"><meta name="published-brand" content="PURE">';
  await fs.writeFile(path.join(out, 'admin-studio.html'), source.replace('</head>', branding + '</head>').replace('Studio access', 'Published Studio access'));
  const first = await buildStudioAssets({ root, out });
  await buildStudioAssets({ root, out });
  const html = await fs.readFile(path.join(out, 'admin-studio.html'), 'utf8');
  assert.ok(html.includes(branding));
  assert.ok(html.includes('Published Studio access'));
  const dom = new JSDOM(html);
  assert.equal(dom.window.document.querySelectorAll('link[rel="stylesheet"]').length, 3);
  assert.ok(html.includes('/admin-studio-journal.css') && html.includes('/admin-studio-journal.js'));
  assert.equal(dom.window.document.querySelectorAll('script[src]').length, 5);
  assert.ok(html.includes(first.assets.css.file));
  assert.ok(html.includes(first.assets.js.file));
  dom.window.close();
});

test('asset assembly refuses a change that would reorder an intervening script', async t => {
  const temporary = await output(t), out = path.join(temporary, 'build');
  const html = await fs.readFile(path.join(root, 'admin-studio.html'), 'utf8');
  await fs.writeFile(path.join(temporary, 'admin-studio.html'), html.replace('<script src="/admin-studio-voice.js', '<script src="/another-module.js" defer></script><script src="/admin-studio-voice.js'));
  for (const name of groups.css) await fs.copyFile(path.join(root, name), path.join(temporary, name));
  await assert.rejects(buildStudioAssets({ root: temporary, out }), /must remain adjacent/);
});
