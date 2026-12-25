#!/usr/bin/env node
'use strict';

// Full Studio schema and true concurrent sessions against an ephemeral
// PostgreSQL 17. No DATABASE_URL, published ports or live Supabase access.
// Pull the pinned official image separately before the first offline run.
const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { migrations, directory, bootstrap } = require('../tests/helpers/studio-compute-migrations.cjs');

const review = require('./studio-schema-review.cjs');
const image = 'postgres@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9';
const name = 'studio-db-' + randomUUID();
const docker = (...args) => promisify(execFile)('docker', args, { timeout: 60000 });
const connection = ['-h', '127.0.0.1', '-U', 'postgres', '-d', 'postgres'];
const role = "set role service_role; set statement_timeout='18s'; set idle_in_transaction_session_timeout='20s';";
const owner = letter => `repeat('${letter}',64)`;

function session() {
  const child = spawn('docker', ['exec', '-i', name, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', ...connection],
    { timeout: 45000 });
  const output = [];
  let errors = '';
  child.stderr.on('data', data => { errors += data; });
  child.stdin.on('error', error => { errors += String(error); });
  const lines = createInterface({ input: child.stdout });
  let ready;
  const locked = new Promise(resolve => { ready = resolve; });
  lines.on('line', line => {
    if (line === 'transaction-visible') ready(true);
    else if (line) output.push(line);
  });
  const closed = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => {
      ready(false);
      resolve({ code, output, errors });
    });
  });
  return { request: sql => child.stdin.write(sql + '\n'), end: sql => child.stdin.end(sql + '\n'), locked, closed };
}
function checked(result) {
  if (result.code !== 0) throw new Error('PostgreSQL test failed\n' + result.errors.slice(-3000));
  return result.output;
}
async function query(sql) {
  const client = session();
  client.end(sql);
  return checked(await client.closed);
}

// The observer proves the second transaction was actually blocked by the
// first. Slow CI runners cannot turn a sequential test into a false pass.
async function race(first, second, commit = true) {
  const left = session();
  left.request(role + '\nbegin;\n' + first + '\n\\echo transaction-visible');
  if (!await left.locked) {
    checked(await left.closed);
    assert.fail('Missing transaction boundary');
  }
  const right = session();
  right.end("\\set VERBOSITY verbose\n" + role + " set application_name='studio-blocked';\n" + second);
  let waited = false;
  try {
    const until = Date.now() + 9000;
    do {
      const [blocked] = await query(`select exists(select from pg_stat_activity where application_name='studio-blocked'
        and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid)) > 0);`);
      if (blocked === 't') { waited = true; break; }
      await delay(50);
    } while (Date.now() < until);
  } finally {
    left.end(waited && commit ? 'commit;' : 'rollback;');
  }
  const a = checked(await left.closed), b = await right.closed;
  assert.ok(waited, 'The requests did not contend. ' + b.errors);
  return { a, b };
}

async function schema(metadata) {
  const files = migrations();
  const { before, release } = review.split();
  const entries = list => list.map(file => '\\i /migrations/' + file).join('\n');
  await query(bootstrap + '\n' + entries(before));
  const inspect = async () => JSON.parse((await query(await review.query())).at(-1));
  const prior = metadata ? await inspect() : null;
  const results = await query(`${entries(release)}
do $$ begin
  if exists (select from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='pure_admin' and c.relkind in ('r','p') and c.relname like 'studio_%'
      and (not c.relrowsecurity or has_table_privilege('authenticated',c.oid,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_table_privilege('anon',c.oid,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')))
    then raise exception 'Studio tables exposed'; end if;
  if exists (select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'pure_admin_studio_%'
      and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')))
    then raise exception 'Studio RPC exposed'; end if;
end $$;
select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='pure_admin' and c.relkind in ('r','p') and c.relname like 'studio_%' and c.relrowsecurity;
select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'pure_admin_studio_%';
select current_setting('server_version_num');`);
  const [tables, rpcs, version] = results.slice(-3).map(Number);
  assert.equal(Math.floor(version / 10000), 17);
  assert.ok(tables >= 34 && rpcs > 50);
  console.log(`PostgreSQL ${version} · ${files.length} migrations, ${tables} RLS tables, ${rpcs} restricted Studio RPCs`);
  if (metadata) return { prior, current: await inspect() };
}

