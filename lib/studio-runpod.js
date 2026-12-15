'use strict';

// RunPod GraphQL manage-pods (stock status) and REST v1 billing.
// Fixed destinations only. Never propagate upstream errors, request URLs or raw records.
const query = `query StudioInventory {
  gpuTypes {
    id memoryInGb
    lowestPrice(input: {gpuCount: 1, secureCloud: true}) {
      stockStatus uninterruptablePrice availableGpuCounts
    }
  }
}`;

function selectGpu(rows, { memory, minutes, cents }) {
  if (![memory, minutes, cents].every(n => Number.isSafeInteger(n) && n > 0) ||
      memory > 1024 || minutes > 1440 || cents > 1000000) throw Error('Invalid limits');
  if (!Array.isArray(rows)) throw Error('Invalid catalogue');
  const offers = [];
  for (const row of rows) {
    const p = row?.lowestPrice;
    if (!Number.isInteger(row?.memoryInGb) || row.memoryInGb < memory ||
        typeof row.id !== 'string' || !/^[a-zA-Z0-9 ._()+-]{1,120}$/.test(row.id) ||
        !['Low','Medium','High'].includes(p?.stockStatus) ||
        !Array.isArray(p.availableGpuCounts) || !p.availableGpuCounts.includes(1) ||
        !Number.isFinite(p.uninterruptablePrice) || p.uninterruptablePrice <= 0) continue;
    const hourly = p.uninterruptablePrice;
    const estimatedCents = Math.ceil(Math.ceil(hourly * 1e6) * minutes / 600000);
    if (estimatedCents <= cents) offers.push({ id: row.id, memory: row.memoryInGb,
      stock: p.stockStatus, hourly, estimatedCents });
  }
  return offers.sort((a,b) => a.hourly - b.hourly || b.memory - a.memory || a.id.localeCompare(b.id))[0] || null;
}

async function inspect(params, { env, fetchImpl = fetch }) {
  const key = env.RUNPOD_API_KEY?.trim();
  if (!key) return { status: 'unconfigured' };
  const limits = Object.fromEntries(['memory','minutes','cents'].map(k => [k, Number(params.get(k))]));
  try { selectGpu([], limits); } catch { return { status: 'invalid_limits' }; }
  const signal = AbortSignal.timeout(8000);
  async function request(url, init) {
    const response = await fetchImpl(url, { ...init, signal, redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw Error('Provider unavailable');
    return require('./studio-response-limit').metadata(response);
  }
  const end = new Date();
  const start = new Date(end.getTime() - 86400000);
  const period = new URLSearchParams({ startTime: start.toISOString(), endTime: end.toISOString(), bucketSize: 'hour' });
  const billing = async type => {
    const rows = await request('https://rest.runpod.io/v1/billing/' + type + '?' + period,
      { headers: { Authorization: 'Bearer ' + key } });
    if (!Array.isArray(rows) || !rows.every(r => Number.isFinite(r?.amount) && r.amount >= 0)) throw Error('Invalid bill');
    const total = rows.reduce((sum,r) => sum + r.amount, 0);
    return Number.isFinite(total) ? total : null;
  };
  const inventory = request('https://api.runpod.io/graphql?api_key=' + encodeURIComponent(key), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query })
  }).then(result => {
    if (result.errors?.length || !result.data?.gpuTypes?.length) throw Error('Invalid inventory');
    return selectGpu(result.data.gpuTypes, limits);
  });
  const [gpu, pods, endpoints, volumes] = await Promise.allSettled([
    inventory, billing('pods'), billing('endpoints'), billing('networkvolumes')
  ]);
  return { status: gpu.status === 'fulfilled' ? 'checked' : 'unavailable',
    offer: gpu.value ?? null, asOf: end.toISOString(),
    billed: { pods: pods.value ?? null, endpoints: endpoints.value ?? null, volumes: volumes.value ?? null } };
}

module.exports = { inspect, selectGpu };
