'use strict';

const {provider}=require('./studio-compute/runpod-api');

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
  let client;
  try {client=provider({key,fetchImpl});} catch {return {status:'unavailable'};}
  const end=new Date();
  const billing=async type=>(await client.billing(type,signal)).reduce((total,r)=>total+r.totalAmount,0);
  const inventory=client.cards(1,'POD',signal).then(cards=>selectGpu(cards.filter(c=>c.secure===true).map(c=>({
    id:c.id,memoryInGb:c.memory,lowestPrice:{stockStatus:({LOW:'Low',MEDIUM:'Medium',HIGH:'High'})[c.availability],
      uninterruptablePrice:c.price?.secure,availableGpuCounts:c.maxCount?.secure>=1?[1]:[]}
  })),limits));
  const [gpu, pods, endpoints, volumes] = await Promise.allSettled([
    inventory, billing('pods'), billing('serverless'), billing('network-volumes')
  ]);
  return { status: gpu.status === 'fulfilled' ? 'checked' : 'unavailable',
    offer: gpu.value ?? null, asOf: end.toISOString(),
    billed: { pods: pods.value ?? null, endpoints: endpoints.value ?? null, volumes: volumes.value ?? null } };
}

module.exports = { inspect, selectGpu };
