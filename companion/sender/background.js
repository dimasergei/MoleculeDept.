'use strict';
// Opens the person's profile in a new tab, lets deliver() send the one message there, and closes the tab when it is out.
importScripts('deliver.js');
const PLACES = { Instagram: [/^[a-z0-9._]{1,30}$/i, name => 'https://www.instagram.com/' + name + '/'], X: [/^[a-z0-9_]{1,15}$/i, name => 'https://x.com/' + name] };
let busy = false;
const loaded = id => new Promise(resolve => {
  const end = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(heard); resolve(); }, heard = (tab, change) => { if (tab === id && change.status === 'complete') end(); }, timer = setTimeout(end, 20000);
  chrome.tabs.onUpdated.addListener(heard);
});
async function send({ platform, handle, text, quiet }, from, windowId) {
  const place = Object.hasOwn(PLACES, platform) && PLACES[platform], name = String(handle || '').replace(/^@/, '');
  if (!place || !place[0].test(name) || typeof text !== 'string' || !text.trim() || text.length > 1000) return { ok: false, why: 'This message cannot be sent from here.' };
  if (busy) return { ok: false, why: 'The last message is still on its way.' };
  busy = true;
  try {
    const tab = await chrome.tabs.create({ url: place[1](name), active: true, openerTabId: from, windowId }); await loaded(tab.id);
    let result; try { [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: deliver, args: [platform, name, text.trim()] }); } catch { /* The page went away while it was working. */ }
    if (!result) return { ok: false, why: 'The page closed or changed before this was done. Look at the chat before you try again.' };
    // In a run, the page of somebody who takes no messages closes too, or the window fills with them.
    if (result.ok || quiet === true && /has no Message button/.test(result.why)) { await chrome.tabs.remove(tab.id).catch(() => {}); await chrome.tabs.update(from, { active: true }).catch(() => {}); }
    return result;
  } catch { return { ok: false, why: 'Chrome could not open their page.' }; } finally { busy = false; }
}
chrome.runtime.onMessage.addListener((ask, sender, answer) => { if (sender.id !== chrome.runtime.id || !sender.tab) return; send(ask, sender.tab.id, sender.tab.windowId).then(answer); return true; });
