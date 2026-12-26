'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const mcp = require('../lib/studio-mcp'), elicitation = require('../lib/studio-elicitation'), vault = require('../lib/studio-crypto');
const endpoint = 'https://gmailmcp.googleapis.com/mcp/v1';
const requestState = '{"elicitationId":"synthetic-private-id","requestBinding":"synthetic-private-binding"}';
const inputResult = () => ({ resultType: 'input_required', requestState, inputRequests: { approval_choice: { method: 'elicitation/create', params: { mode: 'form', message: '**Fixture message**\nTo: recipient@example.test', requestedSchema: { type: 'object', properties: { approval_choice: { type: 'string', title: 'Allow this action?', enum: ['ALLOW_ONCE', 'ALLOW_AUDIENCE_ALWAYS', 'DENY_ONCE'], enumNames: ['Allow once', 'Always allow for this recipient', "Don't allow"] } }, required: ['approval_choice'] } } } } });
const accepted = { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE' } } };
const env = { STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 12).toString('base64url') }, deps = { env, actor: { owner_hash: 'a'.repeat(64) }, run_id: 'fixture-run', step_id: 'fixture-step' };
const record = { key: 'fixture-connection', value: { endpoint, auth_type: 'oauth', authorization_id: 'fixture-grant', secret: 'credential-envelope' } };

test('Gmail stateless requests preserve routing headers through discovery, pagination and confirmation for JSON and SSE', async () => {
  for (const sse of [false, true]) {
    const requests = [];
    const request = async (url, options) => {
      assert.equal(url, endpoint); assert.equal(options.method, 'POST'); assert.equal(options.headers['MCP-Protocol-Version'], '2026-07-28'); assert.equal(options.headers.Authorization, 'Bearer fixture-token'); assert.equal(options.headers['Mcp-Session-Id'], undefined);
      const body = JSON.parse(options.body); requests.push(body);
      // Google's stateless endpoint rejects missing or mismatched routing headers before processing the request.
      if (options.headers['Mcp-Method'] !== body.method || (body.method === 'tools/call' && options.headers['Mcp-Name'] !== body.params.name)) {
        return { status: 400, headers: { 'content-type': 'application/json' }, text: JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32020, message: 'Header mismatch' } }) };
      }
      assert.equal(options.headers['Mcp-Name'], body.method === 'tools/call' ? 'send_message' : undefined);
      assert.deepEqual(body.params._meta['io.modelcontextprotocol/clientCapabilities'], { elicitation: { form: {} } });
      let result;
      if (body.method === 'server/discover') result = { _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'Gmail', version: '1' } } };
      else if (body.method === 'tools/list') result = body.params.cursor
        ? { tools: [{ name: 'read_message', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] }
        : { tools: [{ name: 'send_message', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } }], nextCursor: 'fixture-page-2' };
      else result = body.params.inputResponses ? { resultType: 'complete', content: [{ type: 'text', text: 'Fixture complete.' }] } : inputResult();
      const text = JSON.stringify({ jsonrpc: '2.0', id: body.id, result });
      return { status: 200, headers: { 'content-type': sse ? 'text/event-stream' : 'application/json' }, text: sse ? 'data: ' + text + '\n\n' : text };
    };
    const config = { endpoint, access_token: 'fixture-token' };
    const tools = await mcp.listTools(config, { request }); assert.deepEqual(tools.tools.map(tool => tool.name), ['send_message', 'read_message']); assert.equal(tools.server.name, 'Gmail');
    assert.equal(requests[2].params.cursor, 'fixture-page-2');
    const args = { to: 'recipient@example.test', body: 'Synthetic test only.' };
    const pending = await mcp.callTool(config, 'send_message', args, { request }); assert.equal(pending.input_required, true); assert.equal(pending.request_state, requestState);
    assert.equal(requests.filter(row => row.method === 'tools/call').length, 1, 'No automatic confirmation');
    const final = await mcp.callTool(config, 'send_message', args, { request, provider_response: { request_state: requestState, input_responses: accepted } });
    assert.equal(final.content[0].text, 'Fixture complete.');
    const retried = requests.at(-1).params; assert.equal(retried.requestState, requestState); assert.deepEqual(retried.inputResponses, accepted); assert.deepEqual(retried.arguments, args); assert.equal(retried._meta.requestState, undefined);
    assert.deepEqual(requests.map(row => row.method), ['server/discover', 'tools/list', 'tools/list', 'server/discover', 'tools/call', 'server/discover', 'tools/call']);
  }
});

