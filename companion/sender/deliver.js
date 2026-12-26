'use strict';
// Runs in the person's own page, so everything it needs is inside it. It stops, and says why, whenever it is not sure:
// nothing is sent into a chat that does not name the person, over words already typed, or twice.
async function deliver(platform, name, text, { patience = 15000 } = {}) {
  const no = why => ({ ok: false, why }), pause = ms => new Promise(resolve => setTimeout(resolve, ms)), flat = value => String(value || '').replace(/\s+/g, ' ').trim();
  const seen = el => { const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
  const until = async (find, ms = patience) => { const end = Date.now() + ms; for (;;) { const found = find(); if (found) return found; if (Date.now() > end) return null; await pause(200); } };
  const press = 'button,[role=button]', names = el => [el.innerText || el.textContent, el.getAttribute('aria-label'), el.querySelector('[aria-label]')?.getAttribute('aria-label'), el.querySelector('svg title')?.textContent].map(flat);
  const buttons = root => [...root.querySelectorAll(press)].filter(seen), x = platform === 'X';
  const locked = () => x && /\/chat\/pin|\/chat\/recovery/.test(location.pathname), out = () => /^\/(?:accounts\/login|i\/flow\/login|login)/.test(location.pathname) || Boolean(document.querySelector('input[type=password]'));
  const boxes = () => [...document.querySelectorAll('[contenteditable=true][role=textbox],textarea')].filter(el => seen(el) && /message/i.test([el.getAttribute('aria-placeholder'), el.placeholder, el.getAttribute('aria-label'), el.dataset.testid].join(' ')));
  if (out()) return no('Sign in to ' + platform + ' in Chrome first.');
  const start = await until(() => out() ? 'out' : (x && document.querySelector('[data-testid="sendDMFromProfile"]')) || buttons(document).find(el => names(el).includes('Message')));
  if (start === 'out') return no('Sign in to ' + platform + ' in Chrome first.');
  if (!start) return no('@' + name + ' has no Message button on ' + platform + '. They do not take messages, or the page does not exist.');
  if (location.pathname.split('/')[1].toLowerCase() !== name.toLowerCase()) return no('This is not the page of @' + name + '.');
  start.click();
  const box = await until(() => locked() ? 'locked' : boxes()[0]);
  if (box === 'locked' || locked()) return no('X wants you to unlock Chat on this computer once. Do it in the tab that opened, then press Send again.');
  if (!box) return no('The chat with @' + name + ' did not open.');
  // The chat around the box: the largest part that is not the whole page and not the profile behind it.
  let chat = box; while (chat.parentElement && chat.parentElement !== document.body && !chat.parentElement.contains(start) && !chat.parentElement.querySelector('nav')) chat = chat.parentElement;
  const named = () => flat(chat.innerText).toLowerCase().split(/[^a-z0-9._]+/).includes(name.toLowerCase()) || [...chat.querySelectorAll('a[href]')].some(a => new URL(a.href, location.href).pathname.split('/')[1]?.toLowerCase() === name.toLowerCase());
  if (!await until(named, 5000)) return no('It is not certain that this chat is with @' + name + ', so nothing was sent.');
  const value = () => 'value' in box ? box.value : box.innerText;
  if (flat(value())) return no('Something is typed in the chat with @' + name + ' already, so nothing was sent.');
  const before = flat(chat.innerText); if (before.includes(flat(text))) return no('This message is in the chat with @' + name + ' already.');
  box.focus();
  if ('value' in box) { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text); box.dispatchEvent(new Event('input', { bubbles: true })); }
  else { const data = new DataTransfer(); data.setData('text/plain', text); box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }
  if (!await until(() => flat(value()) === flat(text), 3000)) return no('The message is not complete in the chat with @' + name + '. Look at it there. It was not sent.');
  const go = await until(() => buttons(chat).find(el => !el.disabled && el.getAttribute('aria-disabled') !== 'true' && (names(el).some(word => /^send(?: message)?$/i.test(word)) || /send/i.test(el.dataset.testid || ''))), 3000);
  if (!go) return no('The message is in the chat with @' + name + '. Press Enter there, then choose “Mark as sent” here.');
  go.click();
  // It counts as sent only when the box is empty again and the words stand in the chat.
  if (!await until(() => !flat(value()) && flat(chat.innerText).includes(flat(text)), 8000)) return no(platform + ' did not show the message as sent. Look at the chat with @' + name + ' before you try again.');
  await pause(1500); if (/(?:not (?:delivered|sent)|failed to send|couldn.t send|try again later)/i.test(flat(chat.innerText).replace(before, '').replace(flat(text), ''))) return no(platform + ' refused the message to @' + name + '. Wait a few hours before you send more there.');
  return { ok: true };
}
if (typeof module === 'object') module.exports = { deliver };
