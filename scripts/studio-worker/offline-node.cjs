'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {build}=require('esbuild');
const node='node@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070';
function check(ok){if(!ok)throw Error('Offline build input needs review.');}

// Bundle only the audited entry point. Never recursively include application
// dependencies, environment, tools, private manifests or the working tree.
async function bundle(entry,output,external=['studio-sharp']){
  const runtime=await build({entryPoints:[entry],bundle:true,platform:'node',format:'cjs',target:'node22',
    external,outfile:output,metafile:true});
  check(!Object.keys(runtime.metafile.inputs).some(name=>/admin-auth|studio-store|studio-connections|node_modules/.test(name)));
}
async function sharp(directory){
  const root=path.resolve(__dirname,'../..'),lock=require('../../package-lock.json').packages;
  // Resolve the Studio-only package and exactly its Linux binaries. The
  // storefront can keep an independent version in the same installation.
  for(const name of ['studio-sharp','@img/colour','studio-sharp/node_modules/@img/sharp-linux-x64',
    'studio-sharp/node_modules/@img/sharp-libvips-linux-x64','detect-libc','semver']) {
    const key='node_modules/'+name,source=path.join(root,key);
    const info=JSON.parse(await fs.readFile(path.join(source,'package.json'),'utf8'));
    const expected=name==='studio-sharp'?'sharp':name.split('/node_modules/').pop();
    check(info.name===expected&&info.version===lock[key].version&&lock[key].integrity.startsWith('sha512-'));
    if(name==='studio-sharp')check(info.version==='0.35.6');
    await fs.cp(source,path.join(directory,key),{recursive:true,filter:async file=>{
      if(file===path.join(source,'node_modules'))return false;
      const item=await fs.lstat(file);
      check(item.isFile()||item.isDirectory());
      return true;
    }});
  }
}
module.exports={node,bundle,sharp};
