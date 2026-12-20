'use strict';

// All model-selected URLs and connector discovery endpoints pass through this
// transport. DNS is checked and pinned for the actual TLS socket, not just for
// an earlier validation request. Credentials are never forwarded on redirects.
const https = require('node:https');
const dns = require('node:dns').promises;
const net = require('node:net');

function problem(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status, studio: true, studioSafe: true });
}
function publicAddress(value) {
  if (typeof value !== 'string') return false;
  const family = net.isIP(value);
  if (family === 4) {
    const p = value.split('.').map(Number), a = p[0], b = p[1];
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && [0, 2].includes(p[2])) || (b === 88 && p[2] === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && p[2] === 100))) || (a === 203 && b === 0 && p[2] === 113));
  }
  if (family === 6) {
    const address = value.toLowerCase();
    if (address.includes('.') || address.includes('%')) return false;
    const halves = address.split('::'), left = halves[0] ? halves[0].split(':') : [], right = halves[1] ? halves[1].split(':') : [];
    const words = (halves.length === 2 ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left).map(part => parseInt(part, 16));
    // Only ordinary global unicast addresses; disallow mapped, local,
    // multicast, documentation, transition and special-purpose ranges.
    return words.length === 8 && words[0] >= 0x2000 && words[0] <= 0x3fff &&
      !(words[0] === 0x2001 && (words[1] < 0x200 || words[1] === 0xdb8)) && words[0] !== 0x2002 &&
      words[0] !== 0x3ffe && !(words[0] === 0x3fff && words[1] < 0x1000);
  }
  return false;
}
function publicUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) throw problem('INVALID_URL', 'Enter a valid public HTTPS URL.');
  let url;
  try { url = new URL(value); } catch { throw problem('INVALID_URL', 'Enter a valid public HTTPS URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      (url.port && url.port !== '443') || url.hostname.endsWith('.') || net.isIP(url.hostname.replace(/^\[|\]$/g, '')) ||
      !url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(url.hostname)) {
    throw problem('INVALID_URL', 'Use a public HTTPS hostname without credentials or a custom port.');
  }
  return url;
}
function request(value, options = {}, deps = {}) {
  return send(value, options, deps, 120000);
}
// Only confirmed chat on a verified community worker gets extra cold-start
// time. The 300s function also needs 15s to verify the endpoint, plus storage
// and response time. No caller-provided option can extend ordinary requests.
async function runpodChat(value, options = {}, deps = {}) {
  if (typeof value !== 'string' || !/^https:\/\/api\.runpod\.ai\/v2\/[a-zA-Z0-9]{1,64}\/openai\/v1\/chat\/completions$/.test(value) ||
      options.method !== 'POST' || !options.body) {
    throw problem('INVALID_REQUEST', 'Choose a verified RunPod community model.');
  }
  const timeoutMs = 245000;
  return send(value, { ...options, timeoutMs }, deps, timeoutMs);
}
async function send(value, options, deps, maximumMs) {
  const url = publicUrl(value), lookup = deps.lookup || dns.lookup.bind(dns);
  const timeout = Math.max(1, Math.min(Number(options.timeoutMs) || 20000, maximumMs)), started = Date.now();
  if (options.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
  let dnsTimer, cancelDns, addresses;
  try {
    const stopped = new Promise((resolve, reject) => {
      cancelDns = () => reject(problem('STOPPED', 'The request was stopped.', 409));
      dnsTimer = setTimeout(() => reject(problem('CONNECTION_TIMEOUT', 'The service took too long to respond.', 504)), timeout);
      dnsTimer.unref?.(); options.signal?.addEventListener('abort', cancelDns, { once: true });
    });
    addresses = await Promise.race([Promise.resolve().then(() => lookup(url.hostname, { all: true, verbatim: true })), stopped]);
  } catch (caught) { if (caught?.studioSafe) throw caught; throw problem('CONNECTION_FAILED', 'The service hostname could not be resolved.', 502); }
  finally { clearTimeout(dnsTimer); options.signal?.removeEventListener('abort', cancelDns); }
  if (!Array.isArray(addresses) || !addresses.length || addresses.length > 64 || addresses.some(row => !publicAddress(row?.address))) {
    throw problem('PRIVATE_ADDRESS', 'This address is not available to the workspace.');
  }
  const chosen = addresses.find(row => net.isIP(row.address) === 4) || addresses[0], pinned = { address: chosen.address, family: net.isIP(chosen.address) };
  const maximum = Math.min(options.maxBytes || 2097152, 16777216);
  const body = options.body === undefined ? null : Buffer.from(options.body);
  if (body && body.length > 4194304) throw problem('REQUEST_TOO_LARGE', 'The tool request is too large.', 413);
  if (options.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
  return new Promise((resolve, reject) => {
    let settled = false, size = 0, response, timer;
    const chunks = [];
    let frameTail = '';
    const finish = (error, partial = false) => {
      if (settled) return; settled = true;
      clearTimeout(timer); options.signal?.removeEventListener('abort', abort);
      const bytes = Buffer.concat(chunks);
      if (error) reject(error);
      else resolve({ status: response.statusCode, headers: response.headers, body: bytes,
        text: bytes.toString('utf8'), url: url.href, partial });
      response?.destroy(); req.destroy();
    };
    const abort = () => finish(problem('STOPPED', 'The request was stopped.', 409));
    const req = (deps.httpsRequest || https.request)(url, {
      method: options.method || 'GET', agent: false, servername: url.hostname, rejectUnauthorized: true,
      lookup: (_host, opts, callback) => opts?.all
        ? callback(null, [{ address: pinned.address, family: pinned.family }])
        : callback(null, pinned.address, pinned.family),
      headers: { 'User-Agent': 'PURE-Studio/1.0', Accept: options.accept || 'application/json, text/plain, text/html',
        'Accept-Encoding': 'identity', ...options.headers,
        ...(body ? { 'Content-Length': String(body.length) } : {}) }
    }, res => {
      response = res;
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > maximum) return finish(problem('RESPONSE_TOO_LARGE', 'This response exceeds the workspace limit.', 413));
      res.on('data', chunk => {
        size += chunk.length;
        if (size > maximum) return finish(problem('RESPONSE_TOO_LARGE', 'This response exceeds the workspace limit.', 413));
        chunks.push(Buffer.from(chunk));
        // Large catalogs must not be concatenated and parsed on every network packet.
        // JSON completes on end. Persistent SSE streams can finish at a frame boundary.
        if (options.completeWhen && maximum > 2097152) {
          if (!/text\/event-stream/i.test(res.headers['content-type'] || '')) return;
          const part = frameTail + chunk.toString('latin1');
          frameTail = part.slice(-3);
          if (!/\r?\n\r?\n/.test(part)) return;
        }
        if (options.completeWhen && options.completeWhen(Buffer.concat(chunks).toString('utf8'), res.headers)) finish(null, true);
      });
      res.on('end', () => finish(null));
      res.on('error', () => finish(problem('CONNECTION_INTERRUPTED', 'The service connection was interrupted.', 502)));
      res.on('aborted', () => finish(problem('CONNECTION_INTERRUPTED', 'The service connection was interrupted.', 502)));
      res.on('close', () => { if (!settled) finish(problem('CONNECTION_INTERRUPTED', 'The service connection was interrupted.', 502)); });
    });
    req.on('error', () => finish(problem('CONNECTION_FAILED', 'The service could not be reached.', 502)));
    timer = setTimeout(() => finish(problem('CONNECTION_TIMEOUT', 'The service took too long to respond.', 504)), Math.max(1, timeout - (Date.now() - started)));
    timer.unref?.(); options.signal?.addEventListener('abort', abort, { once: true });
    if (body) req.write(body); req.end();
  });
}
async function json(value, options = {}, deps = {}) {
  const response = await request(value, options, deps);
  let data; try { data = JSON.parse(response.text); } catch { throw problem('INVALID_RESPONSE', 'The service returned an invalid response.', 502); }
  return { ...response, data };
}
module.exports = { publicAddress, publicUrl, request, runpodChat, json, problem };
