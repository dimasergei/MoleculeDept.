'use strict';
// Isolated UI regression review. Only the loopback fixture receives requests.
// Model discovery, metadata and inference are simulated in the test page.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { checkAssets, serve, geometry } = require('./studio-performance-review.cjs');
const engine = process.env.PURE_UI_BROWSER || 'chromium';
const output = path.resolve(process.env.PURE_UI_OUTPUT || 'build/studio-layout', engine);

function offlineMac(theme) {
  localStorage.setItem('pure-admin-theme', theme);
  const fixture = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin) return fixture(input, init);
    if (url.origin !== 'http://127.0.0.1:11435') throw Error('Unexpected local request');
    const models = window.PureStudioLocalModels.filter(row => row.id === 'qwen3:0.6b' || row.id.endsWith('HauhauCS-Aggressive:9b'));
    const response = data => new Response(JSON.stringify(data), {headers:{'Content-Type':'application/json'}});
    switch (url.pathname) {
      case '/api/status': return response({cloud:{disabled:true}});
      case '/api/tags': return response({models:models.map(({id,bytes,digest})=>({name:id,model:id,size:bytes,digest}))});
      case '/api/show': return response({model_info:{'general.architecture':'qwen3','qwen3.context_length':32768}});
      case '/api/chat': {
        const request = JSON.parse(init.body);
        if (request.model !== 'qwen3:0.6b') throw Error('Unexpected model request');
        // Make the final answer depend on the tool result reaching Ollama.
        // A missing result must not silently pass as a successful Work turn.
        const writing = request.messages.at(-1).content.includes('product.txt');
        const evidence = request.messages.find(m => m.role === 'system')?.content || '';
        const calculated = /"result":91\b/.test(evidence);
        const created = evidence.includes('"name":"product.txt"') && evidence.includes('"created":true');
        let content = created ? 'I saved product.txt.' : calculated ? 'The product is 91.' : 'You mentioned Toronto.';
        if (request.format) {
          const { type, properties } = request.format;
          if (type !== 'object' || !properties?.action || !properties?.arguments) throw Error('Unexpected planner schema');
          const action = (writing ? created : calculated) ? 'finish' : writing ? 'create_artifact' : 'calculate';
          if (!properties.action.enum.includes(action)) throw Error('Missing Work action: ' + action);
          // Hold this response only until the review has seen the live label.
          // A fixed sleep would race slower browser builds.
          if (action === 'calculate') {
            await new Promise(resolve => { window.resumeCalculation = resolve; });
            delete window.resumeCalculation;
          }
          const args = action === 'finish' ? {} : writing
            ? {name:'product.txt',format:'txt',content:'The product is 91.'}
            : {operation:'product',values:[7,13]};
          content = JSON.stringify({action,arguments:JSON.stringify(args)});
        }
        return response({model:request.model, done:true, message:{role:'assistant',content}});
      }
      default: throw Error('Unexpected model operation');
    }
  };
}
async function review(browser, theme, width) {
  const host = await serve(), errors = [], mobile = width < 700;
  const context = await browser.newContext({ viewport:{width,height:mobile?844:736}, colorScheme:theme, hasTouch:mobile,
    deviceScaleFactor:1, serviceWorkers:'block', ignoreHTTPSErrors:process.env.PURE_UI_HTTP2 === '1' });
  try {
    await context.addInitScript(offlineMac, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const el = id => page.locator('#st-' + id);
    const click = name => page.getByRole('button', {name,exact:true}).click();
    const shot = async file => {
      await page.evaluate(async () => Promise.allSettled(document.getAnimations()
        .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished)));
      assert.ok(await page.evaluate(()=>document.body.scrollWidth <= innerWidth + 1));
      await page.screenshot({path:path.join(output,theme+'-'+width+'-'+file+'.png')});
    };
    page.on('request', r => { if (new URL(r.url()).origin !== host.origin) errors.push('Unexpected outgoing request'); });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type()==='error') errors.push(message.text()); });
    await page.goto(host.origin + '/admin-studio.html');
    await el('mode').waitFor();
    await el('connection').waitFor({state:'hidden'});
    const initial = await geometry(page,theme,'new chat');
    assert.ok(initial.composer.height <= 56);
    assert.equal(await el('conversation').locator('.st-local-settings,.st-composer-meta').count(),0);
    await shot('empty');
    const plugins = async () => {
      await page.locator('#st-workspace-links [data-st-workspace=connections]').click();
      await el('workspace-tab-connections').waitFor();
      assert.equal(await el('workspace-tab-connections').textContent(),'Plugins');
      await shot('plugins');
      await click('Browse plugins');
      const filter = page.getByLabel('Search plugins');
      await filter.fill('Canada Post');
      const add = page.getByRole('button',{name:'Add Canada Post',exact:true});
      await add.waitFor();
      if (mobile) assert.ok((await add.boundingBox()).height >= 44);
      assert.equal(await page.getByLabel('Plugin category').locator('option').count(),15);
      await filter.fill('');
      await shot('catalog');
      assert.ok(!host.api.calls.some(c=>c.action?.startsWith('connection_') || c.action==='settings_save'));
      await page.keyboard.press('Escape');
    };
    if (mobile) {
      await el('history-open').click();
      await shot('sidebar');
      await plugins();
      await el('input').fill('A long multiline draft. '.repeat(20));
      assert.ok((await el('composer').boundingBox()).height > initial.composer.height);
      await el('input').fill('');
      assert.equal((await el('composer').boundingBox()).height, initial.composer.height);
    } else {
      await el('rail-toggle').click();
      await shot('expanded');
      await plugins();
      await el('workspace-open').click();
      await click('Local models');
      await page.locator('.st-local .st-model-option').first().waitFor();
      const setup = page.getByRole('link',{name:'Set up Ollama on this Mac'});
      for (const hovered of [false,true]) {
        if (hovered) await setup.hover();
        const contrast = await setup.evaluate(button => {
          const luminance = color => color.match(/\d+/g).slice(0,3).reduce((total,component,i) => {
            const c = Number(component)/255;
            return total + [0.2126,0.7152,0.0722][i]*(c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
          },0);
          const style = getComputedStyle(button), fg = luminance(style.color), bg = luminance(style.backgroundColor);
          return (Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05);
        });
        assert.ok(contrast>=4.5,'Mac setup contrast '+contrast);
      }
      await shot('on-this-mac');
      await page.keyboard.press('Escape');
      await el('model-open').click(); await el('model-picker-open').click();
      await page.getByLabel('Filter models').selectOption('local');
      await page.locator('[data-local-model]').first().waitFor();
      assert.equal(await page.locator('[data-local-model]').count(),2);
      await shot('models');
      await page.locator('[data-local-model="qwen3:0.6b"]').click();
      await el('input').fill('I just mentioned Toronto. What city did I just mention?');
      await el('send').click();
      await el('messages').getByText('You mentioned Toronto.',{exact:true}).waitFor();
      await el('model-open').waitFor();
      await page.waitForFunction(()=>!document.querySelector('#st-model-open').disabled);
      await shot('active-local');
      assert.equal(host.api.threads[0].messages.length,2);
      const completed = el('messages').locator('.st-local-activity[data-state="completed"]');
      assert.equal(await completed.count(),0,'Ordinary Chat should have no completed Work activity.');
      assert.ok(!host.api.calls.some(c=>['local_search','run_start','chat'].includes(c.action)));
      await el('workspace-open').click(); await click('Memory and context');
      await el('dialog').getByLabel('Context window').waitFor();
      await shot('memory');
      await page.keyboard.press('Escape');
      await page.reload();
      await el('messages').getByText('You mentioned Toronto.',{exact:true}).waitFor();
      assert.match(await el('model-open').getAttribute('title'),/Local on your Mac/);
      assert.equal(await el('conversation').locator('.st-local-settings').count(),0);
      const chat = el('mode').locator('[data-mode="chat"]'), work = el('mode').locator('[data-mode="work"]');
      const originalId = host.api.threads[0].id;
      assert.equal(await chat.getAttribute('aria-pressed'),'true');
      await work.click();
      assert.equal(await work.getAttribute('aria-pressed'),'true');
      assert.match(await el('model-open').getAttribute('title'),/Local on your Mac/);
      await el('input').fill('Use the calculator to multiply 7 by 13.');
      await el('send').click();
      await page.waitForFunction(()=>typeof window.resumeCalculation==='function');
      const running = el('messages').locator('.st-local-activity[data-state="running"] .st-activity-label');
      await running.waitFor();
      assert.match(await running.innerText(),/Thinking|Calculator|Calculating|Writing/i);
      await shot('local-work-running');
      await page.evaluate(()=>window.resumeCalculation());
      await el('messages').getByText('The product is 91.',{exact:true}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('#st-model-open').disabled);
      assert.equal(await running.count(),0);
      const toggle = completed.locator('summary'), calculator = completed.getByText(/Calculator/);
      await toggle.waitFor();
      assert.match(await toggle.innerText(),/Worked for \S+/);
      assert.ok(await toggle.evaluate(summary => {
        const range = document.createRange();
        range.selectNodeContents(summary);
        const lines = Array.from(range.getClientRects()).filter(rect=>rect.width && rect.height);
        return lines.length > 0 && Math.max(...lines.map(r=>r.top)) < Math.min(...lines.map(r=>r.bottom));
      }), 'The collapsed activity indicator should fit on one line.');
      assert.equal(await calculator.isVisible(),false);
      await toggle.click();
      await calculator.waitFor();
      await shot('local-work-expanded');
      await toggle.click();
      await calculator.waitFor({state:'hidden'});
      assert.equal(host.api.calls.filter(c=>c.action==='local_work').length,1);
      assert.equal(host.api.calls.filter(c=>c.action==='local_save').length,2);
      assert.ok(!host.api.calls.some(c=>['run_start','chat','local_search'].includes(c.action)));
      assert.equal(host.api.threads.length,1);
      assert.equal(host.api.threads[0].id,originalId);
      assert.equal(host.api.threads[0].model,'local/qwen3:0.6b');
      const calculation = host.api.threads[0].messages.at(-1);
      assert.deepEqual(calculation.tools,['calculate']);
      assert.ok(Number.isSafeInteger(calculation.elapsed_ms) && calculation.elapsed_ms > 0);
      assert.deepEqual(host.api.threads[0].messages.filter(m=>m.role==='assistant').map(m=>m.content),
        ['You mentioned Toronto.', 'The product is 91.']);
      await shot('local-work');
      // A requested Studio file is created directly in this conversation.
      // No approval click, provider run or live file storage is involved.
      await el('input').fill('Create a downloadable text file named product.txt containing "The product is 91."');
      await el('send').click();
      await el('messages').getByText('I saved product.txt.',{exact:true}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('#st-model-open').disabled);
      await el('artifacts').getByText('product.txt',{exact:true}).waitFor();
      assert.equal(await el('dialog').isVisible(),false);
      assert.equal(await page.locator('.st-run-confirmation').count(),0);
      const steps = host.api.calls.filter(c=>c.action==='local_work').map(c=>c.body);
      assert.deepEqual(steps.map(step=>step.tool),['calculate','create_artifact']);
      for (const step of steps) {
        assert.match(step.task_id,/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i);
        assert.ok(Number.isSafeInteger(step.step) && step.step >= 1 && step.step <= 32);
        assert.ok(!step.external);
        assert.equal(step.thread_id,originalId);
      }
      assert.notEqual(steps[0].task_id,steps[1].task_id);
      assert.deepEqual(steps[1].args,{name:'product.txt',format:'txt',content:'The product is 91.'});
      assert.equal(host.api.files.length,1);
      const [artifact] = host.api.files;
      assert.equal(artifact.thread_id,originalId);
      const row = el('artifacts').locator('[data-file-id="'+artifact.id+'"]');
      assert.ok(await row.getByRole('button',{name:'Download',exact:true}).isVisible());
      assert.equal(host.api.calls.filter(c=>c.action==='local_save').length,3);
      assert.equal(host.api.threads.length,1);
      assert.deepEqual(host.api.threads[0].messages.at(-1).tools,['create_artifact']);
      assert.equal(host.api.threads[0].messages.at(-1).content,'I saved product.txt.');
      assert.ok(!host.api.calls.some(c=>['run_start','run_approve','chat','local_search','upload_init'].includes(c.action)));
      await shot('local-work-file');
      await chat.click();
      assert.equal(await chat.getAttribute('aria-pressed'),'true');
      assert.equal(await work.getAttribute('aria-pressed'),'false');
      assert.match(await el('model-open').getAttribute('title'),/Local on your Mac/);
      await el('messages').getByText('The product is 91.',{exact:true}).waitFor();
      await el('messages').getByText('I saved product.txt.',{exact:true}).waitFor();
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(host.failures,[]);
    console.log(engine,theme,width,'passed');
  } finally { await context.close(); await host.close(); }
}
async function main() {
  await checkAssets(); await fs.mkdir(output,{recursive:true});
  const browser = await require('playwright')[engine].launch({headless:true,...(engine==='chromium' && process.env.PURE_CHROME_PATH ? {executablePath:process.env.PURE_CHROME_PATH}:{})});
  try { for(const theme of ['dark','light']) for(const width of [1440,390]) await review(browser,theme,width); }
  finally { await browser.close(); }
}
main().catch(error=>{ console.error(error.stack); process.exitCode=1; });
