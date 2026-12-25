'use strict';
// Isolated fixtures. No account, remote browser, real microphone or provider.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {serve,checkAssets}=require('./studio-performance-review.cjs');
const {voice}=require('../lib/studio-compute/service-usage');
const engine=process.env.PURE_UI_BROWSER||'chromium';
const out=path.resolve(process.env.PURE_UI_OUTPUT||'build/studio-speech',engine);

async function review(browser,width) {
  const host=await serve(),errors=[],calls=[],original=host.api.fetch;
  host.api.fetch=async(url,options)=>{
    const action=new URL(url).searchParams.get('studio');
    assert.notEqual(action,'voice_speech','A price review cannot send a passage.');
    const res=await original(url,options);
    if(action!=='status')return res;
    const status=await res.json();
    status.capabilities.voice={state:'ready',provider:'Venice AI',pricing:voice};
    return Response.json(status);
  };
  const context=await browser.newContext({viewport:{width,height:width<600?690:900},isMobile:width<600,
    hasTouch:width<600,ignoreHTTPSErrors:process.env.PURE_UI_HTTP2==='1',serviceWorkers:'block',colorScheme:width===320?'light':'dark'});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==host.origin){errors.push('external origin');return route.abort();}
    calls.push(url.searchParams.get('studio'));
    return route.continue();
  });
  await page.addInitScript(()=>{
    window.SpeechRecognition=class{start(){throw Error('Unexpected microphone request');}};
    window.localStorage.setItem('pure-studio-read-aloud','true');
  });
  const dialog=page.locator('#st-dialog');
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const check=async name=>{
    await button('Approve voice').scrollIntoViewIfNeeded();
    assert.equal(await dialog.getByText('Venice receives',{exact:false}).isVisible(),true);
    const widths=await dialog.evaluate(el=>[el,el.querySelector('#st-dialog-content')].map(s=>[s.clientWidth,s.scrollWidth]));
    for(const [w,total] of widths)assert.ok(w>0&&total<=w+1,name+' overflows '+JSON.stringify(widths));
    await page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  };
  try{
    await page.goto(host.origin+'/admin-studio.html');
    await page.locator('#st-voice-conversation').click();
    await check('review');
    await button('Cancel').click();
    await page.locator('#st-voice-open').click();
    const draft=dialog.getByLabel('Transcript',{exact:true});
    await draft.fill('Keep this unsent draft.');
    const option=dialog.getByLabel('Read completed replies aloud',{exact:true});
    assert.equal(await option.isChecked(),false);
    await option.click();
    await check('dictation');
    await button('Cancel').click();
    assert.equal(await draft.inputValue(),'Keep this unsent draft.');
    assert.equal(await option.isChecked(),false);
    await option.click();
    const limit=dialog.getByLabel('Voice spending limit (USD)');
    await limit.fill('0.01');await button('Approve voice').click();
    assert.equal(await limit.isVisible(),true);
    await limit.fill('0.50');await button('Approve voice').click();
    assert.equal(await option.isChecked(),true);
    assert.equal(await draft.inputValue(),'Keep this unsent draft.');
    await option.uncheck();
    await button('Use transcript').click();
    assert.equal(await page.locator('#st-input').inputValue(),'Keep this unsent draft.');
    assert.deepEqual(errors,[]);assert.deepEqual(host.failures,[]);
    for(const action of ['voice_speech','run_start','chat'])assert.equal(calls.includes(action),false);
    console.log(engine,width,'voice price, consent, preserved transcript and no dispatch passed');
  }catch(error){
    await page.screenshot({path:path.join(out,width+'-failure.png')}).catch(()=>{});
    console.error(errors,host.failures.map(x=>x.message));
    throw error;
  }finally{await context.close();await host.close();}
}
async function main(){
  await checkAssets();await fs.mkdir(out,{recursive:true});
  assert.ok(['chromium','webkit'].includes(engine));
  const browser=await require('playwright')[engine].launch({headless:true,...(engine==='chromium'&&process.env.PURE_CHROME_PATH?{executablePath:process.env.PURE_CHROME_PATH}:{})});
  try{for(const width of [320,390,1280])await review(browser,width);}finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
