'use strict';
const brand = require('../config/brand.json');
const {createHash,randomUUID}=require('node:crypto');
const {createStudioStore,publicFile}=require('./studio-store');
const BUCKET='pure-studio-private',MAX_BYTES=20*1024*1024,MAX_TEXT=250000;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MIMES={txt:'text/plain',md:'text/markdown',csv:'text/csv',json:'application/json',html:'text/html',pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',wav:'audio/wav',mp3:'audio/mpeg',flac:'audio/flac',webm:'audio/webm',mp4:'video/mp4',glb:'model/gltf-binary'};
function fail(status,code,message){throw Object.assign(new Error(message),{status,code,studioSafe:true});}
function metadata(name,mime,size){
 if(typeof name!=='string'||![...name].length||[...name].length>240||/[\\/\u0000-\u001f\u007f]/.test(name)||!name.trim())fail(400,'INVALID_FILE','Use a short file name without a path.');
 const inferred=MIMES[name.split('.').pop().toLowerCase()];mime=(mime||inferred||'application/octet-stream').toLowerCase();
 if(mime==='application/octet-stream'&&['video/mp4','audio/wav','audio/mpeg','audio/flac','audio/webm'].includes(inferred))mime=inferred;
 if(['audio/x-wav','audio/wave'].includes(mime))mime='audio/wav';
 if(mime==='audio/mp3')mime='audio/mpeg';
 if(mime==='audio/x-flac')mime='audio/flac';
 if(!/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(mime)||mime.length>150||!Number.isSafeInteger(size)||size<0||size>MAX_BYTES)fail(400,'INVALID_FILE','The file type or size is invalid. Upload at most 20 MiB.');
 return{name:name.trim(),mime,size};
}
function cleanText(text){return text.replace(/\u0000/g,'\ufffd').replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'');}
function truncated(text,wasTruncated=false){const chars=[...cleanText(text)];return{text:chars.slice(0,MAX_TEXT).join(''),status:'ready',truncated:wasTruncated||chars.length>MAX_TEXT};}
async function safeOfficeZip(buffer){
 const JSZip=require('jszip'),zip=await JSZip.loadAsync(buffer,{checkCRC32:false,createFolders:false});
 const entries=Object.values(zip.files).filter(entry=>!entry.dir);
 if(entries.length>2500)fail(400,'UNSAFE_ARCHIVE','This Office file exceeds the extraction limits.');
 let declared=0,expanded=0;
 for(const entry of entries){
  const size=entry._data?.uncompressedSize,compressed=entry._data?.compressedSize;
  const originalName=entry.unsafeOriginalName||entry.name;
  if(originalName.startsWith('/')||/^[A-Za-z]:/.test(originalName)||originalName.split(/[\\/]/).includes('..')||!Number.isSafeInteger(size)||size<0||size>16*1024*1024||size>Math.max(compressed||0,1)*200)fail(400,'UNSAFE_ARCHIVE','This Office file exceeds the extraction limits.');
  declared+=size;if(declared>40*1024*1024)fail(400,'UNSAFE_ARCHIVE','This Office file exceeds the extraction limits.');
  await new Promise((resolve,reject)=>{let tail='';const stream=entry.internalStream('uint8array');stream.on('data',data=>{expanded+=data.length;if(expanded>40*1024*1024){stream.pause();reject(Object.assign(new Error('Archive limit'),{code:'UNSAFE_ARCHIVE'}));return;}
   if(/\.xml$/i.test(entry.name)){const fragment=tail+Buffer.from(data).toString('utf8');if(/<!DOCTYPE|<!ENTITY/i.test(fragment)){stream.pause();reject(Object.assign(new Error('XML entity'),{code:'UNSAFE_ARCHIVE'}));return;}tail=fragment.slice(-32);}
  }).on('error',reject).on('end',resolve).resume();});
 }
 return zip;
}
async function officeArchive(buffer,mime){
 const zip=await safeOfficeZip(buffer),part={[MIMES.docx]:'word/document.xml',[MIMES.xlsx]:'xl/workbook.xml',[MIMES.pptx]:'ppt/presentation.xml'}[mime];
 if(!zip.file('[Content_Types].xml')||!part||!zip.file(part))fail(400,'INVALID_FILE','The Office file does not match its format.');
 return zip;
}
function xmlText(value){return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,entity=>{
 const named={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"};if(Object.hasOwn(named,entity))return named[entity];
 const n=entity[2].toLowerCase()==='x'?parseInt(entity.slice(3,-1),16):parseInt(entity.slice(2,-1),10);return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'\ufffd';
});}
function checkMagic(buffer,mime){
 if(mime==='application/pdf'&&!buffer.subarray(0,1024).includes(Buffer.from('%PDF-')))fail(400,'INVALID_FILE','The file is not a PDF.');
 if(mime==='image/png'&&!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))fail(400,'INVALID_FILE','The file is not a PNG image.');
 if(mime==='image/jpeg'&&(buffer[0]!==255||buffer[1]!==216||buffer[2]!==255))fail(400,'INVALID_FILE','The file is not a JPEG image.');
 if(mime==='image/webp'&&(buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WEBP'))fail(400,'INVALID_FILE','The file is not a WebP image.');
 if(mime==='audio/flac'&&buffer.toString('latin1',0,4)!=='fLaC')fail(400,'INVALID_FILE','The file is not FLAC audio.');
 if(mime==='audio/webm'&&(buffer.length<4||buffer.readUInt32BE(0)!==0x1a45dfa3))fail(400,'INVALID_FILE','The file is not WebM audio.');
 if(mime==='video/mp4'&&(buffer.length<12||buffer.toString('latin1',4,8)!=='ftyp'))fail(400,'INVALID_FILE','The file is not MP4 video.');
 if(mime==='audio/wav'&&(buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WAVE'))fail(400,'INVALID_FILE','The file is not WAV audio.');
 if(mime==='audio/mpeg'&&buffer.toString('ascii',0,3)!=='ID3'&&!(buffer[0]===255&&(buffer[1]&224)===224))fail(400,'INVALID_FILE','The file is not MP3 audio.');
}
async function extractBytes(buffer,{name,mime}){
 if(!Buffer.isBuffer(buffer))buffer=Buffer.from(buffer);if(buffer.length>MAX_BYTES)fail(413,'FILE_TOO_LARGE','The file exceeds 20 MiB.');
 checkMagic(buffer,mime);
 try{
  if(mime.startsWith('text/')||mime==='application/json'||(/\.(txt|md|csv|json)$/i.test(name)&&mime==='application/octet-stream'))return truncated(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
  if(mime==='application/pdf'){
   const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs'),pdfRoot=require('node:path').dirname(require.resolve('pdfjs-dist/package.json'));let task,doc;let text='',cut=false;
   pdfjs.GlobalWorkerOptions.workerSrc=require('node:url').pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
   try{task=pdfjs.getDocument({data:new Uint8Array(buffer),disableFontFace:true,useSystemFonts:true,isEvalSupported:false,stopAtErrors:true,verbosity:0,cMapUrl:pdfRoot+'/cmaps/',cMapPacked:true,standardFontDataUrl:pdfRoot+'/standard_fonts/',wasmUrl:pdfRoot+'/wasm/',useWorkerFetch:false});doc=await task.promise;cut=doc.numPages>80;
    for(let page=1;page<=Math.min(doc.numPages,80);page++){const p=await doc.getPage(page),content=await p.getTextContent();text+='\n'+content.items.map(item=>typeof item.str==='string'?item.str:'').join(' ');p.cleanup();if(text.length>MAX_TEXT*2){cut=true;break;}}
    return truncated(text,cut);
   }finally{if(task)await task.destroy().catch(()=>{});}
  }
  if(mime===MIMES.docx){await officeArchive(buffer,mime);const result=await require('mammoth').extractRawText({buffer},{externalFileAccess:false});return truncated(result.value);}
  if(mime===MIMES.pptx){const zip=await officeArchive(buffer,mime),slides=Object.keys(zip.files).filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a,b)=>Number(a.match(/(\d+)\.xml$/)[1])-Number(b.match(/(\d+)\.xml$/)[1]));let text='',cut=slides.length>100;
   for(const name of slides.slice(0,100)){const xml=await zip.file(name).async('string');text+='\n'+[...xml.matchAll(/<(?:[\w.-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?t\s*>/g)].map(match=>xmlText(match[1])).join(' ');if(text.length>MAX_TEXT*2){cut=true;break;}}
   return truncated(text,cut);
  }
  if(mime===MIMES.xlsx){await officeArchive(buffer,mime);const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();await book.xlsx.load(buffer);let text='',rows=0,cut=false;
   outer:for(const sheet of book.worksheets){text+='\n# '+sheet.name+'\n';for(let i=1;i<=Math.min(sheet.rowCount,5000);i++){if(++rows>5000){cut=true;break outer;}const row=sheet.getRow(i),cells=[];for(let col=1;col<=Math.min(row.cellCount,100);col++){const c=row.getCell(col);let v=c.value;if(v&&typeof v==='object'){if(Array.isArray(v.richText))v=v.richText.map(x=>x.text||'').join('');else if(Object.hasOwn(v,'result'))v=v.result;else if(Object.hasOwn(v,'text'))v=v.text;else v='';}cells.push(v==null?'':String(v));}text+=cells.join('\t')+'\n';if(text.length>MAX_TEXT*2){cut=true;break outer;}}if(sheet.rowCount>5000)cut=true;}
   return truncated(text,cut);
  }
  return{text:'',status:'unsupported',truncated:false};
 }catch(error){if(error?.studioSafe)throw error;if(error?.code==='UNSAFE_ARCHIVE')fail(400,'UNSAFE_ARCHIVE','This Office file exceeds safe extraction limits.');return{text:'',status:'failed',truncated:false};}
}
async function artifactBytes(content,mime){
 if(Buffer.isBuffer(content)||content instanceof Uint8Array){const bytes=Buffer.from(content);if(bytes.length>MAX_BYTES)fail(413,'FILE_TOO_LARGE','The artifact exceeds 20 MiB.');checkMagic(bytes,mime);if([MIMES.docx,MIMES.xlsx,MIMES.pptx].includes(mime))await officeArchive(bytes,mime);return bytes;}
 const raw=typeof content==='string'?content:JSON.stringify(content,null,2);if(typeof raw!=='string'||Buffer.byteLength(raw)>1024*1024)fail(400,'INVALID_ARTIFACT','Artifact input is too large.');
 if(mime==='application/pdf'){
  const {PDFDocument,StandardFonts,rgb}=require('pdf-lib'),doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica);let page=doc.addPage([612,792]),y=744,pages=1;
  for(const paragraph of cleanText(raw).split('\n')){let line='';for(const word of paragraph.split(/\s+/)){const next=line?line+' '+word:word;if(font.widthOfTextAtSize(next,11)>516&&line){page.drawText(line,{x:48,y,size:11,font,color:rgb(0.1,0.1,0.12)});y-=16;line=word;}else line=next;if(y<48){if(++pages>100)fail(400,'INVALID_ARTIFACT','The document is too long.');page=doc.addPage([612,792]);y=744;}}
   page.drawText(line,{x:48,y,size:11,font,color:rgb(0.1,0.1,0.12)});y-=20;if(y<48){if(++pages>100)fail(400,'INVALID_ARTIFACT','The document is too long.');page=doc.addPage([612,792]);y=744;}}
  return Buffer.from(await doc.save());
 }
 if(mime===MIMES.docx){const lines=cleanText(raw).split('\n');if(lines.length>10000)fail(400,'INVALID_ARTIFACT','The document is too long.');const {Document,Packer,Paragraph}=require('docx');return Packer.toBuffer(new Document({sections:[{children:lines.map(text=>new Paragraph({text}))}]}));}
 if(mime===MIMES.xlsx){const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();const input=typeof content==='string'?{sheets:[{name:'Data',rows:content.split('\n').map(line=>line.split('\t'))}]}:content;
  const sheets=Array.isArray(input?.sheets)?input.sheets:[{name:'Data',rows:Array.isArray(input)?input:[]}];if(sheets.length>20)fail(400,'INVALID_ARTIFACT','Use at most 20 worksheets.');let rows=0;
  for(const item of sheets){const sheet=book.addWorksheet(String(item.name||'Sheet').replace(/[\\/*?:\[\]]/g,' ').slice(0,31));if(!Array.isArray(item.rows))fail(400,'INVALID_ARTIFACT','Provide worksheet rows.');for(const row of item.rows){if(++rows>10000||!Array.isArray(row)||row.length>100)fail(400,'INVALID_ARTIFACT','The spreadsheet is too large.');sheet.addRow(row.map(v=>v==null?'':typeof v==='number'&&Number.isFinite(v)?v:String(v).slice(0,32767)));}sheet.views=[{state:'frozen',ySplit:1}];sheet.columns.forEach(c=>{c.width=22;});}
  return Buffer.from(await book.xlsx.writeBuffer());
 }
 if(mime===MIMES.pptx){const PptxGenJS=require('pptxgenjs'),deck=new PptxGenJS();deck.layout='LAYOUT_WIDE';deck.author=brand.name;
  const slides=Array.isArray(content?.slides)?content.slides:[{title:brand.name,body:raw}];if(slides.length<1||slides.length>40)fail(400,'INVALID_ARTIFACT','Use between 1 and 40 slides.');
  for(const entry of slides){const slide=deck.addSlide();slide.background={color:'FFFFFF'};slide.addText(String(entry.title||'').slice(0,180),{x:0.7,y:0.55,w:11.9,h:0.8,fontSize:30,bold:true,color:'111111',fontFace:'Arial',breakLine:false});const body=Array.isArray(entry.bullets)?entry.bullets.map(String).join('\n'):String(entry.body||entry.text||'');slide.addText(body.slice(0,2400),{x:0.75,y:1.7,w:11.7,h:4.9,fontSize:20,color:'2B2B2B',fontFace:'Arial',breakLine:false,paraSpaceAfterPt:12,fit:'shrink'});}
  return Buffer.from(await deck.write({outputType:'nodebuffer'}));
 }
 if(mime.startsWith('text/')||mime==='application/json')return Buffer.from(raw,'utf8');
 fail(400,'INVALID_ARTIFACT','This artifact format requires binary content.');
}
function createStudioFiles({store,db,ownerHash}){
 store||=createStudioStore({db,ownerHash});let bucketVerified=false;
 const storage=()=>{if(!db?.storage?.from)fail(503,'STORAGE_UNAVAILABLE','Private file storage is unavailable.');return db.storage.from(BUCKET);};
 const privateBucket=found=>!found?.error&&found?.data?.public===false&&Number.isFinite(Number(found.data.file_size_limit))&&Number(found.data.file_size_limit)>0&&Number(found.data.file_size_limit)<=MAX_BYTES;
 async function ensureBucket(){if(bucketVerified)return;storage();let found=await db.storage.getBucket(BUCKET);
  if(found.error&&([404,'404'].includes(found.error.statusCode||found.error.status)||found.error.message==='Bucket not found')){const made=await db.storage.createBucket(BUCKET,{public:false,fileSizeLimit:MAX_BYTES});if(made.error&&![409,'409'].includes(made.error.statusCode||made.error.status))fail(503,'STORAGE_UNAVAILABLE','Private file storage could not be prepared.');found=await db.storage.getBucket(BUCKET);}
  if(!privateBucket(found))fail(503,'STORAGE_UNAVAILABLE','Configure the private Studio bucket with a 20 MiB upload limit.');bucketVerified=true;
 }
 async function get(id,withText=false){if(!UUID.test(id||''))fail(400,'INVALID_FILE','Choose a valid file.');const file=await store.getFile({id,withText});if(file.bucket!==BUCKET||!/^[-a-f0-9]{36}\/[-a-f0-9]{36}$/.test(file.object_path||''))fail(503,'STORAGE_UNAVAILABLE','The saved file reference is unavailable.');return file;}
 async function bytes(file){const info=await storage().info(file.object_path);const size=Number(info.data?.size);if(info.error||!Number.isSafeInteger(size)||size<0||size>MAX_BYTES||size>file.size)fail(400,'INVALID_FILE','The uploaded file size does not match its reservation.');const downloaded=await storage().download(file.object_path);if(downloaded.error||!downloaded.data||downloaded.data.size>MAX_BYTES)fail(503,'STORAGE_UNAVAILABLE','The private file could not be read.');const buffer=Buffer.from(await downloaded.data.arrayBuffer());if(buffer.length!==size)fail(409,'FILE_CHANGED','The uploaded file changed.');return buffer;}
 async function completeUpload({id},kind='upload'){const file=await get(id);if(file.kind!==kind)fail(409,'CONFLICT','Only the original upload can be completed here.');if(file.status==='ready')return{file:publicFile(file)};if(file.status==='deleting')fail(409,'CONFLICT','This file is being deleted.');const buffer=await bytes(file),extracted=await extractBytes(buffer,file);const saved=await store.completeFile({id,size:buffer.length,mime:file.mime,sha256:createHash('sha256').update(buffer).digest('hex'),text:extracted.text,extractionStatus:extracted.status,truncated:extracted.truncated});return{file:publicFile(saved)};}
 return{
  // Private broker check only. Never accept a caller-selected origin, mint
  // an upload URL, or create a missing bucket as part of a GPU preflight.
  async workerDestination(originHash,formats=[]){
   if(typeof originHash!=='string'||!db?.storageUrl||!db.storage?.getBucket||!db.storage.from)return false;
   const url=new URL(db.storageUrl);
   if(url.protocol!=='https:'||url.username||url.password||createHash('sha256').update(url.origin).digest('hex')!==originHash)return false;
   // The client has a 20 second request deadline. Leave room to settle
   // this claim even if storage is slow. getBucket is a read-only lookup.
   let timeout;
   try{
    const found=await Promise.race([db.storage.getBucket(BUCKET),new Promise(resolve=>{timeout=setTimeout(resolve,6000);})]);
    if(!privateBucket(found)||found.data.id!=null&&found.data.id!==BUCKET)return false;
    const allowed=found.data.allowed_mime_types;
    return allowed==null||Array.isArray(allowed)&&formats.some(m=>allowed.includes(m)||allowed.includes(m.split('/')[0]+'/*'));
   }finally{clearTimeout(timeout);}
  },
  async beginUpload({requestId=randomUUID(),name,mime,size,projectId=null,threadId=null}){const fields=metadata(name,mime,size);await ensureBucket();const file=await store.reserveFile({requestId,...fields,projectId,threadId,kind:'upload'});if(file.status!=='pending')fail(409,'CONFLICT','This upload was already completed.');const signed=await storage().createSignedUploadUrl(file.object_path,{upsert:false});if(signed.error||!signed.data?.signedUrl||!signed.data?.token)fail(503,'STORAGE_UNAVAILABLE','The upload link could not be created.');return{file:publicFile(file),upload:{url:signed.data.signedUrl,token:signed.data.token,path:file.object_path,expires_in:7200}};},
  completeUpload,extract:completeUpload,
  async download({id}){const file=await get(id);if(file.status!=='ready')fail(409,'FILE_NOT_READY','This file is not ready.');const signed=await storage().createSignedUrl(file.object_path,60,{download:file.name});if(signed.error||!signed.data?.signedUrl)fail(503,'STORAGE_UNAVAILABLE','The download link could not be created.');return{file:publicFile(file),url:signed.data.signedUrl,expires_in:60};},
  async remove({id,version}){let file;try{file=await get(id);}catch(e){if(e.status===404)return{deleted:true};throw e;}if(file.version!==version)fail(409,'CONFLICT','This file changed. Refresh its details.');if(file.status!=='deleting'){await store.deleteFile({id,version});file=await get(id);}const removed=await storage().remove([file.object_path]);if(removed.error)fail(503,'STORAGE_UNAVAILABLE','File deletion is pending. Retry after refreshing.');await store.deleteFile({id,version:file.version,confirmed:true});return{deleted:true};},
  async beginWorkerArtifact({requestId,name,mime,size,projectId=null,threadId,runId}){
   const fields=metadata(name,mime,size);
   if(!UUID.test(requestId)||!UUID.test(threadId)||!UUID.test(runId)||!fields.size)fail(400,'INVALID_ARTIFACT','Invalid worker artifact.');
   await ensureBucket();
   const file=await store.reserveFile({requestId,...fields,projectId,threadId,runId,kind:'artifact'});
   if(file.status==='ready')return{file:publicFile(file)};
   if(file.status!=='pending')fail(409,'CONFLICT','Artifact is no longer pending.');
   const signed=await storage().createSignedUploadUrl(file.object_path,{upsert:false});
   if(signed.error||!signed.data?.signedUrl)fail(503,'STORAGE_UNAVAILABLE','Artifact upload unavailable.');
   return {file:publicFile(file),url:signed.data.signedUrl};
  },
  // Internal receipt check only. Bind the attachment to the active run and
  // read the immutable private object, never its truncated text extraction.
  async verifyWorkerTable({runId,input,validate,numeric=false}){
   if(!UUID.test(runId)||!UUID.test(input?.id)||!Number.isSafeInteger(input.bytes)||input.bytes<1||input.bytes>(numeric?8:2)*1024**2||
     !['text/csv','application/json'].includes(input.mime))fail(400,'INVALID_FILE','Check the table attachment.');
   const bound=await store.computeFile(runId,input.id);
   const file=await get(input.id);
   // file_get deliberately omits the checksum. compute_file is the
   // run-scoped source of it, and the bytes are checked again below.
   if(bound?.sha256!==input.sha256||[file,bound].some(f=>f?.id!==input.id||f.status!=='ready'||f.size!==input.bytes||f.mime!==input.mime))
     fail(409,'FILE_CHANGED','The table attachment changed.');
   const buffer=await bytes(file);
   if(buffer.length!==input.bytes||createHash('sha256').update(buffer).digest('hex')!==input.sha256)
     fail(409,'FILE_CHANGED','The table attachment changed.');
   await validate(buffer);
  },
  // Verify a saved private copy against the approved source bytes on every
  // use, including an idempotent retry after a lost upload response.
  async verifyTableCopy({id,content,projectId,name}){
   const file=await get(id,true);
   if(file.status!=='ready'||file.name!==name||file.mime!=='application/json'||file.kind!=='artifact'||
     file.project_id!==projectId||file.thread_id||file.run_id||file.text!==content||file.extraction?.truncated||
     file.size!==Buffer.byteLength(content)||!(await bytes(file)).equals(Buffer.from(content)))
     fail(409,'RESEARCH_CHANGED','Studio could not verify the saved table. Review your private files.');
   return publicFile(file);
  },
  async verifyWorkerArtifact({id,sha256,validate}){
   const file=await get(id);
   if(file.kind!=='artifact'||!file.run_id||!['pending','ready'].includes(file.status))fail(409,'CONFLICT','Artifact is unavailable.');
   const buffer=await bytes(file);
   if(buffer.length!==file.size||createHash('sha256').update(buffer).digest('hex')!==sha256)
     fail(409,'ARTIFACT_CHANGED','The output does not match its receipt.');
   await validate(buffer,file.mime);
   const extracted=await extractBytes(buffer,file);
   // No visibility change until the exact job receipt commits.
   return {id,size:buffer.length,mime:file.mime,sha256,text:extracted.text,extractionStatus:extracted.status,truncated:extracted.truncated};
  },
  async createArtifact({requestId=randomUUID(),name,mime,content,projectId=null,threadId=null,runId=null}){
   if(!UUID.test(requestId))fail(400,'INVALID_ARTIFACT','Use a valid artifact request identifier.');
   mime||=MIMES[String(name).split('.').pop().toLowerCase()]||'text/plain';const named=metadata(name,mime,0);mime=named.mime;name=named.name;
   let file=await store.fileByRequest({requestId});
   if(file){
    if(file.kind!=='artifact'||file.name!==name||file.mime!==mime||file.project_id!==projectId||file.thread_id!==threadId||file.run_id!==runId)fail(409,'REQUEST_CONFLICT','This artifact request was already used.');
    file=await get(file.id);if(file.status==='ready')return{file:publicFile(file)};
    if(file.status==='deleting')fail(409,'CONFLICT','This artifact is being deleted.');
    const found=await storage().info(file.object_path);
    if(!found.error)return completeUpload({id:file.id},'artifact');
    if(![404,'404'].includes(found.error.statusCode||found.error.status)&&!['Object not found','The resource was not found'].includes(found.error.message))fail(503,'STORAGE_UNAVAILABLE','The artifact could not be checked.');
   }
   let buffer;try{buffer=await artifactBytes(content,mime);}catch(error){if(error.studioSafe)throw error;fail(400,'INVALID_ARTIFACT','The artifact could not be generated in this format.');}
   const fields=metadata(name,mime,buffer.length);await ensureBucket();
   file||=await store.reserveFile({requestId,...fields,projectId,threadId,runId,kind:'artifact'});
   if(file.status==='ready')return{file:publicFile(file)};
   if(buffer.length>file.size)fail(409,'ARTIFACT_CHANGED','The artifact changed while its upload was pending.');
   const uploaded=await storage().upload(file.object_path,buffer,{contentType:mime,upsert:false,cacheControl:'0'});
   if(uploaded.error&&![409,'409','Duplicate'].includes(uploaded.error.statusCode||uploaded.error.status||uploaded.error.code))fail(503,'STORAGE_UNAVAILABLE','The artifact could not be saved.');
   return completeUpload({id:file.id},'artifact');
  },
  async read({id,offset=0,limit=20000}){const file=await get(id,true);if(file.status!=='ready')fail(409,'FILE_NOT_READY','This file is not ready.');const start=Math.max(0,Math.trunc(offset)||0),length=Math.max(1,Math.min(60000,Math.trunc(limit)||20000));return{file:publicFile(file),text:(file.text||'').slice(start,start+length),offset:start,has_more:(file.text||'').length>start+length};},
  async getContext({ids=[],projectId=null,maxCharacters=60000}){
   if(!Array.isArray(ids)||ids.length>20||ids.some(id=>!UUID.test(id)))fail(400,'INVALID_FILE','Choose at most 20 attachments.');
   const limit=Number.isFinite(maxCharacters)?Math.max(0,Math.min(100000,Math.trunc(maxCharacters))):60000,result={text:'',files:[],parts:[]};
   for(const id of [...new Set(ids)]){
    const file=await get(id,true);if(file.status!=='ready')fail(409,'FILE_NOT_READY','An attachment is not ready.');result.files.push(publicFile(file));
    if(['image/png','image/jpeg','image/webp'].includes(file.mime)){
     const signed=await storage().createSignedUrl(file.object_path,300);if(signed.error||!signed.data?.signedUrl)fail(503,'STORAGE_UNAVAILABLE','An image attachment could not be read.');
     result.parts.push({type:'image_url',image_url:{url:signed.data.signedUrl}});
    }else if(['audio/wav','audio/mpeg'].includes(file.mime)){
     if(file.size>10*1024*1024)fail(413,'AUDIO_TOO_LARGE','Audio prompts support WAV or MP3 files of at most 10 MiB.');
     const buffer=await bytes(file);checkMagic(buffer,file.mime);result.parts.push({type:'input_audio',input_audio:{data:buffer.toString('base64'),format:file.mime==='audio/wav'?'wav':'mp3'}});
    }else{
     const text=file.text||'[No extractable text is available. Do not infer file contents.]';
     result.text+=('\n--- Attached file: '+file.name+' ---\n'+text).slice(0,Math.max(0,limit-result.text.length));
    }
   }
   return result;
  }
 };
}
module.exports={createStudioFiles,extractBytes,artifactBytes,safeOfficeZip,MIMES,MAX_BYTES,MAX_TEXT,publicFile};
