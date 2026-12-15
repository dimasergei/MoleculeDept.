'use strict';

// Only run during the offline image build. Both compressed and expanded
// bytes are pinned. Executable flags and library paths stay under /opt.
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {createBrotliDecompress}=require('node:zlib');
const {pipeline}=require('node:stream/promises');
const {execFileSync}=require('node:child_process');
const assets={
  chromium:'78af8b346e62fd075f14f898754c867a217302095cac0efb5560f9307aff3121',
  'al2023.tar':'66de01257581b09ba35e7ec236a6543c93c9e6fcc93c2ede93fa3f737b38dd98',
  'fonts.tar':'e24e5aad0e024c0c3c348df1cbb4a2d974b722fd0c125709d621ff8512250b37'
};
async function expand(){
  for(const [name,sha] of Object.entries(assets)){
    const file='/opt/'+name;
    await pipeline(fs.createReadStream('/assets/'+name+'.br'),createBrotliDecompress(),fs.createWriteStream(file,{flags:'wx'}));
    const hash=createHash('sha256');
    for await(const buf of fs.createReadStream(file))hash.update(buf);
    if(hash.digest('hex')!==sha)throw Error('Chromium package changed.');
    if(name.endsWith('.tar')){
      execFileSync('tar',['--no-same-owner','--no-same-permissions','-xf',file,'-C','/opt']);
      fs.unlinkSync(file);
    }else fs.chmodSync(file,0o555);
  }
  execFileSync('chmod',['-R','a+rX','/opt/lib','/opt/fonts','/opt/fonts.conf']);
}
if(require.main===module)expand().catch(e=>{console.error(e.message);process.exitCode=1;});
