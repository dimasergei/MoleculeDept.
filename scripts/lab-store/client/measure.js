// Visit measurement for the public pages. Runs nowhere else, sends no form
// contents, and stays off for a browser that opts out or signals an opt-out.
/* global GOOGLE_ADS_ID, GOOGLE_ADS_LABEL */
import {allowed, choiceKey, sourceKey} from './visit.js';

function remember() {
  const query = new URLSearchParams(location.search), clean = name => (query.get(name) || '').replace(/[^\w .:+-]/g, '').slice(0, 100);
  const visit = {source: clean('utm_source'), medium: clean('utm_medium'), campaign: clean('utm_campaign'), click: clean('gclid') || clean('gbraid') || clean('wbraid')};
  if (!visit.source && !visit.click) return;
  try {localStorage.setItem(sourceKey, JSON.stringify({...visit, page: location.pathname, at: Date.now()}));} catch { /* The visit still works. */ }
}
function load(src) {document.head.append(Object.assign(document.createElement('script'), {src, defer: true}));}

if (allowed()) {
  remember();
  window.va ??= (...args) => {(window.vaq ??= []).push(args);};
  // Keep the campaign names. Drop everything else in the address, lot searches included.
  window.va('beforeSend', event => {
    const url = new URL(event.url);
    for (const name of [...url.searchParams.keys()]) if (!/^utm_(?:source|medium|campaign)$/.test(name)) url.searchParams.delete(name);
    url.hash = '';
    return {...event, url: url.href};
  });
  load('/_vercel/insights/script.js');
  if (GOOGLE_ADS_ID) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {window.dataLayer.push(arguments);};
    window.gtag('js', new Date());
    window.gtag('config', GOOGLE_ADS_ID, {allow_ad_personalization_signals: false, restricted_data_processing: true});
    load('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GOOGLE_ADS_ID));
  }
  addEventListener('lab:event', ({detail: {name, data}}) => {
    window.va('event', {name, data});
    if (GOOGLE_ADS_ID && GOOGLE_ADS_LABEL && name === 'Lab application sent') window.gtag('event', 'conversion', {send_to: GOOGLE_ADS_ID + '/' + GOOGLE_ADS_LABEL});
  });
}

const box = document.querySelector('[data-measure-choice]');
if (box) {
  const note = document.querySelector('[data-measure-status]'), signal = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
  box.checked = allowed();
  box.disabled = signal;
  if (signal) note.textContent = 'Your browser sends an opt-out signal, so measurement is off.';
  box.addEventListener('change', () => {
    try {
      localStorage.setItem(choiceKey, box.checked ? 'yes' : 'no');
      if (!box.checked) localStorage.removeItem(sourceKey);
      note.textContent = box.checked ? 'Saved. Measurement is on.' : 'Saved. Measurement is off from the next page.';
    } catch {note.textContent = 'This browser blocked the setting, so it could not be saved.';}
  });
}