async function createRun(letter) {
  const actor = owner(letter);
  const results = await query(`
    insert into pure_admin.accounts (owner_hash,username,role,email) values (${actor},'studio_${letter}','ADMIN',null);
    ${role}
    insert into pure_admin.studio_resource_policy (owner_hash,daily_usd) values (${actor},0.25);
    select public.pure_admin_studio_save_thread(${actor},null,null,'Budget race','general','fixture','')->>'id' as thread \\gset
    select public.pure_admin_studio_run_start(${actor},:'thread',1,gen_random_uuid(),'work','Review this file.','{}',
      '{"mode":"fixed_paid","model_id":"test-paid","provider":"venice","allow_paid":true,"budget_usd":10}',null,null,'{}')#>>'{run,id}' as run \\gset
    select public.pure_admin_studio_run_claim(${actor},:'run',gen_random_uuid());`);
  const lease = JSON.parse(results.at(-1));
  assert.equal(lease.claimed, true);
  const id = lease.run.id;
  const params = `${actor},'${id}','${lease.lease_token}',${lease.lease_epoch}`;
  const work = `select public.pure_admin_studio_step_begin(${params},'paid','model','test-paid','{}','read_only',0.10);`;
  const request = randomUUID();
  const voice = `select public.pure_admin_studio_service_begin(${actor},'voice','${request}',gen_random_uuid(),'gpt-realtime-2.1-mini',0.16,0.80);`;
  return { actor, id, params, work, voice, request, lease };
}

async function chatRace() {
  const {actor, work, voice} = await createRun('e');
  const request = randomUUID();
  const [started] = await query(role + `
    select public.pure_admin_studio_save_thread(${actor},null,null,'Streaming','general','fixture','')->>'id' as thread \\gset
    select public.pure_admin_studio_begin_turn(${actor},:'thread',1,'${request}','Check this note.','test-paid')->>'started';`);
  assert.equal(started, 'true');
  const chat = `select public.pure_admin_studio_service_begin(${actor},'chat','${request}','${request}','test-paid',0.16,0.16);`;
  const { a, b } = await race(chat, voice);
  assert.notEqual(b.code, 0);
  assert.match(b.errors, /\bPST01\b/);
  const charge = JSON.parse(a.at(-1));
  const retry = session();
  retry.end("\\set VERBOSITY verbose\n" + role + chat);
  const duplicate = await retry.closed;
  assert.notEqual(duplicate.code, 0);
  assert.match(duplicate.errors, /\bPT409\b/);
  const receipt = `select public.pure_admin_studio_service_end(${actor},'${charge.id}','${request}','provider',0.02,'{"output_tokens":42}');`;
  const after = await race(receipt, work);
  assert.equal(JSON.parse(checked(after.b).at(-1)).execute, true);
  assert.deepEqual(await query(role + `select count(*),sum(coalesce(booked_usd,reserved_usd))=0.12
    from pure_admin.studio_usage where owner_hash=${actor};`), ['2|t']);
  console.log('Legacy Chat holds the voice budget and releases the unused amount to concurrent Work');
}

