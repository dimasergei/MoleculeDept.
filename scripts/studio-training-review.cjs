'use strict';
const assert=require('node:assert/strict');
const flow=require('../tests/helpers/studio-data-flow.cjs');
const real=!!process.env.STUDIO_TABULAR_IMAGE;
function setup(){
  return {config:flow.setup(real,'tabular'),options:real?{}:{engines:{container:flow.container}},
    source:flow.table,mime:'application/json'};
}
async function review({width,page,host,f,dialog,shot,close,engine,source,stats}){
  await page.locator('#st-add-open').click();
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-attach-open').click()]);
  await picker.setFiles({name:'observations.csv',mimeType:'text/csv',buffer:source});
  await page.locator('#st-attachments').getByText('Ready',{exact:false}).waitFor();
  assert.equal(stats().uploaded,1);
  await page.locator('#st-input').fill(flow.training);
  await page.locator('#st-send').click();
  const approve=page.getByRole('button',{name:'Approve workflow',exact:true});
  await approve.waitFor();
  assert.ok(await approve.isDisabled());
  const cards=page.locator('.st-specialist-review');
  assert.deepEqual(await cards.locator('summary').allTextContents(),[
    'Step 1 · Table processing','Step 2 · Training','Step 3 · Prediction']);
  for(const [i,note] of ['Uses observations.csv','Read the verified CSV table from step 1.',
    'Read the verified fitted model from step 2.'].entries()){
    const card=cards.nth(i);
    await card.locator('summary').click();
    await card.getByText(note,{exact:false}).waitFor();
    if(i===1)await shot('review');
    await card.locator('summary').click();
  }
  const start=host.api.calls.find(c=>c.action==='run_start').body;
  assert.equal(start.message.attachment_ids.length,1);
  assert.equal(start.routing.model_id,'studio-compute/local');
  assert.equal(start.routing.allow_paid,false);
  assert.deepEqual(start.enabled_connection_ids,[]);
  assert.equal(await f.worker.poll(),null);
  const permission=page.getByRole('checkbox',{name:/I have the rights to train the models in this workflow/});
  await permission.check();
  assert.ok(await approve.isEnabled());
  await permission.uncheck();
  assert.ok(await approve.isDisabled());
  await permission.check();
  await shot('approval');
  await Promise.all([page.waitForResponse(r=>r.url().includes('studio=run_continue')),approve.click()]);
  const receipts=[];
  for(const [index,id] of ['rows','ridge-v1','predict-v1'].entries()){
    const status=page.locator('.st-activity-label').filter({hasText:index+' of 3 done · Queued'});
    await status.waitFor({timeout:30000});
    const queued=(await f.store.computeOverview()).jobs.filter(j=>j.state==='queued');
    assert.equal(queued.length,1);
    const [job]=queued;
    assert.equal(job.route.profile,id);
    assert.equal(job.route.input.id,index?receipts[index-1].artifact_ids[0]:start.message.attachment_ids[0]);
    if(index===1)await shot('training');
    const answer=await f.worker.poll();
    assert.equal(answer.state,'completed',JSON.stringify(answer));
    receipts.push((await f.store.computeOverview()).jobs.find(j=>j.id===job.id));
  }
  const [,,predict]=receipts;
  const artifact=n=>page.locator('#st-artifacts [data-file-id="'+receipts[n].artifact_ids[0]+'"]');
  await artifact(2).waitFor({timeout:30000});
  assert.equal(stats().fetched,0);
  for(const [n,label] of ['Table · CSV','Regression model · JSON','Predictions · JSON'].entries())
    assert.equal(await artifact(n).locator('strong').first().textContent(),label);
  const {run}=await f.store.getRun({runId:predict.run_id});
  assert.equal(run.status,'completed');
  assert.equal(run.model_calls,0);
  assert.equal(run.spent_usd,0);
  assert.equal(run.tool_calls,1);
  for(const index of [2,1]){
    const id=receipts[index].artifact_ids[0];
    const file=await f.store.computeFile(predict.run_id,id);
    assert.equal(file.mime,'application/json');
    await artifact(index).getByRole('button',{name:'Preview',exact:true}).click();
    const body=dialog.getByRole('table').locator('tbody');
    await body.waitFor();
    assert.equal(stats().checksum,file.sha256);
    if(index===2){
      const values=await body.locator('td:last-child').allTextContents();
      assert.equal(values.length,2);
      for(const [i,y] of [7,39].entries())assert.ok(Math.abs(Number(values[i])-y)<.08);
      await shot('predictions');
    }else{
      assert.match(await dialog.innerText(),/Target Price · 40 training rows · 9 test rows/);
      assert.match(await dialog.innerText(),/RMSE /);
      assert.equal(await body.locator('td').first().textContent(),'Size');
      await shot('evaluation');
    }
    await close();
  }
  assert.equal(stats().fetched,2);
  assert.equal(await f.worker.poll(),null);
  console.log(engine,width,real?'CPU PyTorch':'synthetic fit','CSV → evaluation → predictions, consent, file links and previews passed',
    receipts.map(j=>j.metrics.runtime_ms));
}
module.exports={setup,review};
