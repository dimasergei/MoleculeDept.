-- Start a hosted Studio Work task without a browser, and read what it did.
--
-- This is the route that needs no sign-in: the task is created with the same database function the page calls
-- (pure_admin_studio_run_start), and the minute worker of the live site picks it up within a minute and runs it
-- there, exactly as it runs a task typed into Studio. Run it in the Supabase SQL editor or with psql as a role that
-- may call the pure_admin functions (service role). Nothing here answers an approval card: a task that reaches one
-- waits for the owner in Studio, or is refused when the card's time is up. To answer cards from a script, use
-- scripts/studio-hosted.cjs, which works through a signed-in owner session.
--
-- 1. START. Put the request in `task`, exactly as you would type it. `model` is a model id from Studio's picker;
--    'free/auto/all' is the Free pool, which costs nothing and needs no provider credits.
with input as (
  select 'Run ssh_exec with the command: uname -a'::text as task,
         'free/auto/all'::text as model
), owner as (
  -- The one owner of this Studio, taken from a paired computer's record.
  select owner_hash from pure_admin.studio_records where namespace = 'device' limit 1
), thread as (
  select public.pure_admin_studio_save_thread((select owner_hash from owner), null, null,
    left('Script: ' || (select task from input), 120), 'general', (select model from input), '') as saved
), started as (
  select public.pure_admin_studio_run_start((select owner_hash from owner),
    ((select saved from thread) ->> 'id')::uuid, ((select saved from thread) ->> 'version')::int, gen_random_uuid(), 'work',
    (select task from input), '{}'::uuid[],
    case when (select model from input) like 'free/%'
      then jsonb_build_object('mode', 'fixed_free', 'model_id', (select model from input), 'allow_paid', false, 'budget_usd', 0, 'provider', 'venice')
      else jsonb_build_object('mode', 'fixed_paid', 'model_id', (select model from input), 'allow_paid', true, 'budget_usd', null, 'provider', 'venice') end,
    null, null, '{}'::uuid[]) as saved
)
select (select saved from started) -> 'run' ->> 'id' as run_id, (select saved from started) -> 'run' ->> 'status' as status, now() as started_at;

-- 2. READ. Put the run id from step 1 in place of the zeros. Judge a computer step on its result, not on the task's
--    last sentence: `result` holds the exit code, the output and, for an edit, the diff; `error` is set when the step
--    failed or was refused. For an event row, `result` is what the event said (the final answer, a waiting reason).
with input as (select '00000000-0000-0000-0000-000000000000'::uuid as run_id)
select 'task' as what, r.status as status, null::text as operation, null::jsonb as args, null::jsonb as result, null::jsonb as error, r.updated_at as at
  from pure_admin.studio_runs r where r.id = (select run_id from input)
union all
select 'step ' || s.key, s.status, s.request -> 'args' ->> 'operation', s.request -> 'args' -> 'args',
  case when jsonb_typeof(s.result -> 'content') = 'string' and left(s.result ->> 'content', 1) in ('{', '[') then (s.result ->> 'content')::jsonb else s.result -> 'content' end,
  s.result -> 'error', coalesce(s.finished_at, s.created_at)
  from pure_admin.studio_run_steps s where s.run_id = (select run_id from input) and s.kind = 'tool'
union all
select 'event ' || e.type, null, null, null, e.payload - 'run', null, e.created_at
  from pure_admin.studio_run_events e where e.run_id = (select run_id from input) and e.type in ('waiting', 'tool_approval', 'run_completed', 'run_failed', 'run_cancelled')
order by at;