async function budgetRace(letter, first, commit) {
  const run = await createRun(letter), second = first === 'voice' ? 'work' : 'voice';
  const { a, b } = await race(run[first], run[second], commit);
  if (commit) {
    assert.notEqual(b.code, 0);
    assert.match(b.errors, /\bPST01\b/);
  } else {
    checked(b);
  }
  const winner = commit ? first : second;
  const [amount] = await query(role + ` select sum(reserved_usd),count(*) from pure_admin.studio_usage where owner_hash=${run.actor};`);
  assert.equal(amount, (winner === 'voice' ? '0.16' : '0.10') + '|1');
  const result = JSON.parse((commit ? a : b.output).at(-1));
  if (winner === 'work') {
    assert.equal(result.execute, true);
    const [retry] = await query(role + run.work);
    assert.equal(JSON.parse(retry).execute, false);
  } else {
    assert.equal(result.basis, 'reserved');
    const receipt = `select public.pure_admin_studio_service_end(${run.actor},'${result.id}','${run.request}','estimate',0.04,'{"input_tokens":8}');`;
    const [x, y, resumed] = await query(role + receipt + receipt + run.work);
    assert.equal(x, y);
    assert.equal(JSON.parse(x).accepted, true);
    assert.equal(JSON.parse(resumed).execute, true);
    const [booked] = await query(role + `select sum(coalesce(booked_usd,reserved_usd))=0.14 from pure_admin.studio_usage where owner_hash=${run.actor};`);
    assert.equal(booked, 't');
  }
  console.log(`${first} then ${second} · ${commit ? 'commit fences competitor' : 'rollback releases hold'}, replay verified`);
}

async function workerRace(letter, cancelCommits) {
  const { actor, id, params } = await createRun(letter);
  const fingerprint = 'a'.repeat(64), digest = 'b'.repeat(64);
  const health = JSON.stringify({ ready: { offline: fingerprint } });
  const request = JSON.stringify({ args_hash: digest, args: { source: 'print(42)' },
    compute: { profile: 'offline', operation: 'python', worker: 'studio', fingerprint, seconds: 30, max_usd: 0, policy_version: 1 } });
  const poll = claim => `select coalesce(public.pure_admin_studio_compute_poll(${actor},'studio','${health}',${claim})->>'id','idle');`;
  const data = await query(`${role}
    ${poll('null')}
    select public.pure_admin_studio_step_begin(${params},'tool:0:0','tool','compute_run','${request}','idempotent',0)->'step' as step \\gset
    select public.pure_admin_studio_run_checkpoint(${params},'running','{"approved_steps":{"tool:0:0":"${digest}"}}','[]','[]');
    select public.pure_admin_studio_compute_enqueue(${actor},'${id}',(:'step'::jsonb->>'id')::uuid,
      (:'step'::jsonb->>'idempotency_key')::uuid);`);
  const job = JSON.parse(data.at(-1));
  assert.equal(job.state, 'queued');
  const { a, b } = await race(poll("repeat('1',64)"), poll("repeat('2',64)"));
  assert.deepEqual(a, [job.id]);
  assert.deepEqual(checked(b), ['idle']);
  assert.deepEqual(await query(role + `select state,attempts,claim_hash=repeat('1',64)
    from pure_admin.studio_compute_jobs where owner_hash=${actor};`), ['claimed|1|t']);
  const claim = `${actor},'studio','${job.id}',repeat('1',64)`;
  const reservation = await query(role + `
    select public.pure_admin_studio_compute_update(${claim},'start')->>'thread_id' as thread \\gset
    select public.pure_admin_studio_file_reserve(${actor},'${job.id}','studio-${job.id}.json',
      'application/json',2,'artifact',null,:'thread','${id}')->>'id';`);
  const file = reservation.at(-1);
  assert.match(file, /^[a-f0-9-]{36}$/);
  const cancel = `select public.pure_admin_studio_run_cancel(${actor},'${id}',gen_random_uuid());`;
  const publish = `select public.pure_admin_studio_compute_publish(${claim},
    '{"state":"completed","artifact_ids":["${file}"],"basis":"free","cost_usd":0}','${file}',2,
    'application/json',repeat('a',64),'{}','ready',false)->>'state';`;
  const status = role + `select j.state,f.status,f.sha256 is not null from pure_admin.studio_compute_jobs j
    join pure_admin.studio_files f on f.request_id=j.id and f.owner_hash=j.owner_hash where j.id='${job.id}';`;
  const concurrent = await race(cancel, publish, cancelCommits);
  if (cancelCommits) {
    assert.match(concurrent.b.errors, /PT409/);
    assert.deepEqual(await query(status), ['running|pending|f']);
    await query(role + `select public.pure_admin_studio_compute_update(${claim},'finish','{"state":"cancelled"}');`);
    assert.deepEqual(await query(status), ['cancelled|failed|f']);
  } else {
    assert.deepEqual(checked(concurrent.b), ['completed']);
    assert.deepEqual(await query(role + publish), ['completed']);
    assert.deepEqual(await query(status), ['completed|ready|t']);
  }
  console.log('Two worker polls · one attempt. Cancellation ' + (cancelCommits ?
    'prevents publication' : 'rollback permits one verified publication and replay'));
}

