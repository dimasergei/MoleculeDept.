'use strict';

const { error, StudioError } = require('./studio-provider');

// Each public Space has its own Gradio function and positional parameters.
// Do not forward a browser session, HF credentials or private Studio context.
const spaces = [
  {
    slug: 'treadon-gemma4-e2b', name: 'Gemma 4 E2B Abliterated & Disinhibited',
    source: 'https://huggingface.co/spaces/treadon/gemma4-E2B-it-Abliterated-AND-Disinhibited-USE-THIS',
    endpoint: 'https://treadon-gemma4-e2b-it-abliterated-and-disinhibit-bf6841b.hf.space/gradio_api/call/generate',
    min: 64, cap: 512, context: 8192, limit: 'Community CPU · shared queue',
    payload: (text, cap) => [text, cap, 0]
  },
  {
    slug: 'thexxxxx-deepseek-qwen35-4b', name: 'DeepSeek V4 Pro Distill · Qwen 3.5 4B Heretic',
    source: 'https://huggingface.co/spaces/thexxxxx/deepseek-v4-pro-qwen35-4b-heretic-demo',
    endpoint: 'https://thexxxxx-deepseek-v4-pro-qwen35-4b-heretic-demo.hf.space/gradio_api/call/respond',
    min: 128, cap: 512, context: 8192, limit: 'ZeroGPU · shared daily quota',
    payload: (text, cap) => [{text, files: []}, '', cap, 0.4, 0.9, 20, false],
    chat: true
  },
  {
    slug: 'stokemctoke-qwen25-7b', name: 'Qwen 2.5 7B Instruct Abliterated',
    source: 'https://huggingface.co/spaces/stokemctoke/Qwen2.5-7B-Instruct-abliterated-demo',
    endpoint: 'https://stokemctoke-qwen2-5-7b-instruct-abliterated-demo.hf.space/gradio_api/call/chat',
    min: 64, cap: 512, context: 8192, limit: 'ZeroGPU · shared daily quota',
    payload: (text, cap) => [text, '', cap, 0.7, 0.9, 40, 1.05]
  }
];

const models = Object.freeze(spaces.map(({slug, name, context, cap, source, limit}) =>
  Object.freeze({slug, name, context, cap, source, limit})));
const invalid = () => error(502, 'PROVIDER_RESPONSE', 'The public Space returned an invalid reply.');
const unavailable = () => error(503, 'FREE_CAPACITY_UNAVAILABLE', 'The public Space is unavailable or its free quota is exhausted. Try later or choose another model.', true);

