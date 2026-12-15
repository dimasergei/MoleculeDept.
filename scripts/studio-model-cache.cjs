'use strict';
// Run only on the storage worker after reviewing the pinned revision and license.
// The destination directory must be operator-controlled.
const fs = require('node:fs/promises');
const {createHash,randomUUID} = require('node:crypto');
const path = require('node:path');
const {Readable,Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const {createReadStream} = require('node:fs');

function validate({repository,revision,file,sha256,size}) {
  if (!/^[\w-][\w.-]{0,95}\/[\w-][\w.-]{0,95}$/.test(repository) ||
      !/^[a-f0-9]{40}$/.test(revision) || !/^[\w-][\w.-]{0,150}\.(gguf|safetensors)$/.test(file) ||
      !/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(size) || size<1 || size>64*1024**3)
    throw Error('Invalid model manifest');
}
async function install({directory,repository,revision,file,sha256,size,signal:external},fetchImpl=fetch) {
  validate({repository,revision,file,sha256,size});
  const signal=AbortSignal.any([AbortSignal.timeout(1800000),...(external?[external]:[])]);
  signal.throwIfAborted();
  const root = await fs.realpath(directory);
  const target = path.join(root,sha256+path.extname(file));
  const temp = path.join(root,'.studio-'+randomUUID());
  const receipt = {repository,revision,file,sha256,size,filename:path.basename(target)};
  async function existing() {
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.size!==size) throw Error('Inconsistent cache entry');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(target,{signal})) hash.update(chunk);
    if (hash.digest('hex')!==sha256) throw Error('Cache checksum mismatch');
    return {...receipt,cached:true};
  }
  try { return await existing(); } catch(error) { if (error.code!=='ENOENT') throw error; }
  const disk = await fs.statfs(root);
  if (disk.bavail*disk.bsize < size+1024**3) throw Error('Insufficient free disk');
  let url = new URL('https://huggingface.co/'+repository+'/resolve/'+revision+'/'+file);

  for (let i=0; i<5; i++) {
    if (url.protocol!=='https:' || url.port || url.username || url.password ||
        !['huggingface.co','cdn-lfs.huggingface.co','cdn-lfs.hf.co','cdn-lfs-us-1.hf.co','cas-bridge.xethub.hf.co','us.aws.cdn.hf.co'].includes(url.hostname))
      throw Error('Unapproved model origin');
    const response = await fetchImpl(url.href,{signal,redirect:'manual',credentials:'omit'});
    if ([301,302,303,307,308].includes(response.status) && response.headers.get('location')) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location'),url);
      continue;
    }
    if (response.status!==200 || !response.body) throw Error('Model unavailable');
    const hash = createHash('sha256');
    let count = 0;
    const handle = await fs.open(temp,'wx',0o600);
    try {
      await pipeline(Readable.fromWeb(response.body),new Transform({
        transform(chunk,encoding,done) {
          count+=chunk.length;
          if (count>size) return done(Error('Model exceeds approved size'));
          hash.update(chunk); done(null,chunk);
        }
      }),handle.createWriteStream(),{signal});
      if (count!==size || hash.digest('hex')!==sha256) throw Error('Model checksum or size mismatch');
      signal.throwIfAborted();
      try { await fs.link(temp,target); }
      catch(error) { if (error.code==='EEXIST') return await existing(); throw error; }
      return {...receipt,cached:false};
    } finally { await handle.close(); await fs.unlink(temp); }
  }
  throw Error('Too many model redirects');
}

if (require.main===module) {
  const [mode,directory,repository,revision,file,sha256,size] = process.argv.slice(2);
  if (mode!=='install-approved') throw Error('Expected install-approved DIRECTORY REPOSITORY REVISION FILE SHA256 BYTES');
  install({directory,repository,revision,file,sha256,size:Number(size)})
    .then(receipt=>console.log(JSON.stringify(receipt)))
    .catch(()=>{console.error('Could not verify or install the approved file.');process.exitCode=1;});
}
module.exports={install,validate};
