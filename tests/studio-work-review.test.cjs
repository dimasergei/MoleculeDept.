'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {existsSync}=require('node:fs');
const path=require('node:path');
const {plan}=require('../scripts/studio-work-review.cjs');

test('offline Work reviews select fixed scripts, isolate artifacts and never inherit real provider test flags',()=>{
  const source={PATH:'/fixture/path',NODE_PATH:'/fixture/node',HOME:'/fixture/home',LANG:'en_US.UTF-8',
    RUNPOD_API_KEY:'blocked',STUDIO_COMPUTE_WORKERS:'blocked',STUDIO_TEST_OLLAMA_DIGEST:'blocked',
    STUDIO_MEDIA_IMAGE:'blocked',STUDIO_CREATIVE_IMAGE:'blocked',STUDIO_CREATIVE_SD_SAMPLE:'blocked',
    STUDIO_ROWS_IMAGE:'blocked',STUDIO_TABULAR_IMAGE:'blocked',STUDIO_MESH_IMAGE:'blocked',
    DATABASE_URL:'blocked',DOCKER_HOST:'blocked',NODE_OPTIONS:'blocked',PURE_UI_RESEARCH:'blocked',
    PURE_UI_BROWSER:'blocked',PURE_UI_OUTPUT:'blocked',PURE_UI_INLINE_IMAGES:'blocked'};
  for(const browser of ['chromium','webkit']){
    const core=plan(browser,'screens','public-build',false,source);
    const full=plan(browser,'screens','public-build',true,source);
    assert.deepEqual(full.slice(0,core.length),core);
    assert.ok(core.some(step=>step.name==='volume'));
    assert.equal(new Set(full.map(step=>step.env.PURE_UI_OUTPUT)).size,full.length);
    assert.equal(full.length,19);
    for(const row of full){
      assert.ok(existsSync(row.file)&&/^studio-[a-z-]+-review\.cjs$/.test(path.basename(row.file)));
      assert.equal(row.env.PURE_UI_BROWSER,browser);
      assert.equal(row.env.PURE_UI_HTTP2,'1');
      assert.equal(row.env.PURE_UI_ROOT,path.resolve('public-build'));
      assert.equal(row.env.PURE_UI_OUTPUT,path.resolve('screens',row.name));
      assert.ok(!JSON.stringify(row).includes('blocked'));
      assert.equal(row.env.PURE_UI_ROWS==='1',['rows','research'].includes(row.name));
      assert.equal(row.env.PURE_UI_RESEARCH==='1',row.name==='research');
    }
  }
  for(const args of [['unknown','out','build',false],['webkit',null,'build',true],['chromium','output','build','unknown']])
    assert.throws(()=>plan(...args));
});
