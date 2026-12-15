'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const { createStudioStore } = require('../lib/studio-store');
const { createStudioFiles, extractBytes, safeOfficeZip, MIMES, MAX_BYTES } = require('../lib/studio-files');
let f, files;
test.before(async () => { f = await fixture(); });
test.beforeEach(async () => { await f.reset(); files = createStudioFiles({ db: f.db, store: f.store, ownerHash: f.owner }); });
test.after(async () => { await f?.pg.close(); });
test('private signed upload persists extraction, owner search, bounded context and downloadable bytes', async () => {
  const text = 'Synthetic supplier Alder can dispatch in seven days.', data = Buffer.from(text), thread = await f.thread();
  const prepared = await files.beginUpload({ requestId: randomUUID(), name: 'supplier.txt', mime: 'text/plain', size: data.length, threadId: thread.id });
  assert.equal(f.state.bucket.public, false); assert.equal(f.state.bucket.file_size_limit, MAX_BYTES); assert.equal(prepared.upload.expires_in, 7200);
  assert.ok(!Object.hasOwn(prepared.file, 'object_path')); assert.ok(!Object.hasOwn(prepared.file, 'owner_hash'));
  f.state.objects.set(prepared.upload.path, data);
  const completed = await files.completeUpload({ id: prepared.file.id });
  assert.equal(completed.file.status, 'ready'); assert.equal(completed.file.extraction.status, 'ready');
  assert.equal((await files.read({ id: prepared.file.id })).text, text);
  assert.equal((await f.store.searchFiles({ query: 'Alder' }))[0].id, prepared.file.id);
  assert.equal((await f.store.listFiles({ threadId: thread.id }))[0].id, prepared.file.id);
  const context = await files.getContext({ ids: [prepared.file.id], maxCharacters: 80 });
  assert.ok(context.text.includes('supplier.txt')); assert.ok(context.text.length <= 80); assert.deepEqual(context.parts, []);
  const downloaded = await files.download({ id: prepared.file.id }); assert.equal(downloaded.expires_in, 60); assert.equal(f.state.signed.at(-1).options.download, 'supplier.txt');
  const foreign = createStudioFiles({ db: f.db, ownerHash: f.other });
  await assert.rejects(foreign.download({ id: prepared.file.id }), { code: 'NOT_FOUND' });
  assert.deepEqual(await createStudioStore({ db: f.db, ownerHash: f.other }).listFiles(), []);
});
test('artifact request IDs replay without an additional upload and recover interrupted finalization', async () => {
  const firstId = randomUUID(), args = { requestId: firstId, name: 'analysis.md', mime: 'text/markdown', content: 'Synthetic retained output.' };
  const first = await files.createArtifact(args); assert.equal(first.file.kind, 'artifact'); assert.equal(f.state.uploads.length, 1);
  const replay = await files.createArtifact({ ...args, content: 'Compiler output is not rerun or substituted on replay.' });
  assert.equal(replay.file.id, first.file.id); assert.equal(f.state.uploads.length, 1);
  await assert.rejects(files.createArtifact({ ...args, name: 'changed.md' }), { code: 'REQUEST_CONFLICT' });
  const second = { requestId: randomUUID(), name: 'recover.txt', mime: 'text/plain', content: 'Synthetic pending result.' };
  f.state.failComplete = true; await assert.rejects(files.createArtifact(second), { code: 'STORAGE_UNAVAILABLE' });
  assert.equal(f.state.uploads.length, 2); const recovered = await files.createArtifact(second);
  assert.equal(recovered.file.status, 'ready'); assert.equal(f.state.uploads.length, 2); assert.equal(f.state.objects.size, 2);
});
test('private image context uses expiring image parts; invalid signatures and oversized objects fail closed', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aORsAAAAASUVORK5CYII=', 'base64');
  const made = await files.createArtifact({ name: 'pixel.png', mime: MIMES.png, content: png });
  assert.equal(made.file.extraction.status, 'unsupported');
  const ctx = await files.getContext({ ids: [made.file.id], maxCharacters: 0 });
  assert.equal(ctx.text, ''); assert.equal(ctx.parts[0].type, 'image_url'); assert.match(ctx.parts[0].image_url.url, /^https:/); assert.equal(f.state.signed.at(-1).expires, 300);
  await assert.rejects(files.createArtifact({ name: 'fake.png', mime: MIMES.png, content: Buffer.from('not an image') }), { code: 'INVALID_FILE' });
  const pending = await files.beginUpload({ name: 'short.txt', mime: 'text/plain', size: 3 }); f.state.objects.set(pending.upload.path, Buffer.from('too large'));
  await assert.rejects(files.completeUpload({ id: pending.file.id }), { code: 'INVALID_FILE' });
  assert.equal((await f.store.getFile({ id: pending.file.id })).status, 'pending');
});
test('compiled PDF, DOCX, XLSX and PPTX buffers are stored and genuinely extracted', async () => {
  const { compile } = require('../lib/studio-artifacts');
  const inputs = [
    { format: 'pdf', name: 'Review', content: 'Supplier Alder has seven days lead time.' },
    { format: 'docx', name: 'Review', content: '# Supplier review\nAlder has seven days lead time.' },
    { format: 'xlsx', name: 'Review', data: { sheets: [{ name: 'Suppliers', rows: [['Supplier', 'Lead days'], ['Alder', 7]] }] } },
    { format: 'pptx', name: 'Review', data: { slides: [{ title: 'Supplier review', body: ['Alder: seven days lead time', 'Synthetic evidence only'] }] } }
  ];
  for (const input of inputs) {
    const compiled = await compile(input), saved = await files.createArtifact({ ...compiled });
    assert.equal(saved.file.extraction.status, 'ready', input.format);
    const read = await files.read({ id: saved.file.id }); assert.match(read.text, /Alder/, input.format);
    assert.ok(f.state.objects.get((await f.store.getFile({ id: saved.file.id })).object_path).length > 100);
  }
});
test('Office archives reject excessive expansion, path traversal and XML entities', async () => {
  const JSZip = require('jszip');
  const unsafe = new JSZip().file('word/document.xml', '<!DOCTYPE x [<!ENTITY secret SYSTEM "file:///etc/passwd">]><x/>');
  await assert.rejects(safeOfficeZip(await unsafe.generateAsync({ type: 'nodebuffer' })), { code: 'UNSAFE_ARCHIVE' });
  const path = new JSZip().file('../escape.xml', '<x/>');
  await assert.rejects(safeOfficeZip(await path.generateAsync({ type: 'nodebuffer' })), { code: 'UNSAFE_ARCHIVE' });
  const bomb = new JSZip().file('word/document.xml', 'x'.repeat(2 * 1024 * 1024));
  await assert.rejects(safeOfficeZip(await bomb.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })), { code: 'UNSAFE_ARCHIVE' });
  const wrong = new JSZip().file('[Content_Types].xml', '<Types/>').file('xl/workbook.xml', '<workbook/>');
  await assert.rejects(extractBytes(await wrong.generateAsync({ type: 'nodebuffer' }), { name: 'wrong.docx', mime: MIMES.docx }), { code: 'INVALID_FILE' });
});
test('failed storage deletion remains retryable without removing metadata or unrelated files', async () => {
  const created = await files.createArtifact({ name: 'remove.txt', content: 'Remove this synthetic file.' });
  const retained = await files.createArtifact({ name: 'keep.txt', content: 'Retain this synthetic file.' });
  f.state.failRemove = true; await assert.rejects(files.remove({ id: created.file.id, version: created.file.version }), { code: 'STORAGE_UNAVAILABLE' });
  const deleting = await f.store.getFile({ id: created.file.id }); assert.equal(deleting.status, 'deleting'); assert.equal(f.state.objects.size, 2);
  f.state.failRemove = false; await files.remove({ id: deleting.id, version: deleting.version });
  await assert.rejects(f.store.getFile({ id: created.file.id }), { code: 'NOT_FOUND' });
  assert.equal((await f.store.getFile({ id: retained.file.id })).status, 'ready'); assert.equal(f.state.objects.size, 1);
});
test('WAV and MP3 attachments produce actual bounded audio input bytes', async () => {
const wav=Buffer.alloc(46);wav.write('RIFF',0);wav.writeUInt32LE(38,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(2,40);
const created=await files.createArtifact({name:'sample.wav',mime:'audio/wav',content:wav}),ctx=await files.getContext({ids:[created.file.id]});
assert.equal(ctx.parts[0].type,'input_audio');assert.equal(ctx.parts[0].input_audio.format,'wav');assert.deepEqual(Buffer.from(ctx.parts[0].input_audio.data,'base64'),wav);
const mp3=Buffer.from([0x49,0x44,0x33,4,0,0,0,0,0,0]),made=await files.createArtifact({name:'sample.mp3',mime:'audio/mpeg',content:mp3});assert.equal((await files.getContext({ids:[made.file.id]})).parts[0].input_audio.format,'mp3');
await assert.rejects(files.createArtifact({name:'false.wav',mime:'audio/wav',content:Buffer.from('false audio')}),{code:'INVALID_FILE'});
await f.pg.query('update pure_admin.studio_files set size=$2 where id=$1',[created.file.id,10*1024*1024+1]);await assert.rejects(files.getContext({ids:[created.file.id]}),{code:'AUDIO_TOO_LARGE'});
});

test('worker media aliases normalize at reservation, verify the actual file type and reject mislabeled bytes',async ()=>{
  for(const [name,provided,mime,header] of [
    ['clip.mp4','application/octet-stream','video/mp4','\0\0\0\x1cftypisom'],
    ['note.wav','audio/x-wav','audio/wav','RIFF\0\0\0\0WAVE'],
    ['note.wav','audio/wave','audio/wav','RIFF\0\0\0\0WAVE'],
    ['note.mp3','audio/mp3','audio/mpeg','ID3'],
    ['note.flac','audio/x-flac','audio/flac','fLaC'],
    ['note.flac',undefined,'audio/flac','fLaC'],
    ['note.webm','application/octet-stream','audio/webm','\x1a\x45\xdf\xa3']
  ]){
    const bytes=Buffer.from(header,'latin1');
    const {upload,file}=await files.beginUpload({name,mime:provided,size:bytes.length});
    assert.equal(file.mime,mime);
    f.state.objects.set(upload.path,Buffer.alloc(bytes.length));
    await assert.rejects(files.completeUpload({id:file.id}),{code:'INVALID_FILE'});
    f.state.objects.set(upload.path,bytes);
    const ready=(await files.completeUpload({id:file.id})).file;
    assert.equal(ready.status,'ready');
    assert.equal(ready.mime,mime);
    assert.equal(ready.extraction.status,'unsupported');
  }
});
