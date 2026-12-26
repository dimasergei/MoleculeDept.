'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { createStudioStore } = require('../../lib/studio-store');
const owner = createHash('sha256').update('files-owner').digest('hex');
const other = createHash('sha256').update('files-other').digest('hex');
const team = createHash('sha256').update('files-team').digest('hex');
async function fixture({ actorOwnerHash = owner } = {}) {
  const pg = new PGlite();
  await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;alter default privileges in schema public grant execute on functions to anon,authenticated;');
  const dir = path.join(__dirname, '../../supabase/migrations');
  for (const suffix of ['_pure_passwordless_admin_sessions.sql', '_pure_admin_password_setup.sql', '_pure_admin_team_accounts.sql', '_pure_admin_team_management.sql', '_pure_admin_studio.sql', '_pure_studio_workbench.sql', '_pure_studio_run_queue_fairness.sql', '_pure_studio_venice_provider.sql','_studio_pending_device_jobs.sql','_studio_steering.sql','_studio_receipt_wake_stop.sql','_studio_suite_device_claim.sql','_studio_suite_control_claim.sql','_studio_light_task_reads.sql','_studio_remove_computer_job_record_cap.sql','_studio_harness_device_claim.sql']) {
    const names = fs.readdirSync(dir).filter(name => name.endsWith(suffix)); assert.equal(names.length, 1);
    try { await pg.exec(fs.readFileSync(path.join(dir, names[0]), 'utf8')); } catch (error) { throw new Error(error.code + ': ' + error.message + ' at ' + error.position); }
  }
  const state = { objects: new Map(), uploads: [], signed: [], removed: [], bucket: null, failComplete: false, failRemove: false };
  const missing = () => ({ error: { statusCode: '404', message: 'Object not found' } });
  const db = {
    async rpc(name, args) {
      assert.match(name, /^pure_admin_studio_[a-z_]+$/);
      if (state.failComplete && name.endsWith('_file_complete')) { state.failComplete = false; return { error: { code: 'XX000', message: 'synthetic storage failure' } }; }
      const entries = Object.entries(args);
      try {
        const result = await pg.query(`select public.${name}(${entries.map(([key], index) => key + ' => $' + (index + 1)).join(',')}) result`, entries.map(([key, value]) => ['p_attachment_ids', 'p_connection_ids'].includes(key) ? '{' + value.join(',') + '}' : value && typeof value === 'object' ? JSON.stringify(value) : value));
        return { data: JSON.parse(JSON.stringify(result.rows[0].result)) };
      } catch (error) { return { error: { code: error.code, message: error.message } }; }
    },
    storage: {
      async getBucket(id) { assert.equal(id, 'pure-studio-private'); return state.bucket ? { data: state.bucket } : { error: { statusCode: '404', message: 'Bucket not found' } }; },
      async createBucket(id, options) { assert.equal(options.public, false); state.bucket = { id, public: false, file_size_limit: options.fileSizeLimit }; return { data: state.bucket }; },
      from(id) {
        assert.equal(id, 'pure-studio-private');
        return {
          async info(key) { return state.objects.has(key) ? { data: { size: state.objects.get(key).length } } : missing(); },
          async download(key) { return state.objects.has(key) ? { data: new Blob([state.objects.get(key)]) } : missing(); },
          async upload(key, bytes, options) { assert.equal(options.upsert, false); state.uploads.push({ key, options }); if (state.objects.has(key)) return { error: { statusCode: '409', message: 'The resource already exists' } }; state.objects.set(key, Buffer.from(bytes)); return { data: { path: key } }; },
          async remove(keys) { if (state.failRemove) return { error: { statusCode: '503' } }; keys.forEach(key => { state.objects.delete(key); state.removed.push(key); }); return { data: [] }; },
          async createSignedUploadUrl(key, options) { assert.equal(options.upsert, false); return { data: { path: key, token: 'synthetic-signed-token', signedUrl: 'https://storage.example.test/upload/' + key + '?token=synthetic' } }; },
          async createSignedUrl(key, expires, options) { state.signed.push({ key, expires, options }); return { data: { signedUrl: 'https://storage.example.test/private/' + key + '?expires=' + expires } }; }
        };
      }
    }
  };
  const store = createStudioStore({ db, ownerHash: actorOwnerHash });
  async function reset() {
    await pg.exec('reset role;truncate pure_admin.accounts cascade;');
    await pg.query("insert into pure_admin.accounts(owner_hash,username,role,email) values($1,'files_owner','ADMIN',null),($2,'files_other','ADMIN',null),($3,'files_team','TEAM','team@example.test')", [actorOwnerHash, other, team]);
    await pg.exec('set role service_role');
    state.objects.clear(); state.uploads.length = 0; state.signed.length = 0; state.removed.length = 0; state.bucket = null; state.failComplete = false; state.failRemove = false;
  }
  async function thread(actor = actorOwnerHash) { return (await db.rpc('pure_admin_studio_save_thread', { p_actor_owner_hash: actor, p_title: 'Synthetic document work', p_focus: 'general', p_model: '', p_context: '' })).data; }
  await reset();
  return { pg, db, store, state, reset, thread, owner: actorOwnerHash, other, team, actor: { method: 'session', role: 'ADMIN', actor_role: 'ADMIN', owner_hash: actorOwnerHash, impersonating: false } };
}
module.exports = { fixture, owner, other, team };