test('confirmation continuation is encrypted and bound to owner, run, step, grant, endpoint and exact arguments', () => {
  const args = { z: 'recipient@example.test', a: { second: 2, first: 1 } }, input = elicitation.parse(inputResult());
  const created = elicitation.create(input, record, 'send_message', args, deps);
  assert.doesNotMatch(JSON.stringify(created), /synthetic-private-id|synthetic-private-binding|requestState|request_state/);
  assert.deepEqual(created.provider_confirmation.forms, input.forms);
  const continuation = { ...created.provider_continuation, input_responses: accepted };
  const resumed = elicitation.resume(continuation, record, 'send_message', { a: { first: 1, second: 2 }, z: 'recipient@example.test' }, deps);
  assert.equal(resumed.request_state, requestState); assert.deepEqual(resumed.input_responses, accepted); assert.equal(resumed.denied, false);
  for (const [row, name, changedArgs, context] of [
    [{ ...record, key: 'other' }, 'send_message', args, deps],
    [{ ...record, value: { ...record.value, endpoint: 'https://other.example.test/mcp' } }, 'send_message', args, deps],
    [{ ...record, value: { ...record.value, authorization_id: 'new-grant' } }, 'send_message', args, deps],
    [record, 'forward_message', args, deps], [record, 'send_message', { ...args, z: 'other@example.test' }, deps],
    [record, 'send_message', args, { ...deps, run_id: 'other-run' }], [record, 'send_message', args, { ...deps, step_id: 'other-step' }],
    [record, 'send_message', args, { ...deps, actor: { owner_hash: 'b'.repeat(64) } }]
  ]) assert.throws(() => elicitation.resume(continuation, row, name, changedArgs, context));
  const context = deps.actor.owner_hash + ':provider-confirmation:' + deps.run_id + ':' + deps.step_id, expired = vault.open(continuation.sealed, context, env); expired.expires_at = '2000-01-01T00:00:00.000Z';
  assert.throws(() => elicitation.resume({ ...continuation, sealed: vault.seal(expired, context, env) }, record, 'send_message', args, deps), /expired/);
});

test('only offered approval choices are accepted; decline/cancel do not carry content', () => {
  const forms = elicitation.parse(inputResult()).forms;
  for (const value of [
    { approval_choice: { action: 'accept', content: { approval_choice: 'DENY_ONCE' } } },
    { approval_choice: { action: 'decline' } }, { approval_choice: { action: 'cancel' } }
  ]) assert.equal(elicitation.validateResponses(forms, value).denied, true);
  for (const value of [{}, { extra: { action: 'accept' } }, { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_TOOL_ALWAYS' } } }, { approval_choice: { action: 'decline', content: {} } }, { approval_choice: { action: 'accept', content: { approval_choice: 'ALLOW_ONCE', hidden: true } } }]) assert.throws(() => elicitation.validateResponses(forms, value));
  for (const mutate of [
    result => { result.inputRequests.approval_choice.params.mode = 'url'; },
    result => { result.inputRequests.approval_choice.params.requestedSchema.properties.approval_choice.type = 'password'; },
    result => { result.inputRequests.approval_choice.params.requestedSchema.properties.secret = { type: 'string' }; },
    result => { result.inputRequests.approval_choice.params.requestedSchema.properties.approval_choice.enum = ['ALLOW_ONCE']; },
    result => { result.inputRequests.approval_choice.params.message = 'x'.repeat(12001); }
  ]) { const input = inputResult(); mutate(input); assert.throws(() => elicitation.parse(input), { code: 'MCP_CONFIRMATION_UNSUPPORTED' }); }
});

test('Google denial is recognized without treating an administrative block as owner consent', () => {
  assert.equal(elicitation.providerDenied({ isError: true, content: [{ type: 'text', text: 'Action canceled. The user declined the confirmation request.' }] }), true);
  assert.equal(elicitation.providerDenied({ isError: true, _meta: { 'google.com/error': { details: [{ reason: 'UserDeniedAction' }] } } }), true);
  assert.equal(elicitation.providerDenied({ isError: true, _meta: { 'google.com/error': { details: [{ reason: 'AdminPolicyBlock' }] } } }), false);
});
test('The question of Google carries the name of the connection it is about', () => {
  for (const name of ['Private mailbox', 'moleculedept.partners@gmail.com']) assert.equal(elicitation.create(elicitation.parse(inputResult()), { ...record, value: { ...record.value, name } }, 'send_message', { to: 'a@example.test' }, deps).provider_confirmation.account, name);
});
