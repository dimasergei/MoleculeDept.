'use strict';

// Invoked by node -e in a new non-root container with no host mounts.
const fs=require('node:fs');
const path=require('node:path');
const {files,entry,method,value}=JSON.parse(fs.readFileSync(0,'utf8'));
const root='/tmp/adapter';
fs.mkdirSync(root,{mode:0o700});
for(const [name,code] of Object.entries(files)){
  const file=path.resolve(root,name);
  if(!file.startsWith(root+'/')||!/\.(c?js)$/.test(file))process.exit(1);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,code,{flag:'wx'});
}
if(!Object.hasOwn(files,entry))process.exit(1);
const mod=require(path.join(root,entry));
if(method!=='default'&&!Object.hasOwn(mod,method))process.exit(1);
const text=method==='default'?mod(value):mod[method](value);
if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>22000)process.exit(1);
process.stdout.write(JSON.stringify({text}));
