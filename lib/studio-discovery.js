'use strict';

// Public metadata only. A candidate never grants execution or installation rights.
const tasks = new Set(['text-generation','text-to-image','image-to-image','text-to-video',
  'image-to-video','automatic-speech-recognition','text-to-speech','text-to-audio',
  'audio-classification','feature-extraction','image-classification']);

async function discover(task, {fetchImpl = fetch} = {}) {
  if (!tasks.has(task)) return {status:'unsupported'};
  const url = new URL('https://huggingface.co/api/models');
  url.search = new URLSearchParams({pipeline_tag:task,sort:'downloads',direction:'-1',limit:'20',full:'true'});
  try {
    const response = await fetchImpl(url.href,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw Error();
    const rows = await require('./studio-response-limit').metadata(response);
    if (!Array.isArray(rows)) throw Error();
    const candidates = new Map();
    for (const row of rows.slice(0,20)) {
      if (row?.pipeline_tag !== task || row.private !== false || row.gated !== false || row.disabled ||
          typeof row.id !== 'string' || !/^[\w-][\w.-]{0,95}\/[\w-][\w.-]{0,95}$/.test(row.id) ||
          typeof row.sha !== 'string' || !/^[a-f0-9]{40}$/.test(row.sha)) continue;
      const tags = Array.isArray(row.tags) ? row.tags : [];
      const licenses = tags.filter(t => typeof t === 'string' && /^license:[a-z0-9.+-]{1,60}$/i.test(t));
      candidates.set(row.id, {id:row.id, revision:row.sha, task, provider:'huggingface',
        license:licenses.length === 1 ? licenses[0].slice(8) : null,
        source:'https://huggingface.co/' + row.id + '/tree/' + row.sha});
    }
    const found=[...candidates.values()];
    const {candidate}=require('./studio-compute/registry');
    return {status:'checked',candidates:found,models:found.map(candidate).filter(Boolean)};
  } catch { return {status:'unavailable'}; }
}
module.exports = {discover};
