'use strict';

// Every operation is an explicit service-role RPC. The actor comes only from a
// validated ADMIN session; records and private transcripts never go to clients.
const SQL_ERRORS = {
  PSK01: [409, 'MEMORY_DISABLED', 'Memory is disabled. Enable memory before indexing or searching.'],
  PT429: [429, 'VOICE_BUSY', 'Voice is busy. Wait a moment, then resume voice.'],
  PST03: [409, 'HANDOFF_IN_USE', 'A specialist workflow is using this file. Wait until the workflow finishes before deleting it.'],
  PST02: [409, 'WORKER_OFFLINE', 'The compute worker is unavailable. Check its connection before trying again.'],
  PST01: [409, 'BUDGET_EXCEEDED', 'This step exceeds the approved Studio resource limits.'],
  '42501': [403, 'ACCESS_DENIED', 'Studio requires your ADMIN account.'],
  P0002: [404, 'NOT_FOUND', 'This Studio item is unavailable.'],
  '40001': [409, 'CONFLICT', 'This item changed or work is still in progress. Refresh and retry.'],
  PT409: [409, 'CONFLICT', 'This item changed or work is still in progress. Refresh and retry.'],
  '23505': [409, 'REQUEST_CONFLICT', 'This request identifier was already used.'],
  '54000': [409, 'CAPACITY_LIMIT', 'This operation reached its storage, step, or budget limit.'],
  '57014': [409, 'CANCELLED', 'This run was cancelled.'],
  '22023': [400, 'INVALID_REQUEST', 'Check the supplied Studio details.'],
  '22P02': [400, 'INVALID_REQUEST', 'Check the supplied Studio identifiers.'],
  '23514': [400, 'INVALID_REQUEST', 'Check the supplied Studio details.'],
  '23502': [400, 'INVALID_REQUEST', 'A required Studio field is missing.'],
  '23503': [400, 'INVALID_REQUEST', 'This item cannot be linked to that workspace.']
};
// PostgreSQL ends a statement that ran too long with the same code Studio's
// own functions use for a task its owner stopped. Such a statement saved
// nothing: it is a short outage that may be tried again, never a stop.
const statementTimedOut = error => error?.code === '57014' && /^canceling statement/i.test(error.message || '');
function storeError(error) {
  const [status, code, message] = !statementTimedOut(error) && SQL_ERRORS[error?.code] || [503, 'STORAGE_UNAVAILABLE', 'Studio storage is temporarily unavailable.'];
  return Object.assign(new Error(message), { status, code, sqlCode: error?.code, studioSafe: true });
}
function publicFile(row) {
  if (!row) return null;
  return Object.fromEntries(['id','project_id','thread_id','run_id','name','mime','size','status','kind','version','extraction','result_type','created_at','updated_at'].filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
}
function publicRun(row) {
  if (!row) return null;
  return Object.fromEntries(['id','thread_id','project_id','request_id','mode','text','attachment_ids','connection_ids','routing','status','version','cancel_requested','selected_model','budget_usd','reserved_usd','spent_usd','model_calls','tool_calls','last_event_seq','created_at','updated_at','finished_at'].filter(key => Object.hasOwn(row,key)).map(key => [key,row[key]]));
}
function createStudioStore({ db, ownerHash }) {
  if (!db?.rpc || !/^[a-f0-9]{64}$/.test(ownerHash || '')) throw storeError({ code: '42501' });
  async function rpc(name, args = {}) {
    const result = await db.rpc('pure_admin_studio_' + name, { p_actor_owner_hash: ownerHash, ...args });
    if (result.error) throw storeError(result.error);
    return result.data;
  }
  const nullable = value => value === undefined ? null : value;
  return {
    researchSlot: ({origin,delay,hold})=>rpc('research_slot',{p_origin:origin,p_delay:delay,p_hold:hold}),
    researchList: (due=false)=>rpc('research_list',{p_due:due}),
    researchRegister: ({id,spec})=>rpc('research_register',{p_id:id,p_spec:spec}),
    researchManage: ({id,version,action,minutes=null})=>rpc('research_manage',{p_id:id,p_version:version,p_action:action,p_minutes:minutes}),
    researchClaim: ({id,version,request_id,scheduled=false})=>rpc('research_claim',{p_id:id,p_version:version,p_request:request_id,p_scheduled:scheduled}),
    researchFinish: ({id,request_id,data=null,error=null})=>rpc('research_finish',{p_id:id,p_request:request_id,p_data:data,p_error:error}),
    researchSnapshot: id=>rpc('research_snapshot',{p_id:id}),
    knowledgeLibrary: () => rpc('knowledge_library'),
    knowledgeSource: ({kind,id}) => rpc('knowledge_source',{p_kind:kind,p_id:id}),
    knowledgeSave: doc => rpc('knowledge_save',{p_doc:doc}),
    knowledgeDelete: ({id,version}) => rpc('knowledge_delete',{p_id:id,p_version:version}),
    knowledgeHistory: id => rpc('knowledge_history',{p_id:id}),
    knowledgeSearch: filter => rpc('knowledge_search',{p_filter:filter}),
    workflowCatalog: () => rpc('workflow_catalog'),
    workflowSource: ({job_id=null,id=null,version=null})=>rpc('workflow_source',{p_job:job_id,p_id:id,p_version:version}),
    workflowSave: ({job_id,id,previous,request_id,title,digest,keep_instructions})=>rpc('workflow_save',{
      p_job:job_id,p_id:id,p_previous:previous,p_request:request_id,p_title:title,p_digest:digest,p_keep:keep_instructions}),
    workflowDelete: ({id,version})=>rpc('workflow_delete',{p_id:id,p_version:version}),
    modelRegistry: (worker=null) => rpc('model_registry',{p_worker:worker}),
    modelStage: ({worker,digest,plan,contract,slots,previous}) => rpc('model_stage',{
      p_worker:worker,p_digest:digest,p_plan:plan,p_contract:contract,p_slots:slots,p_previous:previous}),
    modelChange: ({id,version,state}) => rpc('model_change',{p_id:id,p_version:version,p_state:state}),
    capabilities: () => rpc('capabilities'),
    capabilityStage: ({worker,digest,plan}) => rpc('capability_stage',{p_worker:worker,p_digest:digest,p_plan:plan}),
    capabilityChange: ({id,version,enable}) => rpc('capability_change',{p_id:id,p_version:version,p_enable:enable}),
    computeFile: (runId,fileId) => rpc('compute_file',{p_run_id:runId,p_file_id:fileId}),
    routeHealth: () => rpc('route_health'),
    computeOverview: () => rpc('compute_overview'),
    beginService: ({service,request,group,model,reserve,limit})=>rpc('service_begin',{p_service:service,
      p_request_id:request,p_group_id:group,p_model:model,p_reserve_usd:reserve,p_authorized_usd:limit}),
    endService: ({id,request,basis,amount,counters})=>rpc('service_end',{p_id:id,p_request_id:request,
      p_basis:basis,p_amount_usd:amount,p_counters:counters}),
    computeBills: () => rpc('compute_bills'),
    computeBill: ({jobId,worker,fingerprint,pod,report,proof}) =>
      rpc(proof===undefined?'compute_bill':'compute_recovered_bill',{p_job_id:jobId,p_worker:worker,
        p_fingerprint:fingerprint,p_pod:pod,p_report:report,...(proof===undefined?{}:{p_proof:proof})}),
    specialists: ({runId,stepId,jobId,leaseToken,leaseEpoch}) => rpc('specialist_tick',{p_run_id:runId,p_step_id:stepId,p_job_id:jobId,
      p_lease_token:leaseToken,p_lease_epoch:leaseEpoch}),
    computeEnqueue: ({runId,stepId,jobId}) => rpc('compute_enqueue',{p_run_id:runId,p_step_id:stepId,p_job_id:jobId}),
    computeNonce: nonce => rpc('compute_nonce',{p_nonce:nonce}),
    computePoll: ({worker,health,claimHash=null}) => rpc('compute_poll',{p_worker:worker,p_health:health,p_claim_hash:claimHash}),
    computePublish: ({worker,jobId,claimHash,payload,file}) => rpc('compute_publish',{
      p_worker:worker,p_job_id:jobId,p_claim_hash:claimHash,p_payload:payload,
      p_file_id:file.id,p_size:file.size,p_mime:file.mime,p_sha256:file.sha256,p_text:file.text,
      p_extraction_status:file.extractionStatus,p_truncated:file.truncated
    }),
    computeUpdate: ({worker,jobId,claimHash,action,payload={}}) => rpc('compute_update',{p_worker:worker,p_job_id:jobId,p_claim_hash:claimHash,p_action:action,p_payload:payload}),
    usageHistory: ({scope='all',before=null}={})=>rpc('usage_history',{p_scope:scope,p_before:before}),
    resourceSettings: ({version = null, limits = null} = {}) => rpc('resource_settings', {p_version:version,p_limits:limits}),
    listProjects: ({ includeArchived = false } = {}) => rpc('project_list', { p_include_archived: includeArchived }),
    saveProject: ({ id = null, version = null, name, instructions = '', archived = false }) => rpc('project_save', { p_id:id,p_expected_version:version,p_name:name,p_instructions:instructions,p_archived:archived }),
    deleteProject: ({ id, version }) => rpc('project_delete', { p_id:id,p_expected_version:version }),
    listMemories: ({ projectId = null } = {}) => rpc('memory_list', { p_project_id:projectId }),
    saveMemory: ({ id = null, version = null, projectId = null, title, content }) => rpc('memory_save', { p_id:id,p_expected_version:version,p_project_id:projectId,p_title:title,p_content:content }),
    deleteMemory: ({ id, version }) => rpc('memory_delete', { p_id:id,p_expected_version:version }),
    getSettings: () => rpc('settings_get'),
    saveSettings: ({ version, value }) => rpc('settings_save', { p_expected_version:version,p_value:value }),
    recordGet: ({ namespace, key }) => rpc('record_get', { p_namespace:namespace,p_key:key }),
    recordList: ({ namespace, prefix = '', limit = 100 }) => rpc('record_list', { p_namespace:namespace,p_prefix:prefix,p_limit:limit }),
    recordPut: ({ namespace, key, value, version = null, expiresAt = null }) => rpc('record_put', { p_namespace:namespace,p_key:key,p_value:value,p_expected_version:version,p_expires_at:expiresAt }),
    recordDelete: ({ namespace, key, version }) => rpc('record_delete', { p_namespace:namespace,p_key:key,p_expected_version:version }),
    recordTake: ({ namespace = 'oauth', key }) => rpc('record_take', { p_namespace:namespace,p_key:key }),
    pendingDeviceJobs: deviceId => rpc('pending_device_jobs',{p_device_id:deviceId}),
    claimDeviceJob: ({ deviceId, key, version, claimHash }) => rpc('device_claim_job', { p_device_id:deviceId,p_job_key:key,p_expected_version:version,p_claim_hash:claimHash }),
    reserveFile: ({ requestId, name, mime, size, kind = 'upload', projectId = null, threadId = null, runId = null }) => rpc('file_reserve', { p_request_id:requestId,p_name:name,p_mime:mime,p_size:size,p_kind:kind,p_project_id:projectId,p_thread_id:threadId,p_run_id:runId }),
    getFile: ({ id, withText = false }) => rpc('file_get', { p_id:id,p_with_text:withText }),
    fileByRequest: ({ requestId }) => rpc('file_by_request', { p_request_id:requestId }),
    listFiles: ({ projectId = null, threadId = null, limit = 100 } = {}) => rpc('file_list', { p_project_id:projectId,p_thread_id:threadId,p_limit:limit }),
    completeFile: ({ id, size, mime, sha256, text = '', extractionStatus, truncated = false }) => rpc('file_complete', { p_id:id,p_size:size,p_mime:mime,p_sha256:sha256,p_text:text,p_extraction_status:extractionStatus,p_truncated:truncated }),
    deleteFile: ({ id, version, confirmed = false }) => rpc('file_delete', { p_id:id,p_expected_version:version,p_confirmed:confirmed }),
    searchFiles: ({ query, projectId = null, limit = 10 }) => rpc('file_search', { p_query:query,p_project_id:projectId,p_limit:limit }),
    startRun: ({ threadId, expectedThreadVersion, requestId, mode = 'work', text = '', attachmentIds = [], routing, projectId = null, projectVersion = null, connectionIds = [] }) => rpc('run_start', { p_thread_id:threadId,p_expected_thread_version:expectedThreadVersion,p_request_id:requestId,p_mode:mode,p_text:text,p_attachment_ids:attachmentIds,p_routing:routing,p_project_id:projectId,p_project_version:projectVersion,p_connection_ids:connectionIds }),
    // The whole conversation can be megabytes. Ask for the state alone unless
    // the messages are needed.
    getRun: ({ runId }) => rpc('run_get', { p_run_id:runId }),
    getRunState: ({ runId }) => rpc('run_state', { p_run_id:runId }),
    runByRequest: ({ requestId }) => rpc('run_by_request', { p_request_id:requestId }),
    listRuns: ({ threadId = null, limit = 30, runnable = false } = {}) => rpc('run_list', { p_thread_id:threadId,p_limit:limit,p_runnable:runnable }),
    listThreads: () => rpc('list_threads'),
    getThread: ({ threadId }) => rpc('get_thread', { p_thread_id:threadId }),
    scheduleThread: ({ threadId, title }) => rpc('schedule_thread', { p_thread_id:threadId,p_title:title }),
    claimRun: ({ runId, workerId }) => rpc('run_claim', { p_run_id:runId,p_worker_id:workerId }),
    checkpointRun: ({ runId, leaseToken, leaseEpoch, state, checkpoint = {}, messages = [], events = [] }) => rpc('run_checkpoint', { p_run_id:runId,p_lease_token:leaseToken,p_lease_epoch:leaseEpoch,p_state:state,p_checkpoint:checkpoint,p_messages:messages,p_events:events }),
    cancelRun: ({ runId, requestId }) => rpc('run_cancel', { p_run_id:runId,p_request_id:requestId }),
    listEvents: ({ runId, afterSeq = 0, limit = 100 }) => rpc('run_events', { p_run_id:runId,p_after_seq:afterSeq,p_limit:limit }),
    beginStep: ({ runId, leaseToken, leaseEpoch, stepKey, kind, name, request, effectMode = 'read_only', reserveUsd = 0 }) => rpc('step_begin', { p_run_id:runId,p_lease_token:leaseToken,p_lease_epoch:leaseEpoch,p_step_key:stepKey,p_kind:kind,p_name:name,p_request:request,p_effect_mode:effectMode,p_reserve_usd:reserveUsd }),
    finishStep: ({ runId, leaseToken, leaseEpoch, stepKey, state, result = {}, actualUsd = null }) => rpc('step_finish', { p_run_id:runId,p_lease_token:leaseToken,p_lease_epoch:leaseEpoch,p_step_key:stepKey,p_state:state,p_result:result,p_actual_usd:nullable(actualUsd) })
  };
}
module.exports = { createStudioStore, publicFile, publicRun, storeError, statementTimedOut };
