'use strict';
// Runs inside Admin, Marketing. It tells the page that the button works, and passes on one message for each real press:
// Chrome says whether the owner pressed something just now, so nothing on the page can send by itself.
let last = 0;
document.documentElement.dataset.sender = '1';
window.addEventListener('message', async event => {
  const ask = event.data; if (event.source !== window || event.origin !== location.origin || ask?.sender !== 'send') return;
  const answer = result => window.postMessage({ sender: 'done', id: ask.id, ...result }, location.origin);
  if (!navigator.userActivation?.isActive || Date.now() - last < 2000) return answer({ ok: false, why: 'Press Send yourself, one person at a time.' });
  last = Date.now();
  try { answer(await chrome.runtime.sendMessage({ platform: ask.platform, handle: ask.handle, text: ask.text })); }
  catch { answer({ ok: false, why: 'The Send button in Chrome did not answer. Reload this page, then look at the chat before you try again.' }); }
});
