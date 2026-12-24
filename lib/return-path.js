'use strict';

// Where to go after signing in: a page of this store, never another address and
// never one of the sign-in pages themselves.
const base = 'https://store.internal';
function returnPath(value, fallback = '/account') {
  if (typeof value !== 'string' || !/^\/[\x21-\x7e]{0,400}$/.test(value)) return fallback;
  let url;
  try {url = new URL(value, base);} catch {return fallback;}
  const path = url.pathname + url.search + url.hash;
  // A path can still turn into another host after it is normalized, as in "/.//host".
  if (url.origin !== base || /^\/[/\\]/.test(path) || /^\/account\/(?:login|signup|password|reset-password)(?:\/|$)/.test(url.pathname)) return fallback;
  return path;
}
module.exports = returnPath;
