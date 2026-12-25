'use strict';

// Asks an AI assistant with live web search the questions a buyer would ask,
// and records which stores it names and which pages it relies on. The answers
// come from a model on Venice with Venice's web search. ChatGPT, Google and
// Perplexity search in their own way, so this shows the direction, not their answers.
const brand = require('../config/brand.json');
const provider = require('./studio-provider');
const { clean, problem, publicURL, storeFor, MODELS, effort } = require('./marketing-ai-engine');
const KEY = 'ai-visibility';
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
  const text = String(response?.choices?.[0]?.message?.content || ''), found = response?.venice_parameters?.web_search_citations, sources = new Map();
  if (!text.trim()) throw problem(502, 'AI_EMPTY_RESPONSE', 'The assistant gave no answer.');
  // ^1^ or ^1,3^ marks the search results a sentence relies on. An answer without marks counts everything it was given.
  const marks = new Set([...text.matchAll(/\^([\d,\s]+)\^/g)].flatMap(mark => mark[1].split(',').map(Number))), first = marks.has(0) ? 0 : 1;
  for (const [index, note] of (Array.isArray(found) ? found : []).entries()) {
    const link = !marks.size || marks.has(index + first) ? publicURL(note?.url) : ''; if (!link) continue;
    const url = new URL(link); url.searchParams.delete('utm_source');
    if (url.href.length <= 300 && !sources.has(url.href)) sources.set(url.href, clean(note.title, 100));
  }
  // The names count, not the links behind them.
  const words = text.replace(/\^[\d,\s]+\^/g, '').replace(/\]\([^)]*\)/g, ']').replace(/https?:\/\/\S+/g, ' ');
  const stores = STORES.map(([name, pattern]) => ({ name, at: words.search(pattern) })).filter(row => row.at >= 0).sort((a, b) => a.at - b.at).map(row => row.name);
  const links = [...sources].slice(0, 10).map(([url, title]) => ({ url, title }));
  return { question, stores, named: stores.includes(brand.name), cited: [...sources.keys()].some(url => hostOf(url) === HOME), sources: links, answer: clean(words.replace(/[#*[\]]/g, ''), 700) };
}
async function ask(question, model, deps) {
  const response = await (deps.fetchImpl || fetch)(provider.ORIGIN + '/api/v1/chat/completions', { method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + provider.apiKey(deps.env || process.env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: question }], stream: false, max_completion_tokens: 5000, ...effort(model),
      venice_parameters: { include_venice_system_prompt: false, enable_web_search: 'on', enable_web_citations: true, strip_thinking_response: true } }),
    signal: AbortSignal.timeout(120000) });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw problem(response.status === 429 ? 429 : 502, 'AI_UNAVAILABLE', response.status === 402 ? 'Venice reports that its credit is used up.' : response.status === 429 ? 'Venice is busy. Try again in a few minutes.' : 'Venice did not accept this question (HTTP ' + response.status + ').');
  return read(question, value);
}
async function saved(deps) {
  const row = await storeFor(deps).recordGet({ namespace: 'job', key: KEY });
  return row ? { version: row.version, latest: row.value.latest, history: row.value.history || [] } : null;
}
async function check(body, deps) {
  const own = (Array.isArray(body.questions) ? body.questions : []).map(row => clean(row, 200)).filter(Boolean).slice(0, 12), questions = own.length ? own : QUESTIONS;
  const offered = await provider.catalog({ ...deps, catalogProvider: 'venice', requireRunnable: true }), model = MODELS.map(id => offered.find(row => row.id === id)).find(Boolean);
  if (!model) throw problem(503, 'MODEL_UNAVAILABLE', 'Venice offers none of the models this check uses. The list in lib/marketing-ai-engine.js needs an update.');
  const answers = [], failed = [], next = questions.map((question, index) => ({ question, index }));
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (next.length) { const { question, index } = next.shift(); try { answers[index] = await ask(question, model, deps); } catch (error) { failed.push(error.studioSafe ? error.message : 'One question got no answer in time.'); } }
  }));
  const done = answers.filter(Boolean);
  if (!done.length) throw problem(502, 'AI_UNAVAILABLE', failed[0]);
  // A question that contains our name proves nothing about being found.
  const open = done.filter(row => !about(row.question)), stores = {};
  for (const row of open) for (const name of row.stores) stores[name] = (stores[name] || 0) + 1;
  const latest = { at: new Date().toISOString(), engine: 'venice', model: model.id, asked: open.length, named: open.filter(row => row.named).length, cited: open.filter(row => row.cited).length, stores, answers: done };
  const before = await saved(deps), point = ({ at, engine, asked, named, cited }) => ({ at, engine, asked, named, cited });
  const history = [...(before?.history || []), point(latest)].slice(-24);
  try { await storeFor(deps).recordPut({ namespace: 'job', key: KEY, version: before?.version || null, value: { kind: 'ai_visibility', latest, history } }); }
  catch (error) { if (error.code !== 'CONFLICT') throw error; }
  return { latest, history, failed: [...new Set(failed)] };
}
module.exports = { check, saved, read, QUESTIONS, STORES };
