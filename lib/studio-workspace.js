'use strict';

const { createStudioStore, publicFile } = require('./studio-store');
const { createStudioFiles, MAX_BYTES } = require('./studio-files');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const READ_ACTIONS = new Set(['projects', 'memories', 'settings', 'files']);
const WRITE_FIELDS = {
  project_save: ['id', 'version', 'name', 'instructions', 'archived'], project_delete: ['id', 'version'],
  memory_save: ['id', 'version', 'project_id', 'title', 'content'], memory_delete: ['id', 'version'],
  settings_save: ['version', 'value'], upload_init: ['request_id', 'name', 'mime', 'size', 'project_id', 'thread_id'],
  upload_complete: ['id'], file_download: ['id'], file_delete: ['id', 'version']
};
const ACTIONS = new Set([...READ_ACTIONS, ...Object.keys(WRITE_FIELDS)]);
function fail(status, code, message) { throw Object.assign(new Error(message), { status, code, studioSafe: true }); }
function uuid(value, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !UUID.test(value)) fail(400, 'INVALID_REQUEST', 'Choose a valid Studio item.');
  return value.toLowerCase();
}
function version(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum || value > 2147483646) fail(400, 'INVALID_REQUEST', 'Refresh the item before saving its changes.');
  return value;
}
function identity(body, allowNew = false) {
  if (allowNew && (body.id === null || body.id === undefined)) {
    if (body.version !== null && body.version !== undefined) fail(400, 'INVALID_REQUEST', 'A new item cannot have an existing version.');
    return { id: null, version: null };
  }
  return { id: uuid(body.id), version: version(body.version) };
}
function text(value, limit, empty = false) {
  if (typeof value !== 'string' || [...value].length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) || (!empty && !value.trim())) fail(400, 'INVALID_REQUEST', 'Check the text and its length.');
  return value;
}
function input(req, allowed) {
  if (!/^application\/json(?:;|$)/i.test(req.headers?.['content-type'] || '')) fail(415, 'JSON_REQUIRED', 'Send a JSON request.');
  let raw; try { raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}); } catch { fail(400, 'INVALID_REQUEST', 'Check the request.'); }
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 131072) fail(413, 'REQUEST_TOO_LARGE', 'This request is too large.');
  let body; try { body = JSON.parse(raw); } catch { fail(400, 'INVALID_REQUEST', 'Check the request.'); }
  if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).some(key => !allowed.includes(key))) fail(400, 'INVALID_REQUEST', 'This request contains unsupported fields.');
  return body;
}
async function handle(req, res, params, deps = {}) {
  res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Vary', 'Cookie');
  try {
    const actor = deps.actor;
    if (!actor || actor.method !== 'session' || actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' || actor.impersonating || !/^[a-f0-9]{64}$/.test(actor.owner_hash || '')) fail(403, 'ACCESS_DENIED', 'Sign in to your ADMIN workspace.');
    const action = params.get('studio');
    if (!ACTIONS.has(action)) fail(404, 'UNKNOWN_ACTION', 'Choose a supported workspace action.');
    const method = READ_ACTIONS.has(action) ? 'GET' : 'POST';
    if (req.method !== method) { res.setHeader('Allow', method); fail(405, 'METHOD_NOT_ALLOWED', 'Use ' + method + ' for this action.'); }
    const db = deps.db || require('./inventory-db').inventoryDb(), store = deps.store || createStudioStore({ db, ownerHash: actor.owner_hash });
    const files = deps.files || createStudioFiles({ store, db, ownerHash: actor.owner_hash });
    let result;
    if (action === 'projects') result = { projects: await store.listProjects() };
    else if (action === 'memories') result = { memories: await store.listMemories({ projectId: uuid(params.get('project_id'), true) }) };
    else if (action === 'settings') result = { settings: await store.getSettings() };
    else if (action === 'files') result = { files: (await store.listFiles({ projectId: uuid(params.get('project_id'), true), threadId: uuid(params.get('thread_id'), true) })).map(publicFile) };
    else {
      const body = input(req, WRITE_FIELDS[action]);
      if (action === 'project_save') {
        if (body.archived !== undefined && typeof body.archived !== 'boolean') fail(400, 'INVALID_REQUEST', 'Choose whether this project is archived.');
        result = { project: await store.saveProject({ ...identity(body, true), name: text(body.name, 120).trim(), instructions: text(body.instructions ?? '', 16000, true), archived: body.archived ?? false }) };
      } else if (action === 'project_delete') { await store.deleteProject(identity(body)); result = { deleted: true }; }
      else if (action === 'memory_save') result = { memory: await store.saveMemory({ ...identity(body, true), projectId: uuid(body.project_id, true), title: text(body.title, 120).trim(), content: text(body.content, 4000) }) };
      else if (action === 'memory_delete') { await store.deleteMemory(identity(body)); result = { deleted: true }; }
      else if (action === 'settings_save') {
        if (!body.value || typeof body.value !== 'object' || Array.isArray(body.value) || Buffer.byteLength(JSON.stringify(body.value)) > 16384) fail(400, 'INVALID_REQUEST', 'Keep workspace preferences within 16 KiB.');
        result = { settings: await store.saveSettings({ version: version(body.version, 0), value: body.value }) };
      } else if (action === 'upload_init') {
        if (!Number.isSafeInteger(body.size) || body.size < 0 || body.size > MAX_BYTES || (body.mime !== undefined && typeof body.mime !== 'string')) fail(400, 'INVALID_FILE', 'Upload a file of at most 20 MiB.');
        result = await files.beginUpload({ ...(body.request_id !== undefined ? { requestId: uuid(body.request_id) } : {}), name: text(body.name, 240), mime: body.mime, size: body.size, projectId: uuid(body.project_id, true), threadId: uuid(body.thread_id, true) });
      } else if (action === 'upload_complete') result = await files.completeUpload({ id: uuid(body.id) });
      else if (action === 'file_download') {
        result = await files.download({ id: uuid(body.id) });
        const file = result.file;
        if (file?.kind === 'artifact' && file.run_id && /^studio-[0-9a-f-]{36}\.[a-z0-9]+$/i.test(file.name)) {
          // Resolve from the stored owner/run association. The client can
          // request a file ID, never a run ID or its own expected checksum.
          const saved = await store.computeFile(file.run_id, file.id);
          if (saved.id !== file.id || saved.size !== file.size || saved.mime !== file.mime ||
              typeof saved.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(saved.sha256))
            fail(409, 'FILE_CHANGED', 'The worker file changed. Refresh Files and try again.');
          result = { ...result, sha256: saved.sha256 };
        }
      }
      else if (action === 'file_delete') result = await files.remove(identity(body));
    }
    return res.status(200).json(result);
  } catch (error) {
    const safe = error?.studioSafe === true;
    return res.status(safe ? error.status : 503).json({ code: safe ? error.code : 'WORKSPACE_UNAVAILABLE', error: safe ? error.message : 'The workspace is temporarily unavailable.' });
  }
}
module.exports = { ACTIONS, handle };