// Run the real tick and completion RPCs concurrently. A worker result that
// arrives while Work is walking its dependency graph must pass the expected
// output check exactly once before a consumer can start.
async function specialistRace(letter, finishFirst) {
  const { actor, id, params, lease } = await createRun(letter);
  const fingerprint='a'.repeat(64), args_hash='b'.repeat(64);
  const health=JSON.stringify({ready:{offline:fingerprint}});
  const route={profile:'offline',worker:'studio',engine:'sandbox',location:'local',operation:'python',
    fingerprint,seconds:45,max_usd:0,policy_version:1};
  const args={task:'python',text:'print(42)',local_only:true};
  const compute={operation:'specialists',engine:'local',location:'local',max_usd:0,nodes:[
    {id:'first',role:'data',args,route,after:[],read:[],expect:'42'},
    {id:'second',role:'testing',args,route,after:['first'],read:[]}
  ]};
  const checkpoint={approved_steps:{'tool:0:0':args_hash},compute_plan:{step_key:'tool:0:0',route:compute}};
  const request=JSON.stringify({args_hash,args:{steps:[]},compute});
  const poll=token=>`select public.pure_admin_studio_compute_poll(${actor},'studio','${health}',${token});`;
  const setup=await query(`${role}
    ${poll('null')}
    select public.pure_admin_studio_run_checkpoint(${params},'running','${JSON.stringify(checkpoint)}','[]','[]');
    select public.pure_admin_studio_step_begin(${params},'tool:0:0','tool','delegate_work','${request}','idempotent',0)->'step';`);
  const step=JSON.parse(setup.at(-1));
  const tick=`select public.pure_admin_studio_specialist_tick(${actor},'${id}','${step.id}',
    '${step.idempotency_key}','${lease.lease_token}',${lease.lease_epoch});`;
  const jobs=JSON.parse((await query(role+tick))[0]);
  assert.deepEqual(jobs.map(j=>j.state),['queued','pending']);
  const job=JSON.parse((await query(role+poll("repeat('1',64)")))[0]);
  assert.equal(job.id,jobs[0].job_id);
  const claim=`${actor},'studio','${job.id}',repeat('1',64)`;
  assert.deepEqual(await query(role+`select public.pure_admin_studio_compute_update(${claim},'start')->>'state';`),['running']);
  const text=finishFirst?'42':'43';
  const finish=`select public.pure_admin_studio_compute_update(${claim},'finish',
    '{"state":"completed","basis":"free","cost_usd":0,"text":"${text}"}')->>'state';`;
  const {a,b}=await race(finishFirst?finish:tick,finishFirst?tick:finish);
  const right=checked(b);
  assert.deepEqual(finishFirst?a:right,['completed']);
  const output=JSON.parse((finishFirst?right:a)[0]);
  const replay=JSON.parse((await query(role+tick))[0]);
  assert.equal(replay[0].job_id,job.id);
  if(finishFirst){
    assert.deepEqual(output.map(j=>j.state),['completed','queued']);
    assert.equal(output[0].output,'42');
    assert.deepEqual(replay,output);
  }else{
    assert.deepEqual(output.map(j=>j.state),['running','pending']);
    assert.deepEqual(replay.map(j=>j.state),['failed','skipped']);
    assert.equal(replay[0].code,'CHECK_FAILED');
    assert.equal(replay[1].code,'DEPENDENCY_FAILED');
    assert.equal(replay[1].job_id,undefined);
  }
  assert.deepEqual(await query(role+`select count(*) from pure_admin.studio_compute_jobs where run_id='${id}';`),
    [finishFirst?'2':'1']);
  console.log(finishFirst?'Specialist finish then tick · one verified handoff, replay reuses the same job':
    'Specialist tick then finish · late mismatch blocks the dependent job');
}

