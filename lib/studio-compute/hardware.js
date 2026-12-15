'use strict';

// Only operator-reviewed measurements and provider offers enter this planner.
// All reservation comparisons use whole microdollars. A quote cannot authorize a purchase.
const MiB = 1024 ** 2;
const MAX_GPU_COUNT = 16;

function bounded(value, min, max, field) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError('Invalid ' + field);
  return value;
}

function micros(dollars) {
  if (!Number.isFinite(dollars) || dollars < 0 || dollars > 1000000) throw new RangeError('Invalid rate');
  // Round fractional microdollars up without floating-point multiplication at the boundary.
  const fixed = dollars.toFixed(6);
  return Number(fixed.replace('.', '')) + Number(Number(fixed) < dollars);
}

function memory(spec, count = 1) {
  bounded(count, 1, MAX_GPU_COUNT, 'GPU count');
  const input = (key, max) => bounded(spec[key] ?? 0, 0, max, key);
  const requested = input('minimumMiB', 1048576);
  const parameters = input('parameters', 2e12);
  const bits = input('bitsPerParameter', 64);
  const batch = bounded(spec.batch ?? 1, 1, 512, 'batch');
  const concurrent = bounded(spec.concurrent ?? 1, 1, 128, 'concurrent');
  const context = input('context', 4e6);
  const width = input('width', 32768), height = input('height', 32768);
  const frames = bounded(spec.frames ?? 1, 1, 20000, 'frames');
  const weights = Math.max(input('weightBytes', 4e12), Math.ceil(parameters * bits / 8));
  const cache = input('cacheBytesPerToken', 1e9);
  const pixels = input('bytesPerPixel', 1e6);
  const workspace = input('workspaceMiB', 1048576);
  if (!weights && !requested) throw new RangeError('Missing measured memory or weight size');
  if (parameters && !bits && !spec.weightBytes) throw new RangeError('Missing quantization');
  if (!!width !== !!height || (!requested && ((context && !cache) || (width && !pixels)))) {
    throw new RangeError('Missing workload-specific memory measurement');
  }
  // No pooling by default. Explicit per-card peak measurements cover uneven
  // layer placement, replicas, activations, and communication buffers.
  const perItem = context * cache + width * height * frames * pixels;
  const activation = perItem * batch * concurrent;
  if (!Number.isSafeInteger(activation+weights)) throw new RangeError('Memory overflow');
  const headroom = bounded(spec.headroomPercent ?? 15, 0, 100, 'headroom');
  if (count > 1) {
    const peaks = spec.parallel?.[count]?.peakMiB;
    if (!['tensor','pipeline','data'].includes(spec.parallel?.[count]?.mode) ||
        !Array.isArray(peaks) || peaks.length !== count || !peaks.every(n => Number.isSafeInteger(n) && n>0 && n<=1048576)) {
      throw new RangeError('Unverified parallel placement');
    }
    // Every data-parallel replica carries the entire model. The busiest
    // replica must also fit its share of *whole* samples, including the odd
    // final one. Tensor and pipeline placements still require measured peaks.
    const replicated=spec.parallel[count].mode==='data';
    const bytes=replicated?weights+perItem*Math.ceil(batch*concurrent/count):Math.ceil((weights+activation)/count);
    const floor=replicated?requested:0;
    return Math.ceil(Math.max(...peaks,floor,bytes/MiB+workspace) * (100 + headroom) / 100);
  }
  return Math.ceil(Math.max(requested, workspace + (weights + activation) / MiB) * (100 + headroom) / 100);
}

function quote(offers, workload, limits) {
  const ceiling = bounded(limits.budgetMicros, 1, 100e6, 'job budget');
  const deadline = bounded(limits.maxSeconds, 1, 86400, 'runtime');
  const disk = bounded(limits.diskMicros ?? 0, 0, ceiling, 'storage');
  const extra = bounded(limits.extraMicros ?? 0, 0, ceiling, 'other fees');
  const rates = limits.authorized;
  if (!Array.isArray(rates) || !Array.isArray(offers)) throw new TypeError('Hardware authorization required');
  const choices = [];
  for (const offer of offers) {
    if (!offer || typeof offer.id!=='string' || !/^[A-Za-z0-9 ._()+-]{1,120}$/.test(offer.id) ||
        !Number.isInteger(offer.memoryMiB) || !Number.isSafeInteger(offer.count) ||
        !['High','Medium','Low'].includes(offer.stock) || !Number.isFinite(offer.hourly) || offer.hourly<=0 ||
        offer.hourly>10000 || !['per_card','total'].includes(offer.rateUnit)) continue;
    if (limits.region && offer.region!==limits.region) continue;
    const reviewed = rates.find(r=>r.id===offer.id && r.count===offer.count);
    if (!reviewed || !Number.isSafeInteger(reviewed.seconds) || reviewed.seconds<1 ||
        reviewed.seconds>deadline || !Number.isFinite(reviewed.maxHourly) || reviewed.maxHourly<=0) continue;
    if (workload.architectures?.length && !workload.architectures.includes(reviewed.architecture)) continue;
    if (offer.architecture && offer.architecture!==reviewed.architecture) continue;
    let required;
    try { required = memory(workload,offer.count); } catch { continue; }
    if (required>offer.memoryMiB) continue;
    const hourly = micros(offer.hourly) * (offer.rateUnit==='per_card' ? offer.count : 1);
    if (hourly>micros(reviewed.maxHourly)) continue;
    const cost = seconds=>Math.ceil(hourly*seconds/3600) + disk + extra;
    if (cost(deadline)>ceiling) continue;
    choices.push({
      id:offer.id,count:offer.count,stock:offer.stock,requiredMiB:required,memoryMiB:offer.memoryMiB,
      hourlyMicros:hourly,expectedSeconds:reviewed.seconds,estimatedMicros:cost(reviewed.seconds),
      maximumMicros:cost(deadline),storageMicros:disk,otherMicros:extra,
      region:limits.region||offer.region||null
    });
  }
  return choices.sort((a,b)=>a.estimatedMicros-b.estimatedMicros || a.maximumMicros-b.maximumMicros ||
    a.count-b.count || a.id.localeCompare(b.id))[0] || null;
}
module.exports={memory,micros,quote};
