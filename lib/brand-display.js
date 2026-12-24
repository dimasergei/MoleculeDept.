'use strict';

const brand = require('../config/brand.json');

const ORDER_SENDER = `${brand.sender} <${brand.support}>`;
const earlierMailbox = new RegExp('@(?:' + [...new Set(brand.earlierOrigins.map(origin => new URL(origin).hostname.replace(/^www\./, '')))]
  .filter(host => !brand.support.endsWith('@' + host)).map(host => host.replace(/\./g, '\\.')).join('|') + ')>?\\s*$', 'i');

// Mail comes from the store's own domain. A setting that still names an earlier
// store's mailbox means the current one. Any other configured mailbox stays, with the current name.
function emailSender(value) {
  if (typeof value !== 'string') return value;
  if (earlierMailbox.test(value)) return ORDER_SENDER;
  return value.replace(/^(\s*["']?)(?:Alta[\s_-]*)?Pure(?:[\s_-]*Labs)?(?=["']?\s*<)/i,
    (_, prefix) => prefix + brand.sender);
}

// Where the store's own alerts go: new orders, applications and messages.
// The owner's admin sign-in address comes first because its mail is known to arrive.
function alertInbox(env = process.env) {
  return [env.STORE_ALERT_EMAIL, env.ADMIN_AUTH_EMAIL, env.ADMIN_ORDER_EMAIL].map(value => String(value || '').trim()).find(Boolean) || '';
}

module.exports = { emailSender, alertInbox, ORDER_SENDER };