async function modelRace() {
  const { actor, id, params } = await createRun('f');
  const { digest } = require('../lib/studio-compute/profiles');
  const { compile } = require('../lib/studio-compute/model-library');
  const rule = { task: 'text-to-image', recipe: 'sd-v1', settings: { width: 256, height: 160, steps: 4 },
    repository: 'Test/Example', file: 'model.safetensors', license: 'mit' };
  const policy = { worker: 'creative', engine: 'comfy', image: 'sha256:' + 'a'.repeat(64),
    slots: 1, seconds: 300, memory_mb: 4096, max_bytes: 1024 ** 3, rules: [rule] };
  const { task, recipe, settings, ...source } = rule;
  const stage = letter => compile(policy, { schema: 2, worker: policy.worker, policy: digest(policy),
    document_sha256: '1'.repeat(64), task, recipe, context_length: null, max_output: null, settings,
    files: [{ ...source, slot: 'checkpoint', revision: letter.repeat(40), sha256: letter.repeat(64), size: 1000 }] });
  const model = stage('a');
  const insert = m => `select public.pure_admin_studio_model_stage(${actor},'creative','${m.digest}',
    '${JSON.stringify(m.plan)}','${JSON.stringify(m.contract)}',1,0)->>'id';`;
  const { a, b } = await race(insert(model), insert(stage('b')));
  assert.match(b.errors, /54000/);
  const [version] = a;
  assert.equal((await query(role + insert(model)))[0], version);
  const { profile, run, set } = model.contract;
  const health = JSON.stringify({ ready: { [profile]: run }, sets: [{ id: set, current: true }],
    library: digest(policy), library_profiles: { [profile]: model.digest } });
  const poll = claim => `select public.pure_admin_studio_compute_poll(${actor},'creative','${health}',${claim});`;
  const change = (revision, state) => `select public.pure_admin_studio_model_change(${actor},'${version}',${revision},'${state}')->>'state';`;
  const ready = await query(role + poll('null') + change(1, 'enabled'));
  assert.equal(ready.at(-1), 'enabled');
  const hash = '4'.repeat(64);
  const request = JSON.stringify({ args_hash: hash, args: { task, text: 'circle' }, compute: { profile, operation: task,
    worker: 'creative', engine: 'comfy', workflow: recipe, location: 'local', fingerprint: run, sha256: 'a'.repeat(64),
    seconds: 300, max_usd: 0, policy_version: 1, acquisition: { id: version, state: 'enabled', version: 2, digest: model.digest } } });
  const data = await query(`${role}
    select public.pure_admin_studio_step_begin(${params},'tool:0:0','tool','compute_run','${request}','idempotent',0)->'step' as step \\gset
    select public.pure_admin_studio_run_checkpoint(${params},'running','{"approved_steps":{"tool:0:0":"${hash}"}}','[]','[]');
    select public.pure_admin_studio_compute_enqueue(${actor},'${id}',(:'step'::jsonb->>'id')::uuid,
      (:'step'::jsonb->>'idempotency_key')::uuid);`);
  const job = JSON.parse(data.at(-1));
  assert.equal(job.state, 'queued');
  const conflict = await race(change(2, 'disabled'), poll("repeat('8',64)"));
  assert.deepEqual(conflict.a, ['disabled']);
  checked(conflict.b);
  const results = await query(role + `select public.pure_admin_studio_compute_update(${actor},'creative','${job.id}',repeat('8',64),'start');
    select state,result->>'code',started_at is null from pure_admin.studio_compute_jobs where id='${job.id}';
    select count(*) from pure_admin.studio_model_events where model_id='${version}';`);
  assert.deepEqual(JSON.parse(results[0]), { state: 'cancelled', stop: true });
  assert.deepEqual(results.slice(1), ['cancelled|MODEL_DISABLED|t', '3']);
  console.log('Creative model races · one slot, one immutable plan, no execution after revocation');
}

