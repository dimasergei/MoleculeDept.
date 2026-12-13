from pathlib import Path

provider_path = Path('lib/studio-provider.js')
provider = provider_path.read_text()
old = """async function catalog(deps = {}, signal) {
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
new = """async function catalog(deps = {}, signal) {
  const env=deps.env||process.env, openai=require('./studio-openai'), scope=deps.catalogProvider, requireRunnable=deps.requireRunnable===true;
  if(scope==='openai')return openai.catalog(deps,signal);
  // A Venice-only catalogue can remain visibility-first for the picker and
  // diagnostics. Execution opts into the independent account-access check.
  if(scope==='venice'||!openai.key(env))return requireRunnable?runnableVeniceCatalog(deps,signal):veniceCatalog(deps,signal);
  // In a dual-provider installation this function is the routing catalogue.
  // Broad picker visibility comes from discoverProviders(), which intentionally
  // retains unavailable rows and their provider status.
  const found=await discoverProviders(deps,signal), wanted=new Set(scope==='both'||!scope?['venice','openai']:[scope]);
  const connected=new Set(found.providers.filter(item=>item.connected&&wanted.has(item.id)).map(item=>item.id));
  const models=found.models.filter(model=>connected.has(model.provider==='openai'?'openai':'venice'));
  if(!models.length){const failure=found.providers.find(item=>wanted.has(item.id)&&item.configured&&item.error)?.error;error(503,failure?.code||'MODEL_UNAVAILABLE',failure?.message||'No configured model provider is available.',failure?.retryable);}
  return models;
}
"""
if provider.count(old) != 1:
    raise SystemExit(f'Expected one dual-provider catalogue block, found {provider.count(old)}.')
provider_path.write_text(provider.replace(old, new))

test_path = Path('tests/studio-provider-catalog-visibility.test.cjs')
tests = test_path.read_text()
marker = "test('dual-provider picker keeps unavailable Venice visible while routing returns only connected models'"
if marker not in tests:
    tests += r"""

test('dual-provider picker keeps unavailable Venice visible while routing returns only connected models', async () => {
  const deps = {
    env: { VENICE_API_KEY: 'synthetic-venice-key', OPENAI_API_KEY: 'synthetic-openai-key' },
    fetchImpl: async url => {
      const target = new URL(url);
      if (target.hostname === 'api.venice.ai' && target.pathname === '/api/v1/models') {
        return json({ data: [raw('deepseek-v4-1-flash-uncensored')] });
      }
      if (target.hostname === 'api.venice.ai' && target.pathname === '/api/v1/api_keys/rate_limits') {
        return json({ data: {
          accessPermitted: false, apiTier: { id: 'free', isCharged: false },
          balances: { USD: 0, DIEM: 0, BUNDLED_CREDITS: 0 }
        } });
      }
      if (target.hostname === 'api.openai.com' && target.pathname === '/v1/models') {
        return json({ data: [{ id: 'gpt-6.2-astra' }] });
      }
      throw new Error('Unexpected provider URL: ' + url);
    }
  };
  const visible = await provider.discoverProviders(deps);
  assert.deepEqual(visible.models.map(row => row.id).sort(), [
    'deepseek-v4-1-flash-uncensored', 'openai/gpt-6.2-astra'
  ]);
  assert.equal(visible.providers.find(row => row.id === 'venice').connected, false);
  assert.equal(visible.providers.find(row => row.id === 'openai').connected, true);

  const runnable = await provider.catalog(deps);
  assert.deepEqual(runnable.map(row => row.id), ['openai/gpt-6.2-astra']);

  const veniceVisible = await provider.catalog({ ...deps, catalogProvider: 'venice' });
  assert.deepEqual(veniceVisible.map(row => row.id), ['deepseek-v4-1-flash-uncensored']);
});
"""
    test_path.write_text(tests)
