'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const providers = require('../lib/studio-standard-public');

const records = {
  kilo: { isFree: true, pricing: {prompt: '0', completion: '0', discount: 0} },
  blockrun: { billing_mode: 'free', available: true, platform_fee_percent: 0, pricing: {input: 0, output: 0} },
  grexlabs: { free: true, pricing: {prompt: '0', completion: '0'}, price_prompt_per_token: 0,
    price_completion_per_token: 0, price_prompt_per_1m: 0, price_completion_per_1m: 0 }
};
for (const [key, provider] of Object.entries(providers)) {
  test(key + ' only permits reviewed, anonymous text routes with zero live prices', () => {
    assert.equal(provider.standard, true);
    assert.equal(provider.strictModel, true);
    assert.equal(provider.signup, undefined);
    assert.equal(provider.tools, undefined);
    assert.equal(provider.discovery, '/api/v1/models');
    assert.equal(provider.chat, '/api/v1/chat/completions');
    assert.ok(provider.models.length);
    assert.equal(new Set(provider.models.map(([id]) => id)).size, provider.models.length);
    for (const [id, name, context, cap] of provider.models) {
      assert.doesNotMatch(id + ' ' + name, /auto|uncensor|abliterat|heretic|unfilter/i);
      assert.ok(context > cap && cap > 0);
      const row = {...records[key], id};
      assert.equal(provider.eligible(row), true);
      for (const field of Object.keys(records[key])) {
        const missing = {...row};
        delete missing[field];
        assert.equal(provider.eligible(missing), false);
      }
      for (const field of Object.keys(row.pricing)) {
        for (const price of [1, '0.000001', '', null, false, 'unknown']) {
          assert.equal(provider.eligible({...row, pricing: {...row.pricing, [field]: price}}), false);
        }
      }
      assert.equal(provider.eligible({...row, pricing: {...row.pricing, request: 0.01}}), false);
      for (const other of ['auto:free', 'unknown:free', id + '-paid']) {
        assert.equal(provider.eligible({...row, id: other}), false);
      }
    }
  });
}

const { streamTurn } = require('../lib/studio-free');
for (const [key, provider] of Object.entries(providers)) {
  test(key + ' checks the current price before posting and refuses substituted models', async () => {
    const [id] = provider.models[0];
    const model_id = 'free/' + key + '/' + id;
    const route = {
      model_id, model: {id: model_id, free: true, available: true}, provider: 'free',
      cost_kind: 'free', max_tokens: 128, policy: {mode: 'fixed_free', model_id, allow_paid: false, budget_usd: 0}
    };
    let record = {...records[key], id};
    let actual = id;
    let posts = 0;
    const fetchImpl = async (url, init) => {
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(new Headers(init.headers).has('authorization'), false);
      if (init.method === 'GET') {
        assert.equal(url, provider.origin + provider.discovery);
        return Response.json({ data: [record] });
      }
      assert.equal(url, provider.origin + provider.chat);
      assert.equal(init.method, 'POST');
      assert.equal(JSON.parse(init.body).model, id);
      posts++;
      assert.equal(JSON.parse(init.body).stream, provider.stream);
      if (!provider.stream) return Response.json({
        model: actual, choices: [{index: 0, message: {role: 'assistant', content: 'OK'}, finish_reason: 'stop'}]
      });
      const chunk = {model: actual, choices: [{index: 0, delta: {content: 'OK'}, finish_reason: 'stop'}]};
      return new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n', {
        headers: {'content-type': 'text/event-stream'}
      });
    };
    const run = () => streamTurn({ route, messages: [{role: 'user', content: 'Reply OK'}] }, {fetchImpl});
    assert.equal((await run()).actual_model, model_id);
    assert.equal(posts, 1);
    actual = 'substitute';
    await assert.rejects(run, {code: 'MODEL_UNAVAILABLE'});
    assert.equal(posts, 2);
    record = {...record, pricing: {...record.pricing, request: '0.01'}};
    await assert.rejects(run, {code: 'MODEL_UNAVAILABLE'});
    assert.equal(posts, 2);
  });
}
