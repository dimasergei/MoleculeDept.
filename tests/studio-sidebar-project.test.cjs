'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');

test('only the owner can detach a conversation and the project, history and pins survive', async t => {
  const f = await fixture();
  t.after(() => f.pg.close());
  await f.pg.exec('reset role');
  for (const file of ['20261129225649_studio_conversation_organize.sql', '20261214021100_studio_unassign_project.sql']) {
    await f.pg.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations', file), 'utf8'));
  }
  for (const role of ['anon','authenticated','service_role']) {
    const allowed = await f.pg.query("select has_function_privilege($1,'public.pure_admin_studio_organize_thread(text,uuid,integer,text,uuid)','EXECUTE') as ok", [role]);
    assert.equal(allowed.rows[0].ok, role === 'service_role');
  }
  await f.pg.exec('set role service_role');
  const project = await f.store.saveProject({ name: 'Private project' });
  const thread = (await f.db.rpc('pure_admin_studio_save_thread', {
    p_actor_owner_hash: f.owner, p_title: 'Private chat', p_focus: 'general', p_model: 'local/qwen3:0.6b', p_context: 'Keep these notes.'
  })).data;
  const organize = (version, action, destination = null, actor = f.owner) =>
    f.pg.query('select public.pure_admin_studio_organize_thread($1,$2,$3,$4,$5) as result',
      [actor, thread.id, version, action, destination]).then(r => r.rows[0].result);
  await assert.rejects(organize(thread.version, 'move'), { code: '22023' });
  const moved = await organize(thread.version, 'move', project.id);
  assert.equal(moved.project_id, project.id);
  const pinned = await organize(moved.version, 'pin');
  await assert.rejects(organize(moved.version, 'unassign'), { code: 'PT409' });
  await assert.rejects(organize(pinned.version, 'unassign', null, f.other), { code: 'PT409' });
  await assert.rejects(organize(pinned.version, 'unassign', project.id), { code: '22023' });
  const detached = await organize(pinned.version, 'unassign');
  assert.equal(detached.project_id, null);
  assert.equal(detached.version, pinned.version + 1);
  assert.equal(detached.pinned, true);
  assert.equal(detached.context, thread.context);
  assert.equal(detached.model, thread.model);
  assert.deepEqual(detached.messages, thread.messages);
  assert.equal((await f.pg.query('select name from pure_admin.studio_projects where id=$1', [project.id])).rows[0].name, project.name);
});
