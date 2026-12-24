'use strict';

const brand = require('../config/brand.json');

const ORDER_SENDER = `${brand.sender} <${brand.support}>`;

// Keep the configured, verified mailbox intact while updating its display name.
function emailSender(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/^(\s*["']?)(?:Alta[\s_-]*)?Pure(?:[\s_-]*Labs)?(?=["']?\s*<)/i,
    (_, prefix) => prefix + brand.sender);
}

module.exports = { emailSender, ORDER_SENDER };
