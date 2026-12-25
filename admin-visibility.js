// AI visibility: which stores an AI assistant names when a buyer asks it, and
// which pages it takes that from. Loaded before admin-marketing.js.
window.MoleculeVisibility = {mount(ctx) {
  'use strict';
  const {$, elem, clean, fmt, safeURL, endpoint} = ctx, a = id => $('mk-ai-' + id), US = 'Molecule Dept.';
  const MARKETS = ['aminoclub.com', 'neurolabsresearch.com', 'limitlesslifenootropics.com', 'protidehealth.com', 'biotechpeptides.com', 'corepeptides.com', 'moleculedept.com'];
  // Nobody at these can be recruited, or the store itself cannot be added there by asking.
  const PUBLIC = /(?:^|\.)(?:gov|wikipedia\.org|ncbi\.nlm\.nih\.gov|reddit\.com|trustpilot\.com|openai\.com|google\.com)$/;
  let latest = null, history = [], defaults = [], busy = false, loadedFor = '';
  const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const questions = () => (ctx.data().outreach?.questions || []).length ? ctx.data().outreach.questions : defaults;
  const say = (text, error = false) => { a('status').textContent = text || ''; a('status').classList.toggle('is-error', error); };
  const link = (url, text) => { const el = elem('a', text); el.href = url; el.target = '_blank'; el.rel = 'noopener noreferrer'; return el; };
  function pages() {
    const seen = new Map();
    for (const row of latest?.answers || []) for (const source of row.sources || []) {
      const url = safeURL(source.url), name = host(url); if (!name) continue;
      const entry = seen.get(name) || {name, url, title: clean(source.title, 100), answers: new Set()}; entry.answers.add(row.question); seen.set(name, entry);
    }
    return [...seen.values()].sort((x, y) => y.answers.size - x.answers.size);
  }
  const recruits = () => pages().filter(page => !MARKETS.includes(page.name) && !PUBLIC.test(page.name)).slice(0, 12);
  function render() {
    // Checks before the move to Venice asked OpenAI. The two search in different ways, so only like is compared with like.
    const before = history.filter(row => row.engine === latest?.engine).at(-2), of = value => latest ? value + ' of ' + latest.asked : 'Not checked';
    const change = latest && before ? (before.named === latest.named && before.asked === latest.asked ? 'No change' : 'Was ' + before.named + ' of ' + before.asked) : latest?.engine ? 'First check with Venice' : 'First check';
    a('numbers').replaceChildren(...[['Answers that name us', of(latest?.named)], ['Answers that link to us', of(latest?.cited)], ['Since the last check', change]].map(([name, value]) => { const box = elem('div'); box.append(elem('dt', name), elem('dd', value)); return box; }));
    a('when').textContent = latest ? 'Last check ' + new Date(latest.at).toLocaleString() + (latest.engine === 'venice' ? ', with Venice’s live web search' : ', with OpenAI’s live web search. The next check uses Venice') : 'Asks an AI with live web search what buyers ask, and shows who it names.';
    a('check').disabled = busy; a('check').textContent = busy ? 'Asking…' : 'Check now'; a('recruit').disabled = busy || !recruits().length || ctx.engine().available !== true;
    if (loadedFor !== questions().join('\n') && document.activeElement !== a('questions')) { loadedFor = questions().join('\n'); a('questions').value = loadedFor; }
    a('results').hidden = !latest; if (!latest) return;
    const stores = Object.entries({[US]: 0, ...latest.stores}).sort((x, y) => y[1] - x[1]);
    a('stores').replaceChildren(...stores.map(([name, count]) => { const row = elem('tr', undefined, name === US ? 'mk-ai-us' : ''), head = elem('th', name); head.scope = 'row'; row.append(head, elem('td', count + ' of ' + latest.asked)); return row; }));
    const list = pages();
    a('sources').replaceChildren(...(list.length ? list.slice(0, 25).map(page => { const row = elem('div', undefined, 'mk-ai-row'); row.append(link(page.url, page.name), elem('p', 'Used in ' + page.answers.size + (page.answers.size === 1 ? ' answer' : ' answers') + (page.title ? '. ' + page.title : ''), 'mk-muted')); return row; }) : [elem('p', 'The answers named no pages.', 'mk-muted')]));
    a('answers').replaceChildren(...latest.answers.map(answer => {
      const row = elem('details', undefined, 'mk-ai-row'); row.append(elem('summary', answer.question), elem('p', answer.named ? 'We are named.' : 'We are not named.' + (answer.stores?.length ? ' Named: ' + answer.stores.join(', ') + '.' : '')), elem('p', answer.answer, 'mk-muted'));
      const from = elem('p'); (answer.sources || []).forEach((source, index) => { const url = safeURL(source.url); if (url) from.append(index ? ', ' : 'Sources: ', link(url, host(url))); }); row.append(from); return row;
    }));
  }
  a('check').addEventListener('click', async () => {
    if (busy) return;
    const list = questions(); if (!confirm('Ask Venice ' + list.length + ' questions with live web search? This uses your Venice credit, usually less than $1.')) return;
    const epoch = ctx.epoch(); busy = true; render(); say('Asking ' + list.length + ' questions. This can take two or three minutes…');
    try {
      const result = await endpoint({action: 'visibility_check', questions: list}); if (ctx.epoch() !== epoch) return;
      latest = result.latest; history = result.history || []; say(result.failed?.length ? 'Some questions got no answer: ' + result.failed.join(' ') : '', Boolean(result.failed?.length));
    } catch (error) { say(error.message, true); }
    finally { busy = false; render(); }
  });
  a('recruit').addEventListener('click', () => { const list = recruits().map(page => page.url); if (list.length) void ctx.recruit(list); });
  a('form').addEventListener('submit', event => {
    event.preventDefault();
    const rows = a('questions').value.split('\n').map(row => clean(row, 200)).filter(Boolean).slice(0, 12);
    ctx.data().outreach = {...ctx.data().outreach, questions: rows.join('\n') === defaults.join('\n') ? [] : rows};
    loadedFor = ''; if (ctx.save()) { say('Questions saved.'); render(); }
  });
  return {render, status(value) { latest = value?.visibility?.latest || latest; history = value?.visibility?.history || history; defaults = value?.questions || defaults; render(); }};
}};
