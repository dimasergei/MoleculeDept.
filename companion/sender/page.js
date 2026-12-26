'use strict';
// Runs inside Admin, Marketing. It tells the page that the button works, and passes on a message only after a real
// press: Chrome says whether the owner pressed something just now, so nothing on the page can start sending by itself.
// One press sends one message, or starts one run of the ready ones. A run goes at the pace set here, about a minute
// apart, and ends after 25 messages or 90 minutes, whatever the page asks for.
let last = 0, run = null;
document.documentElement.dataset.sender = '2';
window.addEventListener('message', async event => {
  const ask = event.data, pressed = () => navigator.userActivation?.isActive === true; if (event.source !== window || event.origin !== location.origin) return;
  if (ask?.sender === 'run') { if (pressed() && typeof ask.id === 'string' && ask.id) run = { id: ask.id, until: Date.now() + 90 * 60000, left: 25, next: 0 }; return; }
  if (ask?.sender === 'stop') { run = null; return; }
  if (ask?.sender !== 'send') return;
  const answer = result => window.postMessage({ sender: 'done', id: ask.id, ...result }, location.origin), mine = Boolean(run) && ask.run === run.id;
  if (mine) {
    if (run.left < 1 || Date.now() > run.until) { run = null; return answer({ ok: false, halt: true, why: 'This run is over. Press “Send all” again for the rest.' }); }
    if (Date.now() < run.next) return answer({ ok: false, halt: true, why: 'That was too soon after the last message, so the run stopped.' });
    run.left--; run.next = Date.now() + 40000;
  } else if (!pressed() || Date.now() - last < 2000) return answer({ ok: false, halt: true, why: 'Press Send yourself.' });
  last = Date.now();
  try {
    const result = await chrome.runtime.sendMessage({ platform: ask.platform, handle: ask.handle, text: ask.text, quiet: mine }), pace = result?.ok ? 60000 + Math.floor(Math.random() * 60000) : 15000;
    if (mine && run) run.next = Date.now() + pace - 5000; answer({ ...result, next: pace });
  }
  catch { answer({ ok: false, why: 'The Send button in Chrome did not answer. Reload this page, then look at the chat before you try again.' }); }
});