async function read(response, signal, stream = false) {
  const type = response.headers.get('content-type') || '';
  if (!response.ok || !response.body || !(stream ? /^text\/event-stream\b/i : /^application\/json\b/i).test(type)) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 402) error(402, 'PROVIDER_CREDITS', 'The Space requires payment. Studio stopped the free-only request.');
    if (!response.ok) unavailable();
    invalid();
  }
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal:true});
  const cancel = () => { void reader.cancel().catch(() => {}); };
  let received = 0, buffer = '';
  signal.addEventListener('abort', cancel, {once:true});
  try {
    while (!signal.aborted) {
      const {done, value} = await reader.read();
      if (!done && (received += value.byteLength) > (stream ? 4194304 : 4096)) invalid();
      buffer += decoder.decode(value, {stream: !done});
      if (!stream && done) return JSON.parse(buffer);
      if (stream) {
        // Gradio sends cumulative snapshots and optional private metadata.
        // Only the final complete event may contribute an assistant message.
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = done ? '' : frames.pop();
        for (const frame of frames) {
          const lines = frame.split(/\r?\n/);
          const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
          if (event === 'error') unavailable();
          if (event !== 'complete') continue;
          return JSON.parse(lines.filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n'));
        }
        if (buffer.length > 262144) invalid();
      }
      if (done) break;
    }
    unavailable();
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}

// Gradio exposes a single text field on all three Spaces. Quote older messages
// so embedded newlines can't impersonate turn boundaries. Never send metadata.
function quoteWithin(text, bytes) {
  const quoted = JSON.stringify(text);
  if (Buffer.byteLength(quoted) <= bytes) return quoted;
  let prefix = '';
  bytes -= Buffer.byteLength('"…"');
  for (const character of text) {
    bytes -= Buffer.byteLength(JSON.stringify(character)) - 2;
    if (bytes < 0) break;
    prefix += character;
  }
  return JSON.stringify(prefix + '…');
}

function chatPrompt(messages, limit) {
  if (!Array.isArray(messages) || messages.length % 2 !== 1 ||
      messages.findIndex((m, i) => m?.role !== (i % 2 ? 'assistant' : 'user') ||
        typeof m.content !== 'string' || !m.content.trim() || m.tool_calls?.length || m.tool_call_id) !== -1)
    error(400, 'PROVIDER_PARAMETER_MISMATCH', 'Public Spaces accept text conversations in Chat.');
  const current = messages.at(-1).content;
  if (Buffer.byteLength(current) > limit) error(413, 'CONTEXT_TOO_LARGE', 'Use a shorter message for this Space.');
  if (messages.length === 1) return current;
  const header = 'Previous conversation:\n', latest = '\nCurrent request:\n' + current;
  const pair = (user, assistant) => 'User: ' + user + '\nAssistant: ' + assistant + '\n';
  let remaining = limit - Buffer.byteLength(header + latest), history = '';
  for (let i = messages.length - 3; i >= 0; i -= 2) {
    const question = messages[i].content, answer = messages[i + 1].content;
    const turn = pair(JSON.stringify(question), JSON.stringify(answer));
    const size = Buffer.byteLength(turn);
    if (size > remaining) {
      // Keep the most recent question even after an unusually long reply.
      // Older turns are dropped as whole pairs, never as orphaned responses.
      const budget = remaining - Buffer.byteLength(pair('', ''));
      if (!history && budget >= 64) {
        const reserve = Math.min(Buffer.byteLength(JSON.stringify(answer)), 512, Math.floor(budget / 3));
        const user = quoteWithin(question, budget - reserve);
        history = pair(user, quoteWithin(answer, budget - Buffer.byteLength(user)));
      }
      break;
    }
    history = turn + history;
    remaining -= size;
  }
  return history ? header + history + latest : current;
}

async function streamTurn({route, messages, tools = [], signal, onEvent}, deps = {}) {
  const space = spaces.find(item => route?.model_id === 'free/hfspace/' + item.slug);
  if (!space) error(400, 'MODEL_UNAVAILABLE', 'Choose an available public Space.');
  if (route.provider !== 'free' || route.cost_kind !== 'free' || route.policy?.mode !== 'fixed_free' ||
      route.policy.model_id !== route.model_id || route.policy.allow_paid !== false || route.policy.budget_usd !== 0 ||
      route.model?.id !== route.model_id || route.model.free !== true || route.model.available !== true)
    error(403, 'PAID_MODEL_BLOCKED', 'Select a free public Space explicitly.');
  if (!Number.isSafeInteger(route.max_tokens) || route.max_tokens < space.min)
    error(400, 'INVALID_ROUTING', 'Choose a valid output limit for this Space.');
  if (!Array.isArray(tools) || tools.length)
    error(400, 'PROVIDER_PARAMETER_MISMATCH', 'Public Spaces accept text conversations in Chat.');
  const prompt = chatPrompt(messages, space.context - space.cap - 128);
  const timeout = AbortSignal.timeout(150000);
  const stop = signal ? AbortSignal.any([signal,timeout]) : timeout;
  const send = deps.fetchImpl || fetch;
  const options = {redirect:'error', credentials:'omit', signal:stop};
  let text;
  try {
    stop.throwIfAborted();
    const ticket = await read(await send(space.endpoint, {
      ...options, method:'POST', headers:{Accept:'application/json', 'Content-Type':'application/json'},
      body:JSON.stringify({data:space.payload(prompt,Math.min(space.cap,route.max_tokens))})
    }),stop);
    stop.throwIfAborted();
    if (typeof ticket?.event_id !== 'string' || !/^[a-f0-9]{32}$/.test(ticket.event_id)) invalid();
    const data = await read(await send(space.endpoint + '/' + ticket.event_id, {
      ...options, method:'GET', headers:{Accept:'text/event-stream'}
    }),stop,true);
    stop.throwIfAborted();
    if (!Array.isArray(data)) invalid();
    text = data[0];
    if (space.chat) {
      if (!Array.isArray(text)) invalid();
      const replies = text.filter(m => m?.role === 'assistant' && !Object.keys(m.metadata || {}).length);
      if (replies.length !== 1) invalid();
      text = replies[0].content;
    }
    if (typeof text !== 'string' || !text.trim()) invalid();
    text = text.replace(/\u0000/g,'\ufffd');
    if (Buffer.byteLength(text) > 64000) invalid();
  } catch (e) {
    if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
    if (e instanceof StudioError) throw e;
    unavailable();
  }
  await onEvent?.({type:'text_delta',text});
  if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
  return {assistant:{role:'assistant',provider:'free',model:route.model_id,content:text},
    usage:{}, generation_id:null, actual_model:route.model_id, finish_reason:'stop'};
}

module.exports = {models, streamTurn};
