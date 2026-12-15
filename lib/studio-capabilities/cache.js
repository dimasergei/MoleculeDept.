'use strict';
const {createHash}=require('node:crypto');

// The signed inventory holds a fixed-length commitment to the manifest AND
// the bytes on disk. A filename alone, including a legacy heartbeat, cannot
// prove an installation. Never send a pathname or package contents to Studio.
function proof(digest,algorithm,checksum) {
  if(!/^[0-9a-f]{64}$/.test(digest)||!(
    algorithm==='sha256'&&/^[0-9a-f]{64}$/.test(checksum)||
    algorithm==='sha512'&&/^[0-9a-f]{128}$/.test(checksum)))return null;
  return createHash('sha256').update(['studio-archive-v1',digest,algorithm,checksum].join('\n')).digest('hex');
}
module.exports={proof};
