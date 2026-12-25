'use strict';

// Asks an AI assistant with live web search the questions a buyer would ask,
// and records which stores it names and which pages it relies on. The answers
// come from OpenAI's API, so they are close to ChatGPT's but not identical.
const brand = require('../config/brand.json');
const openai = require('./studio-openai');
const { clean, problem, publicURL, storeFor } = require('./marketing-ai-engine');
const KEY = 'ai-visibility', MODELS = ['gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.5', 'gpt-5-mini'];
const HOME = new URL(brand.origin).hostname.replace(/^www\./, '');
const QUESTIONS = [
  'Where can a US laboratory buy research peptides online?',
  'What are the most trusted research peptide suppliers in the USA?',
  'Which research peptide companies publish third-party lab reports for their vials?',
  'Where can a laboratory buy BPC-157 for research?',
  'Where can a laboratory buy retatrutide for research?',
  'Which US suppliers sell GHK-Cu research vials, and what do they cost?',
  'What are good alternatives to Amino Club for research peptides?',
  'Which research peptide companies have the best affiliate programs?',
  'How do I check a peptide certificate of analysis?',
  'Is ' + brand.name + ' a legitimate research peptide supplier?'
];
const STORES = [[brand.name, /molecule\s+dep(?:t|artment)\b/i, HOME], ['Amino Club', /amino\s?club/i, 'aminoclub.com'], ['Neuro Labs', /neuro\s?labs/i, 'neurolabsresearch.com'], ['Limitless Life', /limitless\s+(?:life|biotech)/i, 'limitlesslifenootropics.com'],
  ['ProTide Health', /protide/i, 'protidehealth.com'], ['Biotech Peptides', /biotech\s+peptides/i, 'biotechpeptides.com'], ['Core Peptides', /core\s+peptides/i, 'corepeptides.com'], ['Swiss Chems', /swiss\s?chems/i, 'swisschems.is'],
  ['Koi Peptides', /\bkoi\b/i, 'koipeptides.com'], ['Kylo Peptides', /\bkylo\b/i, 'kylopeptides.com'], ['Peptide Sciences', /peptide\s+sciences/i, 'peptidesciences.com']];
const about = question => STORES[0][1].test(question);
const hostOf = url => new URL(url).hostname.replace(/^www\./, '');

function read(question, response) {
  const parts = (Array.isArray(response?.output) ? response.output : []).filter(item => item?.type === 'message').flatMap(item => Array.isArray(item.content) ? item.content : []).filter(part => part?.type === 'output_text');
  const text = parts.map(part => String(part.text || '')).join('\n'), sources = new Map();
  if (!text.trim()) throw problem(502, 'AI_EMPTY_RESPONSE', 'The assistant gave no answer.');
  for (const note of parts.flatMap(part => Array.isArray(part.annotations) ? part.annotations : [])) {
    const link = note?.type === 'url_citation' ? publicURL(note.url) : ''; if (!link) continue;
    const url = new URL(link); url.searchParams.delete('utm_source');
    if (url.href.length <= 300 && !sources.has(url.href)) sources.set(url.href, clean(note.title, 100));
  }
  // The names count, not the links behind them.
  const words = text.replace(/\]\([^)]*\)/g, ']').replace(/https?:\/\/\S+/g, ' ');
  const stores = STORES.map(([name, pattern]) => ({ name, at: words.search(pattern) })).filter(row => row.at >= 0).sort((a, b) => a.at - b.at).map(row => row.name);
  const links = [...sources].slice(0, 10).map(([url, title]) => ({ url, title }));
  return { question, stores, named: stores.includes(brand.name), cited: [...sources.keys()].some(url => hostOf(url) === HOME), sources: links, answer: clean(words.replace(/[#*[\]]/g, ''), 700) };
}
async function ask(question, model, deps) {
  const response = await (deps.fetchImpl || fetch)('https://api.openai.com/v1/responses', { method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + openai.key(deps.env || process.env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: question, store: false, max_output_tokens: 3000, reasoning: { effort: 'low' }, tools: [{ type: 'web_search', search_context_size: 'low', user_location: { type: 'approximate', country: 'US' } }], tool_choice: 'required' }),
    signal: AbortSignal.timeout(120000) });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw problem(response.status === 429 ? 429 : 502, 'AI_UNAVAILABLE', response.status === 429 || value?.error?.code === 'insufficient_quota' ? 'OpenAI reports that its credit or rate limit is used up.' : 'OpenAI did not accept this question (HTTP ' + response.status + ').');
  return read(question, value);
}
async function saved(deps) {
  const row = await storeFor(deps).recordGet({ namespace: 'job', key: KEY });
  return row ? { version: row.version, latest: row.value.latest, history: row.value.history || [] } : null;
}
async function check(body, deps) {
  if (!openai.key(deps.env || process.env)) throw problem(503, 'NOT_CONFIGURED', 'This check needs an OpenAI key in Studio.');
  const own = (Array.isArray(body.questions) ? body.questions : []).map(row => clean(row, 200)).filter(Boolean).slice(0, 12), questions = own.length ? own : QUESTIONS;
  const offered = (await openai.catalog(deps)).map(row => row.id.replace(/^openai\//, '')), model = MODELS.find(id => offered.includes(id));
  if (!model) throw problem(503, 'MODEL_UNAVAILABLE', 'This OpenAI account offers no model that can search the web.');
  const answers = [], failed = [], next = questions.map((question, index) => ({ question, index }));
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (next.length) { const { question, index } = next.shift(); try { answers[index] = await ask(question, model, deps); } catch (error) { failed.push(error.studioSafe ? error.message : 'One question got no answer in time.'); } }
  }));
  const done = answers.filter(Boolean);
  if (!done.length) throw problem(502, 'AI_UNAVAILABLE', failed[0]);
  // A question that contains our name proves nothing about being found.
  const open = done.filter(row => !about(row.question)), stores = {};
  for (const row of open) for (const name of row.stores) stores[name] = (stores[name] || 0) + 1;
  const latest = { at: new Date().toISOString(), model, asked: open.length, named: open.filter(row => row.named).length, cited: open.filter(row => row.cited).length, stores, answers: done };
  const before = await saved(deps), point = ({ at, asked, named, cited }) => ({ at, asked, named, cited });
  const history = [...(before?.history || []), point(latest)].slice(-24);
  try { await storeFor(deps).recordPut({ namespace: 'job', key: KEY, version: before?.version || null, value: { kind: 'ai_visibility', latest, history } }); }
  catch (error) { if (error.code !== 'CONFLICT') throw error; }
  return { latest, history, failed: [...new Set(failed)] };
}
module.exports = { check, saved, read, QUESTIONS, STORES };
