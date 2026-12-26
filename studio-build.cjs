'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const JSZip=require('jszip');
async function build({root=process.cwd(),out=path.join(root,'public-build')}={}) {
  await require('./scripts/build-studio-assets.cjs').buildStudioAssets({root,out});
  const zip=new JSZip(),files=['README.md','pure-desktop.swift','companion.cjs','suite-tools.cjs','suite-control.cjs','suite-manifest.cjs','harness-util.cjs','harness-transport.cjs','harness-tools-fs.cjs','harness-tools-exec.cjs','harness-tools-web.cjs','harness-mcp.cjs','harness-permissions.cjs','package.json','package-lock.json','admin-studio-local-models.js','admin-studio-ollama.js','admin-studio-local-work.js','admin-studio-mac-link.js'];
  const date=new Date('2026-11-01T00:00:00.000Z'),manifest={version:1,files:{}};
  for(const file of files) {
    const content=await fs.readFile(path.join(root,file.startsWith('admin-studio-')?'':'companion',file));
    manifest.files[file]={bytes:content.length,sha256:createHash('sha256').update(content).digest('hex')};
    zip.file('pure-studio-companion/'+file,content,{date,unixPermissions:file.endsWith('.cjs')?0o100755:0o100644,createFolders:false});
  }
  const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:9},platform:'UNIX'});
  await fs.mkdir(path.join(out,'downloads'),{recursive:true});
  await packageMacSetup(root, out);
  await fs.writeFile(path.join(out,'downloads','pure-studio-companion.zip'),bytes);
  await fs.writeFile(path.join(out,'downloads','pure-studio-companion-manifest.json'),JSON.stringify({...manifest,archive_sha256:createHash('sha256').update(bytes).digest('hex')},null,2)+'\n');
  const ext=new JSZip(); for(const name of ['manifest.json','controls.html','controls.js','worker.js'])ext.file(name,await fs.readFile(path.join(root,'chrome-extension',name)),{date,createFolders:false});
  await fs.writeFile(path.join(out,'downloads','pure-studio-chrome.zip'),await ext.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
  await fs.copyFile(path.join(root,'studio-chrome-setup.html'),path.join(out,'studio-chrome-setup.html'));
  await fs.copyFile(path.join(root,'docs/chrome-operational-audit.txt'),path.join(out,'downloads/chrome-operational-audit.txt'));
  for (const name of ['admin-light.css','admin-studio-light.css','admin-mobile-home.html','admin-mobile-menu.html','admin-mobile.js','admin-mobile.css','admin-mobile-app.css']) await fs.copyFile(path.join(root,name),path.join(out,name));
  const ios=new JSZip(),iosManifest={version:1,files:{}};
  async function addIos(directory,relative='') {
    for (const entry of (await fs.readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || ['build','DerivedData','xcuserdata'].includes(entry.name)) continue;
      const name=relative?relative+'/'+entry.name:entry.name,full=path.join(directory,entry.name);
      if(entry.isDirectory())await addIos(full,name);
      else if(entry.isFile()) {
        const content=await fs.readFile(full);
        iosManifest.files[name]={bytes:content.length,sha256:createHash('sha256').update(content).digest('hex')};
        ios.file('pure-ios/'+name,content,{date,unixPermissions:name.endsWith('.command')?0o100755:0o100644,createFolders:false});
      }
    }
  }
  await addIos(path.join(root,'ios'));
  const iosBytes=await ios.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:9},platform:'UNIX'}),iosHash=createHash('sha256').update(iosBytes).digest('hex');
  await fs.writeFile(path.join(out,'downloads','pure-ios.zip'),iosBytes);
  await fs.writeFile(path.join(out,'downloads','pure-ios-manifest.json'),JSON.stringify({...iosManifest,archive_sha256:iosHash},null,2)+'\n');
  return {bytes:bytes.length,files:files.length,ios:{bytes:iosBytes.length,files:Object.keys(iosManifest.files).length,sha256:iosHash}};
}
if(require.main===module)build().then(result=>process.stdout.write('Studio companion packaged: '+result.files+' files, '+result.bytes+' bytes. PURE iOS packaged: '+result.ios.files+' files, '+result.ios.bytes+' bytes.\n')).catch(error=>{process.stderr.write(error.message+'\n');process.exitCode=1;});
async function packageMacSetup(root, out) {
  // Keep the destructive action out of the setup archive entirely.
  for (const [name, archive] of [
    ['PURE-Studio-Setup.command', 'pure-studio-mac.zip'],
    ['PURE-Studio-Remove.command', 'pure-studio-mac-remove.zip']
  ]) {
    const zip = new JSZip();
    const content = await fs.readFile(path.join(root, 'downloads', name));
    zip.file(name, content, { date: new Date('2026-12-13T00:00:00Z'), unixPermissions: 0o100755 });
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', platform: 'UNIX' });
    await fs.writeFile(path.join(out, 'downloads', archive), bytes);
  }
}
module.exports={build,packageMacSetup};
