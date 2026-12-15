(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  modules.files = ctx => {
    const { node, button, api } = ctx;
    let records = [], picked = new Map(), uploading = 0, generation = 0, loadSequence = 0, scope = 'conversation', refreshDialog = null, loading = false, loadError = null;
    const controllers = new Set(), hiddenByScope = new Map(), pickerInputs = new Set();
    const fileLimit = 20 * 1024 * 1024;
    const hiddenKey = () => 'pure-studio-hidden-files-v1:' + JSON.stringify([ctx.identity?.() || '', ctx.thread().id || '']);
    function hiddenFiles() {
      const key = hiddenKey();
      if (!hiddenByScope.has(key)) {
        let ids = [];
        try { const value = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(value)) ids = value.filter(id => typeof id === 'string' && id.length < 160); } catch {}
        hiddenByScope.set(key, new Set(ids));
      }
      return hiddenByScope.get(key);
    }
    function setHidden(file, hidden) {
      const ids = hiddenFiles(); if (hidden) ids.add(file.id); else ids.delete(file.id);
      try { localStorage.setItem(hiddenKey(), JSON.stringify([...ids])); } catch {}
      render();
    }
    const safeName = value => String(value || 'download').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || 'download';
    function fileUrl(value) {
      if (typeof value !== 'string' || !value.trim()) throw new Error('The file link is invalid.');
      const url = new URL(value, location.origin);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || (location.protocol === 'https:' && url.protocol !== 'https:')) throw new Error('The file link is invalid.');
      return url;
    }
    async function boundedBlob(response, controller, mime) {
      if (!response.ok) throw new Error('The file could not be downloaded. Try again.');
      if (Number(response.headers.get('content-length') || 0) > fileLimit) { controller.abort(); throw new Error('This file exceeds the 20 MB download limit.'); }
      let blob;
      if (response.body?.getReader) {
        const reader = response.body.getReader(), parts = []; let size = 0, finished = false;
        try {
          for (;;) { const next = await reader.read(); if (next.done) { finished = true; break; } size += next.value.byteLength; if (size > fileLimit) throw new Error('This file exceeds the 20 MB download limit.'); parts.push(next.value); }
          blob = new Blob(parts, { type: mime });
        } finally { if (!finished) { controller.abort(); await reader.cancel().catch(() => {}); } reader.releaseLock(); }
      } else blob = await response.blob();
      if (blob.size > fileLimit) throw new Error('This file exceeds the 20 MB download limit.');
      return blob;
    }
    const workerOutput = file => file.kind === 'artifact' && !!file.run_id &&
      /^studio-[0-9a-f-]{36}\.[a-z0-9]+$/i.test(file.name);
    const results = { ridge: 'Regression model', logistic: 'Binary classifier', predictions: 'Predictions',
      statistics: 'Column statistics', table: 'Table', observations: 'Page results' };
    const researchTable = file => file?.kind === 'artifact' && !file.run_id && !file.thread_id &&
      file.mime === 'application/json' && /^Research-[0-9a-f-]{36}-[0-9a-f]{10}\.json$/.test(file.name);
    function fileTitle(file) {
      if (researchTable(file)) return 'Research table · ' + file.name.slice(-15, -5);
      if (!workerOutput(file)) return file.name;
      const format = file.name.split('.').pop().toUpperCase();
      if (format === 'SAFETENSORS') return 'Studio LoRA';
      if (Object.hasOwn(results, file.result_type)) return results[file.result_type] + ' · ' + format;
      const kind = { image: 'Image', video: 'Video', audio: 'Audio', model: '3D model' }[file.mime.split('/')[0]] || 'Result';
      return kind + ' · ' + format;
    }
    function describe(file, copy, details) {
      const title = node('strong', null, fileTitle(file));
      if (workerOutput(file)) {
        title.title = file.name;
        details += ' · ' + file.name.slice(7, 15);
      }
      copy.append(title, node('p', null, details));
    }
    async function verifyFile(file, result, blob) {
      if (Number.isSafeInteger(file.size) && file.size >= 0 && file.size !== blob.size)
        throw new Error('The downloaded file size changed. Refresh Files and try again.');
      const expected = result.sha256;
      if (expected === undefined && !workerOutput(file)) return;
      if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected) || !crypto.subtle)
        throw new Error('Studio could not verify the file. Refresh Files and try again.');
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
      const digest = Array.from(hash, n => n.toString(16).padStart(2, '0')).join('');
      if (expected !== digest) throw new Error('The file checksum changed. Refresh Files and try again.');
    }
    async function checkMedia(blob, mime) {
      const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      const match = (start, text) => String.fromCharCode(...bytes.slice(start, start + text.length)) === text;
      if (mime === 'video/mp4' && match(4, 'ftyp') || mime === 'audio/wav' && match(0, 'RIFF') && match(8, 'WAVE') ||
          mime === 'audio/mpeg' && (match(0, 'ID3') || bytes[0] === 255 && (bytes[1] & 224) === 224) ||
          mime === 'audio/webm' && match(0, '\x1a\x45\xdf\xa3') || mime === 'audio/flac' && match(0, 'fLaC')) return;
      throw new Error('The media format does not match this file. Try downloading it.');
    }
    async function base64(blob) {
      const values = new Uint8Array(await blob.arrayBuffer()), chunks = [];
      for (let offset = 0; offset < values.length; offset += 32768) chunks.push(String.fromCharCode(...values.subarray(offset, offset + 32768)));
      return btoa(chunks.join(''));
    }
    const imageFile = file => /^image\/(png|jpeg|webp)$/.test(file.mime);
    const htmlFile = file => file.mime === 'text/html';
    const audio = new Set(['audio/wav', 'audio/mpeg', 'audio/flac', 'audio/webm']);
    const mediaFile = file => audio.has(file.mime) || file.mime === 'video/mp4';
    const meshFile = file => workerOutput(file) && file.mime === 'model/gltf-binary' && !!modules.mesh;
    const dataFile = file => workerOutput(file) && ['text/csv','application/json'].includes(file.mime) &&
      file.size <= 2 * 1024 * 1024 && !!modules.dataPreview;
    const previewable = file => imageFile(file) || htmlFile(file) || mediaFile(file) || meshFile(file) || dataFile(file);
    const readable = file => file.status === 'ready' && (file.extraction?.status === 'ready' || imageFile(file));
    // These formats are bytes for an approved worker. Text extraction
    // status does not signal readiness for a decoder or model loader.
    const workerOnly = file => file.status === 'ready' && (mediaFile(file) ||
      (file.mime === 'application/x-safetensors' && file.kind === 'artifact') ||
      (file.mime === 'application/pdf' && !readable(file)));
    const attachable = file => workerOnly(file) || readable(file);
    const bytes = value => { const size = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN; return !Number.isFinite(size) || size < 0 ? 'Size unavailable' : size === 0 ? '0 B' : size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB'; };
    const summary = file => file.status === 'pending' ? 'Uploading / processing' : file.status === 'failed' ? 'Upload or processing failed' : workerOnly(file) ? 'Ready for workers' : readable(file) ? (file.extraction?.truncated ? 'Ready · extraction truncated' : 'Ready') : 'Stored · this format cannot be read by the available tools';
    function render() {
      ctx.attachments.replaceChildren(); ctx.attachments.hidden = !picked.size;
      for (const file of picked.values()) { const chip = node('div', 'st-file-chip'), title = node('span', null, fileTitle(file) + ' · ' + summary(file)); title.title = file.name + ' · ' + summary(file); const remove = button('×', '', () => { picked.delete(file.id); render(); }); remove.setAttribute('aria-label', 'Remove ' + file.name + ' from message'); chip.append(title, remove); ctx.attachments.append(chip); }
      ctx.artifacts.replaceChildren();
      const hidden = hiddenFiles(), artifacts = records.filter(file => file.kind === 'artifact' && file.thread_id === ctx.thread().id && file.status === 'ready' && !hidden.has(file.id)); ctx.artifacts.hidden = !artifacts.length;
      for (const file of artifacts) {
        const row = node('div', 'st-artifact'), copy = node('div', 'st-resource-copy'), actions = node('div', 'st-resource-actions');
        row.dataset.fileId = file.id;
        if (workerOutput(file)) row.classList.add('st-worker-artifact');
        describe(file, copy, bytes(file.size));
        if (previewable(file)) actions.append(button('Preview', 'st-text-button', event => void preview(file, event.currentTarget)));
        actions.append(button('Download', 'st-text-button', event => void download(file, event.currentTarget)));
        if (workerOnly(file) || (workerOutput(file) && readable(file))) {
          const selected = picked.has(file.id);
          const reuse = button(selected ? 'Detach' : 'Attach', 'st-text-button', () => {
            if (ctx.locked()) return;
            if (picked.has(file.id)) picked.delete(file.id); else picked.set(file.id, file);
            const focus = reuse === document.activeElement;
            render();
            if (focus) [...ctx.artifacts.children].find(el => el.dataset.fileId === file.id)
              ?.querySelector('[aria-pressed]')?.focus({ preventScroll: true });
          });
          reuse.setAttribute('aria-pressed', String(selected));
          reuse.setAttribute('aria-label', (selected ? 'Detach ' : 'Attach ') + file.name);
          actions.append(reuse);
        }
        const dismiss = button('×', 'st-artifact-dismiss', () => { setHidden(file, true); (ctx.artifacts.querySelector('.st-artifact-dismiss') || document.getElementById('st-add-open'))?.focus({ preventScroll: true }); });
        dismiss.setAttribute('aria-label', 'Hide ' + file.name + ' from conversation'); dismiss.title = 'Hide from conversation. Saved in Files.';
        row.append(copy, actions, dismiss); ctx.artifacts.append(row);
      }
      ctx.controls(); refreshDialog?.();
    }
    function reset() { for (const input of pickerInputs) input.remove(); pickerInputs.clear(); hiddenByScope.clear(); generation++; for (const controller of controllers) controller.abort(); controllers.clear(); uploading = 0; loading = false; loadError = null; scope = 'conversation'; records = []; picked.clear(); refreshDialog = null; ctx.attachments.replaceChildren(); ctx.attachments.hidden = true; ctx.artifacts.replaceChildren(); ctx.artifacts.hidden = true; }
    function clearSelection() { for (const input of pickerInputs) input.remove(); pickerInputs.clear(); generation++; for (const controller of controllers) controller.abort(); controllers.clear(); uploading = 0; loading = false; loadError = null; scope = 'conversation'; picked.clear(); render(); }
    async function load() {
      const ticket = generation, loadTicket = ++loadSequence, epoch = ctx.epoch(), thread = ctx.thread().id, project = ctx.projectId();
      const current = () => ticket === generation && loadTicket === loadSequence && ctx.alive(epoch) && ctx.thread().id === thread && ctx.projectId() === project;
      loading = true; loadError = null; refreshDialog?.();
      ctx.artifacts.replaceChildren(); ctx.artifacts.hidden = true;
      const query = scope === 'workspace' ? '' : scope === 'project' && project ? '&project_id=' + encodeURIComponent(project) : thread ? '&thread_id=' + encodeURIComponent(thread) : project ? '&project_id=' + encodeURIComponent(project) : '';
      try {
        const result = await api('files' + query); if (!current()) return;
        loading = false;
        records = result.files || [];
        for (const [id] of picked) { const saved = records.find(file => file.id === id); if (saved) picked.set(id, saved); }
        render();
      } catch (error) { if (current()) { loading = false; loadError = error.message; refreshDialog?.(); ctx.notice('Files could not be loaded. ' + error.message, true); } }
    }
    async function download(file, trigger) {
      const epoch = ctx.epoch(), ticket = generation, controller = new AbortController(), native = window.PureNativeFiles?.save;
      let closed = false, objectUrl = null, status = null, content = null;
      const current = () => !closed && ticket === generation && ctx.alive(epoch);
      const cleanup = () => { closed = true; controller.abort(); controllers.delete(controller); if (objectUrl) URL.revokeObjectURL(objectUrl); };
      controllers.add(controller);
      if (!native) {
        content = ctx.openDialog('Save file', trigger);
        status = node('p', 'st-notice', 'Preparing ' + file.name + '…'); status.setAttribute('role', 'status');
        content.append(node('strong', 'st-download-name', file.name), status); ctx.setDialogCleanup(cleanup);
      }
      const originalText = trigger?.textContent;
      if (native && trigger) { trigger.disabled = true; trigger.textContent = 'Preparing…'; }
      try {
        const result = await api('file_download', { id: file.id }); if (!current()) return;
        const url = fileUrl(result.url), response = await fetch(url.href, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', signal: controller.signal });
        const blob = await boundedBlob(response, controller, file.mime || 'application/octet-stream'); if (!current()) return;
        await verifyFile(file, result, blob); if (!current()) return;
        const name = safeName(file.name);
        if (native) {
          const encoded = await base64(blob); if (!current()) return;
          await window.PureNativeFiles.save({ name, mime: file.mime || blob.type || 'application/octet-stream', base64: encoded });
          return;
        }
        const saved = new File([blob], name, { type: file.mime || blob.type || 'application/octet-stream' });
        // Share is invoked by this fresh button tap, after fetching the bytes.
        // Awaiting a signed URL inside the original tap loses iOS activation.
        let shareable = false;
        try { shareable = Boolean(navigator.share && navigator.canShare?.({ files: [saved] })); } catch {}
        objectUrl = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
        const link = node('a', 'st-button', shareable ? 'Download instead' : 'Save to device');
        link.href = objectUrl; link.download = name; link.rel = 'noopener';
        if (shareable) {
          const save = button('Save to device', 'st-button st-primary', () => {
            if (!current() || save.disabled) return;
            save.disabled = true; status.textContent = 'Choose Save to Files or another destination.';
            // Keep the native call synchronous with the user gesture.
            let sharing;
            try { sharing = navigator.share({ files: [saved], title: name }); }
            catch (error) { sharing = Promise.reject(error); }
            Promise.resolve(sharing).then(() => { if (current()) { save.disabled = false; status.textContent = 'The share sheet has closed. Your file stays available in Files.'; } }).catch(error => {
              if (!current()) return; save.disabled = false;
              status.textContent = error.name === 'AbortError' ? 'Ready to save when you are.' : 'Sharing is unavailable here. Use Download instead.';
            });
          });
          content.append(save); status.textContent = 'Tap Save to device, then choose Save to Files.';
        } else status.textContent = 'Your file is ready to download.';
        content.append(link);
        // Desktop browsers can complete a download immediately. Mobile gets an
        // explicit fresh tap so the host can open its system download UI.
        if (!shareable && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1)) { link.click(); status.textContent = 'Download started. Use Save to device to download it again.'; }
      } catch (error) {
        controller.abort();
        if (current()) { if (status) { status.textContent = error.message; content.append(button('Try again', 'st-button', () => void download(file, trigger))); } else ctx.notice(error.message, true); }
      } finally {
        controllers.delete(controller);
        if (native && trigger?.isConnected) { trigger.disabled = false; trigger.textContent = originalText; }
      }
    }
    function pick(kind, trigger) {
      if (!['camera', 'photos', 'files'].includes(kind) || ctx.locked()) return;
      const epoch = ctx.epoch(), ticket = generation, current = () => ticket === generation && ctx.alive(epoch);
      const message = { set textContent(text) { if (current()) ctx.notice(text); } };
      async function receive(values) { for (const file of values) { if (!current()) break; await upload(file, message); } }
      if (window.PureNativeFiles?.pick) {
        // Invoke before any await so the native picker follows the user's tap.
        let request;
        try { request = window.PureNativeFiles.pick(kind); } catch (error) { ctx.notice(error.message, true); return; }
        Promise.resolve(request).then(async values => {
          if (!current()) return;
          const files = [];
          for (const value of Array.isArray(values) ? values : []) {
            if (typeof value.base64 !== 'string' || value.base64.length > Math.ceil(fileLimit / 3) * 4) throw new Error('Choose files up to 20 MB.');
            const binary = atob(value.base64); if (binary.length > fileLimit || (typeof value.size === 'number' && value.size !== binary.length)) throw new Error('The selected file could not be read. Choose it again.');
            files.push(new File([Uint8Array.from(binary, character => character.charCodeAt(0))], safeName(value.name), { type: value.mime || 'application/octet-stream' }));
          }
          await receive(files);
        }).catch(error => { if (current() && error.name !== 'AbortError') ctx.notice(error.message, true); });
        return;
      }
      const input = node('input'); input.type = 'file'; input.multiple = kind !== 'camera'; input.tabIndex = -1; input.setAttribute('aria-hidden', 'true');
      input.style.cssText = 'position:fixed;inline-size:1px;block-size:1px;opacity:0;pointer-events:none';
      input.dataset.picker = kind;
      if (kind !== 'files') input.accept = 'image/*';
      if (kind === 'camera') input.setAttribute('capture', 'environment');
      const remove = () => { pickerInputs.delete(input); input.remove(); };
      input.onchange = () => { const values = [...(input.files || [])]; remove(); void receive(values); };
      input.addEventListener('cancel', remove, { once: true }); pickerInputs.add(input); document.body.append(input);
      // Separate synchronous inputs preserve the intended Camera / Photos / Files intent.
      input.click();
    }
    async function preview(file, trigger) {
      if (!previewable(file) || file.status !== 'ready') return;
      const isHtml = htmlFile(file), limit = (isHtml ? 1 : meshFile(file) || dataFile(file) ? 2 : 20) * 1024 * 1024;
      const content = ctx.openDialog(fileTitle(file), trigger), epoch = ctx.epoch(), ticket = generation, controller = new AbortController(), status = node('p', 'st-notice', 'Loading preview…');
      let objectUrl = null, frame = null, player = null, closeMesh = null, closed = false; controllers.add(controller); content.append(status);
      ctx.setDialogCleanup(() => {
        closed = true; controller.abort(); controllers.delete(controller); frame?.remove(); closeMesh?.();
        if (player) {
          player.onerror = null; player.onloadedmetadata = null;
          player.pause(); player.removeAttribute('src'); player.remove(); player.load();
        }
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      });
      const current = () => !closed && ticket === generation && ctx.alive(epoch);
      try {
        const result = await api('file_download', { id: file.id }); if (!current()) return;
        const url = fileUrl(result.url);
        const response = await fetch(url.href, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('The preview could not be loaded. Try downloading the file.');
        const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (mime !== file.mime || Number(response.headers.get('content-length') || 0) > limit) { controller.abort(); throw new Error('This file cannot be safely previewed in this format or size.'); }
        let blob;
        if (response.body?.getReader) {
          const reader = response.body.getReader(), parts = []; let size = 0, finished = false;
          try { for (;;) { const next = await reader.read(); if (next.done) { finished = true; break; } size += next.value.byteLength; if (size > limit) throw new Error('This file exceeds the preview size limit. Download it to open locally.'); parts.push(next.value); } blob = new Blob(parts, { type: mime }); }
          finally { if (!finished) { controller.abort(); await reader.cancel().catch(() => {}); } reader.releaseLock(); }
        } else blob = await response.blob();
        if (!current()) return; if (blob.size > limit) throw new Error('This file exceeds the preview size limit. Download it to open locally.');
        if (mediaFile(file) || workerOutput(file) || result.sha256 !== undefined) {
          await verifyFile(file, result, blob); if (!current()) return;
        }
        if (dataFile(file)) {
          const buffer=await blob.arrayBuffer();
          if(!current())return;
          modules.dataPreview.preview({content,node,button,buffer,mime});
          status.hidden=true;
          content.append(button('Download '+(mime==='text/csv'?'CSV':'JSON'),'st-button',event=>void download(file,event.currentTarget)));
          return;
        }
        if (meshFile(file)) {
          const buffer=await blob.arrayBuffer();
          if(!current())return;
          closeMesh=modules.mesh.preview({content,node,button,buffer});
          status.hidden=true;
          content.append(button('Download GLB','st-button',event=>void download(file,event.currentTarget)));
          return;
        }
        if (mediaFile(file)) {
          await checkMedia(blob, mime); if (!current()) return;
          const kind = audio.has(mime) ? 'audio' : 'video';
          player = node(kind, 'st-media-preview');
          player.setAttribute('aria-label', file.name); player.controls = true;
          player.autoplay = false; player.preload = 'metadata'; player.disableRemotePlayback = true;
          if (kind === 'video') player.playsInline = true;
          player.onloadedmetadata = () => { if (current()) status.hidden = true; };
          player.onerror = () => {
            if (!current()) return;
            status.hidden = false; status.textContent = 'This browser could not play the file. Download it to open locally.';
            player.remove();
          };
          objectUrl = URL.createObjectURL(blob);
          content.append(player, button('Download ' + kind, 'st-button', event => void download(file, event.currentTarget)));
          player.src = objectUrl;
          return;
        }
        if (isHtml) {
          const source = await blob.text(); if (!current()) return;
          frame = node('iframe', 'st-html-preview'); frame.title = 'Interactive preview of ' + file.name; frame.setAttribute('sandbox', 'allow-scripts'); frame.setAttribute('referrerpolicy', 'no-referrer'); frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'");
          const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
          frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>' + source + '</body></html>';
          status.hidden = true; content.append(frame, button('Download HTML', 'st-button', event => void download(file, event.currentTarget))); return;
        }
        objectUrl = URL.createObjectURL(blob); const image = node('img', 'st-image-preview'); image.alt = file.name; image.src = objectUrl; image.decoding = 'async';
        image.onerror = () => { if (current()) { status.hidden = false; status.textContent = 'The image could not be decoded. Try downloading it.'; image.remove(); } };
        status.hidden = true; content.append(image, button('Download image', 'st-button', event => void download(file, event.currentTarget)));
      } catch (error) { if (current()) { status.hidden = false; status.textContent = error.message; } }
      finally { controllers.delete(controller); }
    }
    async function upload(file, message) {
      const epoch = ctx.epoch(), ticket = generation, limit = ctx.status()?.limits?.upload_bytes || 20 * 1024 * 1024;
      if (!file.size || file.size > limit) { message.textContent = 'Choose a non-empty file up to ' + bytes(limit) + '.'; return; }
      uploading++; render(); const controller = new AbortController(); controllers.add(controller);
      try {
        const thread = await ctx.ensureThread(); if (ticket !== generation || !ctx.alive(epoch)) return;
        const body = { request_id: crypto.randomUUID(), name: file.name, ...(file.type ? { mime: file.type } : {}), size: file.size, thread_id: thread.id };
        if (ctx.projectId()) body.project_id = ctx.projectId();
        message.textContent = 'Preparing ' + file.name + '…';
        const prepared = await api('upload_init', body); if (ticket !== generation || !ctx.alive(epoch)) return;
        const saved = prepared.file; if (!saved?.id || !prepared.upload?.url) throw new Error('The upload could not be prepared.');
        records.unshift(saved); picked.set(saved.id, saved); render();
        const target = fileUrl(prepared.upload.url);
        message.textContent = 'Uploading ' + file.name + '…';
        const response = await fetch(target.href, { method: 'PUT', headers: { 'Content-Type': saved.mime || file.type || 'application/octet-stream' }, body: file, signal: controller.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' });
        if (!response.ok) throw new Error('The file upload failed. Try again.');
        if (ticket !== generation || !ctx.alive(epoch)) return;
        message.textContent = 'Processing ' + file.name + '…'; const completed = await api('upload_complete', { id: saved.id });
        if (ticket !== generation || !ctx.alive(epoch)) return;
        if (completed.file) { records = records.map(item => item.id === saved.id ? completed.file : item); picked.set(saved.id, completed.file); }
        message.textContent = file.name + ' · ' + summary(completed.file || saved); await load();
      } catch (error) { if (ticket === generation && ctx.alive(epoch)) { message.textContent = error.name === 'AbortError' ? 'Upload stopped.' : error.message; for (const [id, item] of picked) if (item.name === file.name && item.status === 'pending') picked.set(id, { ...item, status: 'failed' }); } }
      finally { controllers.delete(controller); if (ticket === generation) { uploading = Math.max(0, uploading - 1); render(); } }
    }
    function open(trigger) {
      const content = ctx.openDialog('Files', trigger), epoch = ctx.epoch();
      content.append(node('p', 'st-dialog-description', 'Upload here or reuse a saved file. Choose a worker in Work for audio, MP4 video or a trained Studio LoRA. Other supported files can provide text or images to the selected model.'));
      const scopeField = node('label', 'st-field', 'Browse files'), scopeInput = node('select'); scopeInput.name = 'file_scope';
      for (const [id, label] of [['conversation', 'This conversation'], ...(ctx.projectId() ? [['project', 'This project']] : []), ['workspace', 'All workspace files']]) { const option = node('option', null, label); option.value = id; scopeInput.append(option); }
      scopeInput.value = scope; if (!scopeInput.value) scope = scopeInput.value = 'conversation'; scopeInput.onchange = () => { scope = scopeInput.value; void load(); }; scopeField.append(scopeInput); content.append(scopeField);
      const input = node('input'); input.type = 'file'; input.multiple = true; input.setAttribute('aria-label', 'Upload files'); input.className = 'st-file-input';
      const status = node('p', 'st-notice'); status.hidden = true; status.setAttribute('role', 'status');
      input.onchange = async () => { const values = [...input.files], batch = generation; input.value = ''; if (!values.length) return; status.hidden = false; input.disabled = true; for (const file of values) { if (!ctx.alive(epoch) || batch !== generation) break; await upload(file, status); } if (ctx.alive(epoch)) input.disabled = false; };
      const list = node('div', 'st-resource-list'); content.append(input, status, list, button('Refresh files', 'st-text-button', () => void load()));
      function results() {
        if (!content.isConnected || !ctx.alive(epoch)) return; list.replaceChildren();
        list.setAttribute('aria-busy', String(loading));
        if (loading) { list.append(node('p', 'st-muted', 'Loading files…')); return; }
        if (loadError) { list.append(node('p', 'st-notice is-error', 'Files could not be loaded. ' + loadError), button('Try again', 'st-button', () => void load())); return; }
        if (!records.length) list.append(node('p', 'st-muted', 'No files saved in this scope yet.'));
        for (const file of records) {
          const row = node('div', 'st-resource-row'), copy = node('div', 'st-resource-copy'), actions = node('div', 'st-resource-actions');
          describe(file, copy, bytes(file.size) + ' · ' + summary(file));
          const selected = picked.has(file.id), attach = button(selected ? 'Detach' : 'Attach', 'st-button', () => { if (picked.has(file.id)) picked.delete(file.id); else picked.set(file.id, file); render(); }); attach.disabled = (!attachable(file) && !selected) || ctx.locked(); attach.setAttribute('aria-pressed', String(selected)); attach.setAttribute('aria-label', (selected ? 'Detach ' : 'Attach ') + file.name);
          actions.append(attach); if (previewable(file) && file.status === 'ready') actions.append(button('Preview', 'st-text-button', event => void preview(file, event.currentTarget)));
          const downloadFile = button('Download', 'st-text-button', event => void download(file, event.currentTarget)); downloadFile.disabled = file.status !== 'ready'; if (downloadFile.disabled) downloadFile.title = 'Available when this file is ready'; actions.append(downloadFile);
          if (file.kind === 'artifact' && file.thread_id === ctx.thread().id) {
            const hidden = hiddenFiles().has(file.id);
            const visibility = button(hidden ? 'Show in chat' : 'Hide from chat', 'st-text-button', () => setHidden(file, !hidden));
            visibility.setAttribute('aria-label', (hidden ? 'Show ' : 'Hide ') + file.name + (hidden ? ' in conversation' : ' from conversation')); actions.append(visibility);
          }
          const remove = button('Delete', 'st-text-button', () => {
            list.querySelector('.st-inline-confirm')?.remove();
            const warning = node('div', 'st-notice st-inline-confirm'), controls = node('div', 'st-dialog-actions'); warning.setAttribute('role', 'alert');
            const keep = button('Keep', 'st-button', () => { warning.remove(); remove.focus(); }), confirm = button('Delete file', 'st-button st-danger', async () => {
              if (confirm.disabled) return; confirm.disabled = true; keep.disabled = true; confirm.textContent = 'Deleting…';
              try { await api('file_delete', { id: file.id, version: file.version }); if (!ctx.alive(epoch)) return; picked.delete(file.id); warning.remove(); await load(); }
              catch (error) { if (ctx.alive(epoch)) { status.hidden = false; status.textContent = error.message; confirm.disabled = false; keep.disabled = false; confirm.textContent = 'Delete file'; } }
            });
            controls.append(keep, confirm); warning.append(node('p', null, 'Delete “' + file.name + '” from Studio?'), controls); row.append(warning); keep.focus();
          }); actions.append(remove);
          row.append(copy, actions); list.append(row);
        }
      }
      refreshDialog = results; ctx.setDialogCleanup(() => { refreshDialog = null; }); results(); void load();
    }
    function addArtifact(file) { if (file?.id) { if (!file.status || !file.name) { void load(); return; } const existing = records.findIndex(item => item.id === file.id); const value = { ...file, kind: 'artifact', thread_id: file.thread_id || ctx.thread().id }; if (existing < 0) records.push(value); else records[existing] = value; render(); } }
    function attachResearch(file) {
      if (!researchTable(file) || !readable(file) || ctx.locked() || uploading || picked.size ||
        file.project_id !== (ctx.thread().project_id || ctx.projectId() || null)) return false;
      picked.set(file.id, file);
      render();
      return true;
    }
    return { load, open, pick, reset, clearSelection, addArtifact, attachResearch, selected: () => [...picked.values()].filter(attachable), requiresWorker: () => [...picked.values()].some(workerOnly),
      busy: () => uploading > 0 || [...picked.values()].some(file => !attachable(file)), download };
  };
})();
