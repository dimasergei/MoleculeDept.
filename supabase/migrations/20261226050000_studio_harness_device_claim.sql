-- Let the hosted device claim dispatch the Studio harness operations to a companion that reported a harness protocol
-- in its latest poll. Protocol 1 or 2: ssh_exec (shell), edit_file, grep_files, glob_files, read_lines (files).
-- Protocol 2 only: git_status, git_diff, git_branch, git_commit, git_push, run_tests, run_lint, web_fetch,
-- web_search, mcp_tools, mcp_call (shell) and checkpoint_list, checkpoint_rollback, read_image, code_batch (files).
-- A companion that has not reported the needed protocol is refused, as it does not know the operation.
-- Every operation the function accepted before is accepted exactly as before.
-- Keep security invoker, current service-role-only ACL, row locks, run cancellation fences and operation allowlist.
create or replace function public.pure_admin_studio_device_claim_job(p_actor_owner_hash text,p_device_id uuid,p_job_key text,p_expected_version int,p_claim_hash text) returns jsonb language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare d pure_admin.studio_records;j pure_admin.studio_records;r pure_admin.studio_runs;capability text;begin
 perform pure_admin.studio_assert_admin(p_actor_owner_hash);
 if p_claim_hash is null or p_claim_hash!~'^[a-f0-9]{64}$' or not starts_with(p_job_key,p_device_id::text||':') then raise exception using errcode='22023',message='Invalid device claim';end if;
 select * into d from pure_admin.studio_records where owner_hash=p_actor_owner_hash and namespace='device' and key=p_device_id::text for share;
 if not found or coalesce((d.value->>'expires_at')::timestamptz,'-infinity')<=now() then raise exception using errcode='42501',message='Device unavailable';end if;
 select * into j from pure_admin.studio_records where owner_hash=p_actor_owner_hash and namespace='job' and key=p_job_key for update;
 if not found or j.version is distinct from p_expected_version or j.value->>'status'<>'queued' then return null;end if;
 capability:=case when j.value->>'operation' in ('list_files','read_file','write_file','edit_file','grep_files','glob_files','read_lines','checkpoint_list','checkpoint_rollback','read_image','code_batch') then 'files' when j.value->>'operation' in ('run_command','ssh_exec','git_status','git_diff','git_branch','git_commit','git_push','run_tests','run_lint','web_fetch','web_search','mcp_tools','mcp_call') then 'shell' when starts_with(j.value->>'operation','browser_') then 'browser' when j.value->>'operation' in ('suite_catalog','suite_read','suite_audit_start','suite_audit_cancel','suite_discover','suite_search','suite_invoke') then 'suite' else null end;
 if j.value->>'device_id' is distinct from p_device_id::text or capability is null or not coalesce(d.value->'capabilities' ? capability,false) or (capability='suite' and ((coalesce(d.value->'suite_protocol','null'::jsonb) not in ('1'::jsonb,'2'::jsonb) or (j.value->>'operation' in ('suite_search','suite_invoke') and d.value->'suite_protocol' is distinct from '2'::jsonb)) or not starts_with(coalesce(d.value->>'platform',''),'darwin '))) or (j.value->>'operation' in ('ssh_exec','edit_file','grep_files','glob_files','read_lines') and coalesce(d.value->'harness_protocol','null'::jsonb) not in ('1'::jsonb,'2'::jsonb)) or (j.value->>'operation' in ('git_status','git_diff','git_branch','git_commit','git_push','run_tests','run_lint','checkpoint_list','checkpoint_rollback','read_image','code_batch','web_fetch','web_search','mcp_tools','mcp_call') and d.value->'harness_protocol' is distinct from '2'::jsonb) or (j.value->>'operation' in ('browser_upload','browser_download') and not coalesce(d.value->'capabilities' ? 'files',false)) then raise exception using errcode='42501',message='Device capability unavailable';end if;
 select * into r from pure_admin.studio_runs where id=(j.value->>'run_id')::uuid and owner_hash=p_actor_owner_hash for share;
 if not found or r.cancel_requested or r.status in ('completed','failed','cancelled') or r.thread_id::text is distinct from j.value->>'thread_id' then
  update pure_admin.studio_records set value=value||jsonb_build_object('status','cancelled','finished_at',now()),version=version+1,updated_at=now() where owner_hash=p_actor_owner_hash and namespace='job' and key=p_job_key;return null;
 end if;
 update pure_admin.studio_records set value=value||jsonb_build_object('status','running','claim_hash',p_claim_hash,'started_at',now()),version=version+1,updated_at=now() where owner_hash=p_actor_owner_hash and namespace='job' and key=p_job_key returning * into j;
 return to_jsonb(j)-'owner_hash';
end;$$;