// Every open page and every connected computer looks at a running task many
// times a minute. A look must never wait for a save, and a finished task must
// arrive together with the events that explain it. Only the full read waits: it
// tells a worker whether its own interrupted save went through.
async function readRace() {
  const { actor, id, params } = await createRun('4');
  const save = (state, type) => `select public.pure_admin_studio_run_checkpoint(${params},'${state}','{"round":1}','[]',
    '[{"type":"${type}","payload":{}}]')#>>'{run,status}';`;
  const look = `select r#>>'{run,status}',r#>>'{checkpoint,round}',r ? 'messages' from public.pure_admin_studio_run_state(${actor},'${id}') r;
    select r#>>'{run,status}',r->>'next_seq',jsonb_array_length(r->'events') from public.pure_admin_studio_run_events(${actor},'${id}') r;`;
  const writer = session();
  writer.request(role + '\nbegin;\n' + save('running', 'progress') + '\n\\echo transaction-visible');
  if (!await writer.locked) {
    checked(await writer.closed);
    assert.fail('Missing transaction boundary');
  }
  try {
    assert.deepEqual(await query(role + "set lock_timeout='1s';" + look), ['running||f', 'running|1|1']);
  } finally {
    writer.end('commit;');
  }
  checked(await writer.closed);
  assert.deepEqual(await query(role + look), ['running|1|f', 'running|2|2']);
  const { b } = await race(save('completed', 'run_completed'),
    `select public.pure_admin_studio_run_get(${actor},'${id}')#>>'{run,status}';`);
  assert.deepEqual(checked(b), ['completed']);
  assert.deepEqual(await query(role + look), ['completed|1|f', 'completed|3|3']);
  console.log('A task can be read while it is being saved · the full read waits for the save');
}

async function main() {
  const [flag, folder, ...extra] = process.argv.slice(2);
  if (flag !== undefined && (flag !== '--metadata' || !folder || extra.length))
    throw Error('Use --metadata NEW_PRIVATE_DIRECTORY or omit both arguments.');
  const container = (await docker('run', '--detach', '--rm', '--pull=never', '--name', name,
    '--network=none', '--cpus=2', '--memory=900m', '--pids-limit=100', '--user=1000:1000', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--tmpfs', '/tmp:rw,mode=1777,size=400m',
    '--tmpfs', '/var/run/postgresql:rw,mode=1777,size=8m', '--mount', 'type=bind,src=' + directory + ',dst=/migrations,readonly',
    '-e', 'PGDATA=/tmp/data', '-e', 'POSTGRES_PASSWORD=test-only', '-e', 'PGPASSWORD=test-only', image)).stdout.trim();
  assert.match(container, /^[a-f0-9]{64}$/);
  try {
    for (let i = 0; ; i++) {
      try { await docker('exec', name, 'pg_isready', '-q', ...connection); break; }
      catch (error) { if (i >= 45) throw error; await delay(400); }
    }
    const snapshots = await schema(!!folder);
    await budgetRace('a', 'voice', true);
    await budgetRace('b', 'work', true);
    await budgetRace('c', 'voice', false);
    await chatRace();
    await workerRace('d', true);
    await workerRace('1', false);
    await specialistRace('2', true);
    await specialistRace('3', false);
    await modelRace();
    await readRace();
    if (folder) await review.save(folder, snapshots.prior, snapshots.current);
  } finally {
    await docker('stop', '-t', '4', container);
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
