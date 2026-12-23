'use strict';

// Several saved API keys on one token connection, with one of them in use. All
// keys live inside the connection's own encrypted secret. The public record has
// only names and the last four characters. Used for Semrush, where an owner may
// have more than one account. Studio never changes the key in use by itself.
const { createHash, randomUUID } = require('node:crypto');
const network = require('./studio-network');
const MAX_KEYS = 20;
const TOKEN = /^[\x21-\x7e]{8,4000}$/;
const invalid = message => network.problem('INVALID_TOKEN', message);

// Connections saved before this feature hold a single token. It is shown as the
// first key and is written in the new form on the next change.
function read(secret) {
  const keys = (Array.isArray(secret?.keys) ? secret.keys : []).filter(row => row && typeof row.token === 'string');
  if (secret?.access_token && !keys.some(row => row.token === secret.access_token)) keys.unshift({ id: 'key-' + createHash('sha256').update(secret.access_token).digest('hex').slice(0, 16), label: keys.some(row => row.label === 'Saved key') ? 'Replaced key' : 'Saved key', token: secret.access_token, added_at: null });
  return keys.map(row => ({ ...row, active: row.token === secret.access_token }));
}
function visible(secret) {
  return read(secret).map(row => ({ id: row.id, label: row.label, hint: '••••' + row.token.slice(-4), active: row.active, added_at: row.added_at || null }));
}
function label(value, keys, except) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  if (name && keys.some(row => row.id !== except && row.label.toLowerCase() === name.toLowerCase())) throw invalid('Another key already has this name.');
  if (name) return name;
  for (let number = keys.length + 1; ; number++) if (!keys.some(row => row.label === 'Key ' + number)) return 'Key ' + number;
}
const strip = row => ({ id: row.id, label: row.label, token: row.token, added_at: row.added_at || null });

function apply(secret, change) {
  const keys = read(secret), find = () => {
    const row = keys.find(item => item.id === change.key_id);
    if (!row) throw network.problem('CONFLICT', 'This key is no longer saved. Refresh the list.', 409);
    return row;
  };
  const next = (rows, active) => {
    const { access_token, keys: previous, ...rest } = secret || {};
    return { ...rest, ...(active ? { access_token: active } : {}), keys: rows.map(strip) };
  };
  if (change.operation === 'add') {
    // People often paste a whole header or a line with spaces around it.
    const token = String(change.token || '').trim().replace(/^(?:authorization:\s*)?(?:apikey|bearer)\s+/i, '');
    if (!TOKEN.test(token)) throw invalid('Paste one complete API key.');
    if (keys.some(row => row.token === token)) throw invalid('This key is already saved.');
    if (keys.length >= MAX_KEYS) throw invalid('Remove a key you no longer use first. Studio saves up to ' + MAX_KEYS + '.');
    const row = { id: randomUUID(), label: label(change.label, keys), token, added_at: new Date().toISOString() };
    return { secret: next([...keys, row], change.activate === false && secret?.access_token ? secret.access_token : token), key: row };
  }
  if (change.operation === 'activate') { const row = find(); return { secret: next(keys, row.token), key: row }; }
  if (change.operation === 'rename') {
    const row = find(); if (!String(change.label || '').trim()) throw invalid('Enter a name for this key.');
    return { secret: next(keys.map(item => item === row ? { ...item, label: label(change.label, keys, row.id) } : item), secret.access_token), key: row };
  }
  if (change.operation === 'remove') {
    const row = find(), rest = keys.filter(item => item !== row);
    // Removing the key in use never starts using another account's key.
    return { secret: next(rest, row.active ? null : secret.access_token), key: row };
  }
  throw network.problem('INVALID_REQUEST', 'Choose a supported key change.');
}
module.exports = { MAX_KEYS, read, visible, apply };
