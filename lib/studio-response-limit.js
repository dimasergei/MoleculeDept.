'use strict';

async function bytes(response, maximum) {
  if (!response.ok || !response.body) throw Error('Upstream request failed');
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maximum) throw Error('Response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function metadata(response) {
  return JSON.parse((await bytes(response, 2 * 1024 * 1024)).toString('utf8'));
}

module.exports = {bytes,metadata};
