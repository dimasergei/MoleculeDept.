#!/usr/bin/env node
'use strict';
// Answers Marketing's questions with a model from Ollama on this Mac while Venice has no credit. It only calls out: to the
// Studio site with this computer's own pass, and to Ollama on this Mac. It can write nothing and run nothing here.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const CONFIG = path.join(os.homedir(), '.pure-studio', 'device.json');
const OLLAMA = 'http://127.0.0.1:11434', MODEL = process.env.STUDIO_LOCAL_MODEL || 'fredrezones55/Qwen3.5-Uncensored-HauhauCS-Aggressive:9b';
const IDLE = 10000, BUSY = 1000, WARM = 3 * 60000;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function post(url, body, timeout, headers = {}, get = fetch) {
  const response = await get(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout), headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  if (!response.ok) throw Object.assign(Error('Request failed: ' + response.status), { status: response.status });
  return await response.json();
}
// One round: ask for a question, answer it, bring the answer back. Says whether there was one.
async function round(config, get = fetch) {
  const site = new URL(config.site); if (site.protocol !== 'https:') throw Error('Use your Studio HTTPS site.');
  const studio = (action, body) => post(site.origin + '/api/customer-config?studio=' + action, body, 30000, { Authorization: 'Bearer ' + config.device_token }, get);
  const { job } = await studio('device_model_take', { model: MODEL }); if (!job) return false;
  let text = '';
  try {
    const answer = await post(OLLAMA + '/api/chat', { model: MODEL, messages: job.messages, stream: false, think: false, format: 'json', keep_alive: '10m', options: { num_ctx: 16384, num_predict: Math.min(1500, job.max_tokens || 1200), temperature: .4 } }, 170000, {}, get);
    text = answer.message?.content || '';
  } catch (error) { process.stderr.write(new Date().toISOString() + ' Ollama did not answer: ' + error.message + '\n'); }
  await studio('device_model_answer', { id: job.id, claim: job.claim, model: MODEL, text });
  return true;
}
async function main() {
  process.stdout.write('Marketing model worker online: ' + MODEL + '\n'); let last = 0;
  for (;;) {
    try { if (await round(JSON.parse(await fs.readFile(CONFIG, 'utf8')))) last = Date.now(); await delay(Date.now() - last < WARM ? BUSY : IDLE); }
    catch (error) { process.stderr.write(new Date().toISOString() + ' ' + error.message + '\n'); await delay([401, 403].includes(error.status) ? 5 * 60000 : 15000); }
  }
}
if (require.main === module) void main();
module.exports = { round, MODEL };
