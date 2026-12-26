'use strict';
const { createHash } = require('node:crypto');
const network = require('./studio-network');
const vault = require('./studio-crypto');
// Only these Google Workspace servers use the stateless form protocol.
// Derive the displayed provider from the saved endpoint, never server text.
const workspaceProviders = new Map([
  ['https://gmailmcp.googleapis.com/mcp/v1', 'Gmail'],
  ['https://gmailmcp.googleapis.com/mcp/v1/', 'Gmail'],
  ['https://drivemcp.googleapis.com/mcp/v1', 'Google Drive'],
  ['https://calendarmcp.googleapis.com/mcp/v1', 'Google Calendar']
]);
function workspaceProvider(endpoint) { return workspaceProviders.get(endpoint); }
const CHOICES = new Set(['ALLOW_ONCE', 'DENY_ONCE', 'ALLOW_TOOL_ALWAYS', 'ALLOW_RESOURCE_ALWAYS', 'ALLOW_AUDIENCE_ALWAYS', 'ALLOW_OWNER_ALWAYS']);
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;
const TTL_MS = 10 * 60 * 1000;
const hash = value => createHash('sha256').update(JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)).digest('hex');
function fail(message = 'The service requested an unsupported confirmation. No action was performed.') { return Object.assign(network.problem('MCP_CONFIRMATION_UNSUPPORTED', message, 409), { effect_not_started: true }); }
function text(value, max) { if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw fail(); return value; }
function formsFrom(requests) {
  if (!requests || typeof requests !== 'object' || Array.isArray(requests)) throw fail();
  const entries = Object.entries(requests); if (!entries.length || entries.length > 4) throw fail();
  return entries.map(([id, request]) => {
    if (!ID.test(id) || request?.method !== 'elicitation/create' || request.params?.mode !== 'form') throw fail();
    const schema = request.params.requestedSchema, properties = schema?.properties;
    if (schema?.type !== 'object' || !properties || typeof properties !== 'object' || Array.isArray(properties) || Object.keys(properties).length !== 1) throw fail();
    const [key, field] = Object.entries(properties)[0];
    if (!ID.test(key) || field?.type !== 'string' || !Array.isArray(field.enum) || field.enum.length < 2 || field.enum.length > 6 || new Set(field.enum).size !== field.enum.length || field.enum.some(choice => !CHOICES.has(choice)) || !field.enum.includes('DENY_ONCE')) throw fail();
    if (!Array.isArray(schema.required) || schema.required.length !== 1 || schema.required[0] !== key || (schema.additionalProperties !== undefined && schema.additionalProperties !== false)) throw fail();
    if (field.enumNames !== undefined && (!Array.isArray(field.enumNames) || field.enumNames.length !== field.enum.length)) throw fail();
    const labels = field.enum.map((choice, index) => text(field.enumNames?.[index] || choice.replaceAll('_', ' ').toLowerCase(), 160));
    return { id, message: text(request.params.message || '', 12000), schema: { type: 'object', properties: { [key]: { type: 'string', title: text(field.title || 'Allow this action?', 240), enum: [...field.enum], enumNames: labels } }, required: [key], additionalProperties: false } };
  });
}
function parse(result) {
  if (result?.resultType !== 'input_required') return null;
  const request_state = text(result.requestState, 24000); if (!request_state) throw fail();
  const forms = formsFrom(result.inputRequests);
  if (Buffer.byteLength(JSON.stringify(forms)) > 22000) throw fail();
  return { request_state, forms };
}
function validateResponses(forms, responses) {
  if (!Array.isArray(forms) || !forms.length || !responses || typeof responses !== 'object' || Array.isArray(responses) || Object.keys(responses).length !== forms.length) throw fail('Choose a response for each requested confirmation.');
  const clean = {}; let denied = false;
  for (const form of forms) {
    const response = responses[form.id];
    if (!response || typeof response !== 'object' || Array.isArray(response) || Object.keys(response).some(key => !['action', 'content'].includes(key)) || !['accept', 'decline', 'cancel'].includes(response.action)) throw fail('Choose a valid confirmation response.');
    if (response.action !== 'accept') {
      if (Object.hasOwn(response, 'content')) throw fail('Dismissed confirmations must not include a form value.');
      clean[form.id] = { action: response.action }; denied = true; continue;
    }
    const key = form.schema.required[0], field = form.schema.properties[key], content = response.content;
    if (!content || typeof content !== 'object' || Array.isArray(content) || Object.keys(content).length !== 1 || !field.enum.includes(content[key])) throw fail('Choose one of the service’s offered confirmation options.');
    clean[form.id] = { action: 'accept', content: { [key]: content[key] } }; if (content[key] === 'DENY_ONCE') denied = true;
  }
  return { responses: clean, denied };
}
function context(deps) {
  if (!deps.actor?.owner_hash || !deps.run_id || !deps.step_id) throw fail('This confirmation requires a saved Work task.');
  return deps.actor.owner_hash + ':provider-confirmation:' + deps.run_id + ':' + deps.step_id;
}
function binding(record, name, args) {
  return { connection_id: record.key, endpoint: record.value.endpoint, auth_type: record.value.auth_type, grant: record.value.authorization_id || hash(record.value.secret), name, args_hash: hash(args) };
}
function create(input, record, name, args, deps) {
  const provider = workspaceProvider(record.value.endpoint);
  if (!provider || deps.localWork) throw fail();
  const expires_at = new Date(Date.now() + TTL_MS).toISOString();
  const payload = { ...binding(record, name, args), request_state: input.request_state, forms: input.forms, expires_at };
  const sealed = vault.seal(payload, context(deps), deps.env || process.env);
  return { provider_confirmation: { kind: 'provider', provider, account: String(record.value.name || '').slice(0, 100), tool_name: name, forms: input.forms, expires_at }, provider_continuation: { sealed, expires_at } };
}
function resume(continuation, record, name, args, deps) {
  if (!workspaceProvider(record.value.endpoint) || deps.localWork) throw fail();
  const payload = vault.open(continuation?.sealed, context(deps), deps.env || process.env);
  if (!payload || !Number.isFinite(Date.parse(payload.expires_at)) || Date.parse(payload.expires_at) <= Date.now()) throw fail('This confirmation expired. Start the requested action again to get a fresh confirmation.');
  const current = binding(record, name, args);
  if (Object.entries(current).some(([key, value]) => payload[key] !== value)) throw fail('The account or requested action changed. Request a fresh confirmation before continuing.');
  const decision = validateResponses(payload.forms, continuation.input_responses);
  return { request_state: payload.request_state, input_responses: decision.responses, denied: decision.denied };
}
function providerDenied(result) {
  const reason = result?._meta?.['google.com/error']?.details?.find(item => typeof item?.reason === 'string')?.reason;
  return reason === 'UserDeniedAction' || result?.isError === true && (result.content || []).some(item => item?.type === 'text' && /Action canceled\. The user declined the confirmation request\./.test(item.text || ''));
}
module.exports = { TTL_MS, workspaceProvider, parse, formsFrom, validateResponses, create, resume, providerDenied };
