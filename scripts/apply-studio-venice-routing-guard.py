from pathlib import Path

provider_path = Path('lib/studio-provider.js')
provider = provider_path.read_text()
start = provider.index('async function catalog(deps = {}, signal) {')
end = provider.index('function supports(model, requirements = {}) {', start)
catalog = """async function runnableVeniceCatalog(deps = {}, signal) {
  // Execution routing must verify inference independently from catalogue
  // visibility. This keeps denied/out-of-credit models out of automatic
  // and fixed routes while the picker can still explain their state.
  const [limits,models]=await Promise.all([accountLimits(deps,signal),veniceCatalog(deps,signal)]);
  if(!limits.access_permitted)error(403,'PROVIDER_ACCESS','Venice API credits or inference access are required to run these models.');
  const available=models.filter(model=>!model.id.startsWith('openai/'));
  if(!available.length)error(503,'MODEL_UNAVAILABLE','No compatible Venice text models were returned.');
  return available;
}
async function catalog(deps = {}, signal) {
  const env=deps.env||process.env, openai=require('./studio-openai'), scope=deps.catalogProvider, requireRunnable=deps.requireRunnable===true;
  // Catalogue discovery remains visibility-only unless the execution path
  // explicitly asks for providers that can run a request right now.
  if(scope==='openai')return openai.catalog(deps,signal);
  if(scope==='venice'||!openai.key(env))return requireRunnable?runnableVeniceCatalog(deps,signal):veniceCatalog(deps,signal);
  const found=await discoverProviders(deps,signal);
  if(!requireRunnable){
    if(!found.models.length){const failure=found.providers.find(item=>item.configured&&item.error)?.error;error(503,failure?.code||'MODEL_UNAVAILABLE',failure?.message||'Neither model provider is available.',failure?.retryable);}
    return found.models;
  }
  const wanted=new Set(scope==='both'||!scope?['venice','openai']:[scope]);
  const connected=new Set(found.providers.filter(item=>item.connected&&wanted.has(item.id)).map(item=>item.id));
  const models=found.models.filter(model=>connected.has(model.provider==='openai'?'openai':'venice'));
  if(!models.length){const failure=found.providers.find(item=>wanted.has(item.id)&&item.configured&&item.error)?.error;error(503,failure?.code||'MODEL_UNAVAILABLE',failure?.message||'No configured model provider is available.',failure?.retryable);}
  return models;
}
"""
provider_path.write_text(provider[:start] + catalog + provider[end:])

agent_path = Path('lib/studio-agent.js')
agent = agent_path.read_text()
old_agent = "(deps.provider || provider).catalog({ ...deps, catalogProvider: catalogScope }, controller.signal)"
new_agent = "(deps.provider || provider).catalog({ ...deps, catalogProvider: catalogScope, requireRunnable: true }, controller.signal)"
if agent.count(old_agent) != 1:
    raise SystemExit(f'Expected one Studio execution catalogue call, found {agent.count(old_agent)}.')
agent_path.write_text(agent.replace(old_agent, new_agent))

client_path = Path('admin-studio.js')
client = client_path.read_text()
routing = client.index('  function routingDialog() {')
loop_start = client.index('      for (const model of choices) {', routing)
loop_end = client.index('    category.onchange = results;', loop_start)
loop = """      for (const model of choices) {
        const free = isFree(model), option = modelOption(model), providerId = model.id.startsWith('openai/') ? 'openai' : 'venice';
        const runnable = connected && providerReady(providerId);
        option.onclick = () => { if (locked() || !runnable) return; if (free) void chooseRouting({ mode: 'fixed_free', model_id: model.id }); else selectPaidModel(model); };
        option.disabled = busy || !runnable;
        if (!runnable) {
          const marker = providerId === 'venice' ? 'API credits required' : 'Unavailable', meta = option.querySelector('.st-model-capabilities');
          if (meta) meta.textContent = [meta.textContent, marker].filter(Boolean).join(' · ');
          option.title = providerId === 'venice' ? 'Venice API credits or inference access are required to run this model.' : 'OpenAI is unavailable for this model.';
        }
        option.setAttribute('aria-pressed', String(['fixed_free', 'fixed_paid'].includes(state.routing.mode) && state.routing.model_id === model.id));
        list.append(option);
      }
    }
"""
client_path.write_text(client[:loop_start] + loop + client[loop_end:])

test_path = Path('tests/studio-provider-catalog-visibility.test.cjs')
tests = test_path.read_text()
marker = "test('execution catalog blocks denied Venice inference while visibility catalog remains available'"
if marker not in tests:
    tests += r"""

test('execution catalog blocks denied Venice inference while visibility catalog remains available', async () => {
  let limitsCalls = 0, modelCalls = 0;
  const deps = {
    env: { VENICE_API_KEY: 'synthetic-venice-key' },
    fetchImpl: async url => {
      const pathname = new URL(url).pathname;
      if (pathname === '/api/v1/models') { modelCalls++; return json({ data: [raw('deepseek-v4-1-flash-1017-uncensored')] }); }
      if (pathname === '/api/v1/api_keys/rate_limits') { limitsCalls++; return json({ data: {
        accessPermitted: false, apiTier: { id: 'free', isCharged: false },
        balances: { USD: 0, DIEM: 0, BUNDLED_CREDITS: 0 }
      } }); }
      throw new Error('Unexpected provider path: ' + pathname);
    }
  };
  await assert.rejects(provider.catalog({ ...deps, catalogProvider: 'venice', requireRunnable: true }), error =>
    error.code === 'PROVIDER_ACCESS' && /API credits or inference access/i.test(error.message));
  const visible = await provider.catalog({ ...deps, catalogProvider: 'venice' });
  assert.deepEqual(visible.map(row => row.id), ['deepseek-v4-1-flash-1017-uncensored']);
  assert.equal(limitsCalls, 1, 'visibility-only catalogue never probes or weakens inference access');
  assert.equal(modelCalls, 2);
});

test('Studio picker disables every unavailable provider model and execution requires runnable providers', () => {
  const fs = require('node:fs'), path = require('node:path'), root = path.join(__dirname, '..');
  const client = fs.readFileSync(path.join(root, 'admin-studio.js'), 'utf8');
  const agent = fs.readFileSync(path.join(root, 'lib/studio-agent.js'), 'utf8');
  assert.ok(client.includes("const runnable = connected && providerReady(providerId);"));
  assert.ok(client.includes("option.disabled = busy || !runnable;"));
  assert.ok(client.includes("API credits required"));
  assert.ok(client.includes("if (locked() || !runnable) return;"));
  assert.ok(agent.includes("catalogProvider: catalogScope, requireRunnable: true"));
});
"""
    test_path.write_text(tests)
