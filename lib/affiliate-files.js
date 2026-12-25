'use strict';

// Voice notes, clips, pictures and PDFs that the Instagram assistant may send.
// Instagram fetches a file by its address, so these are public on purpose.
const { randomUUID } = require('node:crypto');
const { problem, clean } = require('./marketing-ai-engine');
const BUCKET = 'affiliate-files', MB = 1024 * 1024;
const TYPES = { 'image/png': ['png', 8], 'image/jpeg': ['jpg', 8], 'image/gif': ['gif', 8], 'audio/mp4': ['m4a', 25], 'audio/x-m4a': ['m4a', 25], 'audio/aac': ['aac', 25], 'audio/wav': ['wav', 25], 'audio/x-wav': ['wav', 25], 'audio/mpeg': ['mp3', 25], 'video/mp4': ['mp4', 25], 'video/quicktime': ['mov', 25], 'video/webm': ['webm', 25], 'application/pdf': ['pdf', 25] };
const down = () => problem(503, 'STORAGE_UNAVAILABLE', 'The file could not be stored. Try again in a moment.');
async function upload(body, deps) {
  const type = TYPES[clean(body.type, 60).toLowerCase()], size = Number(body.size);
  if (!type) throw problem(400, 'ASSISTANT_INPUT', 'Choose a picture, a voice note (M4A, AAC, WAV or MP3), a video (MP4, MOV or WebM) or a PDF.');
  if (!Number.isSafeInteger(size) || size < 1 || size > type[1] * MB) throw problem(400, 'ASSISTANT_INPUT', 'This file is too large. The limit is ' + type[1] + ' MB.');
  const storage = deps.db.storage; if (!storage?.from) throw down();
  let found = await storage.getBucket(BUCKET);
  if (found.error) {
    const made = await storage.createBucket(BUCKET, { public: true, fileSizeLimit: 25 * MB, allowedMimeTypes: Object.keys(TYPES) });
    if (made.error && String(made.error.statusCode || made.error.status) !== '409') throw down();
    found = await storage.getBucket(BUCKET);
  }
  if (found.error || found.data?.public !== true) throw down();
  const path = randomUUID() + '.' + type[0], signed = await storage.from(BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (signed.error || !signed.data?.signedUrl) throw down();
  return { upload_url: signed.data.signedUrl, url: storage.from(BUCKET).getPublicUrl(path).data.publicUrl };
}
module.exports = { upload, TYPES };
