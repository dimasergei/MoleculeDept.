// Visit measurement for the public pages. Runs nowhere else, sends no form
// contents, and stays off for a browser that opts out or signals an opt-out.
/* global GOOGLE_ANALYTICS_ID, GOOGLE_ADS_ID, GOOGLE_ADS_LABEL */
import {allowed, choiceKey, sourceKey} from './visit.js';

function remember() {
  const query = new URLSearchParams(location.search), clean = name => (query.get(name) || '').replace(/[^\w .:+-]/g, '').slice(0, 100);
  const visit = {source: clean('utm_source'), medium: clean('utm_medium'), campaign: clean('utm_campaign'), click: clean('gclid') || clean('gbraid') || clean('wbraid')};
  if (!visit.source && !visit.click) return;
  try {localStorage.setItem(sourceKey, JSON.stringify({...visit, page: location.pathname, at: Date.now()}));} catch { /* The visit still works. */ }
}
// Keep the campaign names. Drop everything else in the address, lot searches included.
function plain(address) {
  const url = new URL(address);
  for (const name of [...url.searchParams.keys()]) if (!/^utm_(?:source|medium|campaign)$/.test(name)) url.searchParams.delete(name);
  url.hash = '';
  return url.href;
}
// Another site is named by its address alone, a page of ours by its path.
function referrer() {
  try {const url = new URL(document.referrer); return url.origin + (url.origin === location.origin ? url.pathname : '/');} catch {return '';}
}
// The same four actions, under the names Google Analytics gives them.
const named = {'Added to bag': 'add_to_cart', 'Bag opened': 'view_cart', 'Lab application started': 'lab_application_start', 'Lab application sent': 'generate_lead'};
// Measured without cookies: the European Economic Area, the United Kingdom, Switzerland and Quebec.
const cookieless = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH CA-QC'.split(' ');
function forget() {
  if (GOOGLE_ANALYTICS_ID) window['ga-disable-' + GOOGLE_ANALYTICS_ID] = true;
  for (const part of document.cookie.split(';')) {
    const name = part.split('=')[0].trim();
    if (/^_ga(?:_\w+)?$/.test(name)) for (const domain of ['', '; Domain=' + location.hostname, '; Domain=' + location.hostname.replace(/^www\./, '')]) document.cookie = name + '=; Max-Age=0; Path=/' + domain;
  }
}
function load(src) {document.head.append(Object.assign(document.createElement('script'), {src, defer: true}));}

if (allowed()) {
  remember();
  window.va ??= (...args) => {(window.vaq ??= []).push(args);};
  window.va('beforeSend', event => ({...event, url: plain(event.url)}));
  load('/_vercel/insights/script.js');
  if (GOOGLE_ANALYTICS_ID || GOOGLE_ADS_ID) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {window.dataLayer.push(arguments);};
    const ads = GOOGLE_ADS_ID ? 'granted' : 'denied', off = {ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied'};
    window.gtag('consent', 'default', {...off, region: cookieless});
    window.gtag('consent', 'default', {...off, ad_storage: ads, ad_user_data: ads, analytics_storage: 'granted'});
    window.gtag('set', {page_location: plain(location.href), page_referrer: referrer()});
    window.gtag('js', new Date());
    if (GOOGLE_ANALYTICS_ID) window.gtag('config', GOOGLE_ANALYTICS_ID, {allow_google_signals: false, allow_ad_personalization_signals: false, cookie_flags: 'SameSite=Lax;Secure'});
    if (GOOGLE_ADS_ID) window.gtag('config', GOOGLE_ADS_ID, {allow_ad_personalization_signals: false, restricted_data_processing: true});
    load('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GOOGLE_ANALYTICS_ID || GOOGLE_ADS_ID));
  }
  addEventListener('lab:event', ({detail: {name, data}}) => {
    window.va('event', {name, data});
    if (GOOGLE_ANALYTICS_ID && named[name]) window.gtag('event', named[name], {send_to: GOOGLE_ANALYTICS_ID, ...(data?.product ? {items: [{item_name: data.product, item_variant: data.size}]} : {})});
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
      if (!box.checked) {localStorage.removeItem(sourceKey); forget();}
      note.textContent = box.checked ? 'Saved. Measurement is on.' : 'Saved. Measurement is off.';
    } catch {note.textContent = 'This browser blocked the setting, so it could not be saved.';}
  });
}
