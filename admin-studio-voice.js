(() => {
  'use strict';
  const modules = window.PureStudioModules = window.PureStudioModules || {};
  let nativeCaptureSequence = 0;
  modules.voice = ctx => {
    const nativeSpeech = window.PureNative?.speech;
    const continuousNative = nativeSpeech?.version >= 2 && nativeSpeech.continuous === true;
    const nativeAudio = continuousNative && nativeSpeech.playback === true && typeof nativeSpeech.play === 'function' && typeof nativeSpeech.cancelPlayback === 'function';
    // Native recognition and the meter share one audio-engine tap. Opening a
    // second getUserMedia stream alongside Web Speech can steal iOS audio.
    const Recognition = nativeSpeech?.start ? class {
      start() {
        if (this.running) throw new Error('Speech capture is already active.');
        this.running = true; this.id = `voice-${Date.now()}-${++nativeCaptureSequence}`;
        this.listener = event => {
          const value = event.detail;
          if (!this.running || value?.id !== this.id) return;
          if (value.type === 'start') { this.echoCancellation = value.echoCancellation === true; this.onstart?.({ echoCancellation: this.echoCancellation }); }
          else if (value.type === 'permission') this.onpermission?.();
          else if (value.type === 'level') this.onaudiolevel?.({ level: value.level });
          else if (value.type === 'speechstart') this.onspeechstart?.();
          else if (value.type === 'speechend') this.onspeechend?.();
          else if (value.type === 'result') this.onresult?.({ utterance: value.utterance, resultIndex: 0, results: [{ 0: { transcript: String(value.text || '') }, isFinal: value.final === true }] });
          else if (value.type === 'error') this.onerror?.({ error: value.error || 'audio-capture' });
          else if (value.type === 'end') { this.detach(); this.onend?.(); }
        };
        window.addEventListener('pure-studio-speech', this.listener);
        try { nativeSpeech.start(this.id, this.lang || 'en-US', { continuous: continuousNative && this.continuous === true }); } catch (error) { this.detach(); throw error; }
      }
      detach() { this.running = false; window.removeEventListener('pure-studio-speech', this.listener); this.listener = null; }
      stop() { if (this.running) nativeSpeech.stop(this.id); }
      abort() { if (!this.running) return; this.detach(); nativeSpeech.abort(this.id); }
    } : window.SpeechRecognition || window.webkitSpeechRecognition;
    const idleTimeout = ctx.voiceIdleTimeoutMs === 0 ? Infinity : Math.min(60 * 60 * 1000, Math.max(10000, Number(ctx.voiceIdleTimeoutMs) || 5 * 60 * 1000));
    // A recognizer's final result ends a phrase, not necessarily the user's turn.
    // Keep listening through a natural pause, independently of the idle timeout.
    const pauseTimeout = Math.min(10000, Math.max(1000, Number(ctx.voicePauseTimeoutMs) || 3000));
    const localOnly = () => ctx.localVoiceOnly?.() === true;
    const preferenceKey = () => localOnly() ? 'pure-studio-local-read-aloud' : 'pure-studio-read-aloud';
    const rates = () => localOnly() ? null : ctx.status?.()?.capabilities?.voice?.pricing;
    const scope = () => ctx.voiceScope?.() ?? ctx.epoch();
    let grant = null;
    function approved(purpose) {
      const rate=rates();
      return Boolean(rate&&grant&&grant.purpose===purpose&&grant.scope===scope()&&grant.expires>Date.now()&&
        grant.model===rate.model&&grant.maximum_usd===rate.maximum_usd&&ctx.allowed());
    }
    const preference = () => {
      if(rates())return approved('automatic');
      try { return localStorage.getItem(preferenceKey()) === 'true'; } catch { return false; }
    };
    let recognition = null, sequence = 0, speaking = false, conversation = null, dictationReset = null, readButton = null, captureTimer = null, playbackTimer = null;
    let audio = null, playback = null, audioPrimed = false, localVoicesRequested = false, warmup = 0, nativePlaybackSequence = 0;
    const silentAudio = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQIAAAAAAA==';
    const requestSpeech = ctx.fetchVoice || (typeof ctx.api === 'function' ? (body, signal) => ctx.api('voice_speech', body, { stream: true, signal }) : null);
    const audioRetry = message => message + (conversation ? ' Tap the bubble to retry audio.' : ' Choose Read latest reply to try again.');
    const language = () => navigator.language || 'en-US';
    const localCapture = () => !nativeSpeech?.start && Boolean(Recognition?.prototype && 'processLocally' in Recognition.prototype);
    const localVoice = () => {
      if (!window.SpeechSynthesisUtterance || !window.speechSynthesis?.getVoices) return null;
      const locale = language().toLowerCase(), lang = locale.split('-')[0];
      try {
        const voices = window.speechSynthesis.getVoices().filter(v => v.localService === true && v.lang?.toLowerCase().split('-')[0] === lang);
        return voices.find(v => v.lang.toLowerCase() === locale) || voices[0];
      } catch { return null; }
    };
    const canRead = () => localOnly() ? Boolean(localVoice()) : ctx.allowReadback?.() !== false;
    const notify = () => { if (readButton?.isConnected) { readButton.textContent = speaking ? 'Stop reading' : 'Read latest reply'; readButton.disabled = !speaking && (!canRead() || !ctx.latestReply()); readButton.setAttribute('aria-pressed', String(speaking)); } ctx.onState?.({ listening: Boolean(recognition), speaking, readReplies: preference(), conversation: Boolean(conversation), active: Boolean(conversation?.active), phase: conversation?.phase || 'idle' }); };
    const supported = () => localOnly() ? { capture: localCapture(), readback: canRead(), continuous: false } : { capture: typeof Recognition === 'function', readback: Boolean(requestSpeech && (nativeAudio || typeof window.Audio === 'function' && window.URL?.createObjectURL)), continuous: continuousNative };
    const localUnavailable = 'On-device dictation requires a supported browser and an installed speech language pack. No audio was sent online.';
    const localPackError = event => localOnly() && ['service-not-allowed', 'language-not-supported'].includes(event.error);
    function review(trigger,purpose,proceed,inline) {
      const rate=rates(), epoch=ctx.epoch(), selected=scope();
      if(!rate||approved(purpose))return proceed();
      if(!canRead()||!ctx.allowed()||!Number.isFinite(rate.maximum_usd)||rate.maximum_usd<=0||rate.maximum_usd>100)return;
      const panel=inline?ctx.node('div'):ctx.openDialog('Review natural voice',trigger);
      const label=ctx.node('label','st-field','Voice spending limit (USD)');
      const visible=inline?[...inline.children].filter(el=>!el.hidden):[];
      if(inline){
        stopListening();
        for(const el of visible)el.hidden=true;
        panel.append(ctx.node('strong',null,'Review natural voice'));
        inline.append(panel);
      }
      const close=()=>{
        if(!inline)return ctx.closeDialog(false);
        panel.remove();
        for(const el of visible)el.hidden=false;
        trigger?.focus?.();
      };
      const amount=ctx.node('input');
      Object.assign(amount,{type:'number',inputMode:'decimal',min:String(rate.maximum_usd),max:'100',step:'0.01',required:true,
        value:Math.min(100,rate.maximum_usd*25).toFixed(2)});
      label.append(amount);
      const use=purpose==='conversation'?'Play replies in this voice conversation':
        purpose==='latest'?'Read your latest reply once':'Read new replies aloud in this conversation';
      const cancel=ctx.button('Cancel','st-button',close);
      const approve=ctx.button('Approve voice','st-button st-primary',()=>{
        const value=amount.valueAsNumber;
        if(!amount.reportValidity()||!Number.isFinite(value)||value<rate.maximum_usd||value>100||Number(value.toFixed(2))!==value)return;
        if(!panel.isConnected||!panel.contains(approve)||!ctx.alive(epoch)||!ctx.allowed()||selected!==scope()||
          rates()?.model!==rate.model||rates()?.maximum_usd!==rate.maximum_usd||!canRead())return;
        grant={purpose,scope:selected,model:rate.model,maximum_usd:rate.maximum_usd,session_id:window.crypto.randomUUID(),
          session_usd:value,expires:Date.now()+rate.minutes*60000};
        close();
        proceed();
      });
      const actions=ctx.node('div','st-dialog-actions');
      actions.append(cancel,approve);
      panel.append(ctx.node('p','st-dialog-description',use+' with an AI-generated voice. Venice receives the text of each passage.'),
        ctx.node('p','st-dialog-description',rate.model+' · Up to $'+rate.maximum_usd.toFixed(2)+' per passage at published rates. Long replies use multiple passages. Chat and Work charges are separate.'),
        label,ctx.node('p','st-muted','This approval lasts up to '+rate.minutes+' minutes. Studio also checks your spending limits before each passage.'),actions);
      if(inline)cancel.focus();
    }
    function createCapture() {
      const capture = new Recognition();
      capture.lang = language();
      if (localOnly()) {
        if (!localCapture()) throw new Error(localUnavailable);
        capture.processLocally = true;
        if (capture.processLocally !== true) throw new Error(localUnavailable);
      }
      return capture;
    }
    function player() {
      if (!audio) { audio = new window.Audio(); audio.preload = 'auto'; audio.setAttribute?.('playsinline', ''); }
      return audio;
    }
    function primePlayback() {
      if (localOnly() || !supported().readback || window.PureNativeLifecycle || audioPrimed) return;
      // Reuse this element for every reply. Safari grants playback to the media
      // element activated by the tap; no speech engine or audible voice fallback.
      const media = player(), ticket = ++warmup;
      try {
        media.src = silentAudio;
        const result = media.play();
        Promise.resolve(result).then(() => {
          if (ticket !== warmup) return;
          audioPrimed = true;
          if (!playback && media.src === silentAudio) media.pause();
        }).catch(() => {});
      } catch {}
    }
    function stopListening() {
      clearTimeout(captureTimer); captureTimer = null;
      if (recognition) {
        const current = recognition; recognition = null;
        current.onstart = current.onresult = current.onerror = current.onend = current.onspeechstart = current.onspeechend = current.onsoundstart = current.onsoundend = current.onaudiolevel = current.onpermission = null;
        try { current.abort(); } catch {}
      }
      conversation?.level?.(0);
      dictationReset?.(); dictationReset = null;
    }
    function stopPlayback(invalidate = true) {
      if (invalidate) sequence++; clearTimeout(playbackTimer); playbackTimer = null;
      warmup++;
      const value = playback; playback = null; value?.controller.abort();
      if (value?.utterance) {
        value.utterance.onend = value.utterance.onerror = null;
        try { window.speechSynthesis.cancel(); } catch {}
      }
      if (value?.native) { window.removeEventListener('pure-studio-playback', value.native.listener); try { nativeSpeech.cancelPlayback(value.native.id); } catch {} value.native = null; }
      if (audio) {
        audio.onplaying = audio.onended = audio.onerror = null;
        try { audio.pause(); audio.removeAttribute?.('src'); audio.load?.(); } catch {}
      }
      if (value?.url) window.URL.revokeObjectURL(value.url);
      speaking = false;
    }
    function stop() {
      if (conversation||grant?.purpose==='latest'&&playback)grant=null;
      if (conversation) {
        conversation.active = false; clearTimeout(conversation.retryTimer); clearTimeout(conversation.idleTimer); clearTimeout(conversation.finishTimer);
        for (const turn of conversation.pending) turn.controller.abort();
        conversation.controller.abort(); ctx.onLiveTranscript?.('', { turnId: conversation.liveTurn, cancelled: true });
        const host = conversation.host; conversation = null;
        host.hidden = true; host.replaceChildren(); host.closest('.st-conversation')?.classList.remove('st-voice-active');
      }
      stopListening(); stopPlayback(); notify();
    }
    function reset() { grant=null; stop(); }
    function speak(text, done) {
      if (!supported().readback || !canRead() || !ctx.allowed() || !text) { done?.(false); return; }
      if (!conversation?.nativePlaybackReady?.()) stopListening(); stopPlayback();
      const ticket = sequence, epoch = ctx.epoch();
      const clean = String(text).replace(/```[\s\S]*?```/g, ' Code is available in the conversation. ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^\s*\|?\s*:?-{3,}[^\n]*$/gm, '').replace(/\|/g, ', ').replace(/[#*_`>]/g, '').trim();
      if (!clean || clean.length > 64000) { notify(); done?.(false, 'This reply is too long to read aloud. It is available in chat.'); return; }
      // One short initial passage reduces time to first audio. Prefetch only
      // one subsequent passage; cancelling never generates a whole long reply.
      const chunks = []; let remaining = clean;
      while (remaining) {
        const limit = chunks.length ? 700 : 350, points = [...remaining];
        if (points.length <= limit) { chunks.push(remaining); break; }
        const section = points.slice(0, limit).join(''), sentence = Math.max(section.lastIndexOf('. '), section.lastIndexOf('? '), section.lastIndexOf('! '), section.lastIndexOf('\n'));
        const boundary = sentence > 100 ? sentence + 1 : section.lastIndexOf(' '), end = boundary > 0 ? boundary : section.length;
        chunks.push(remaining.slice(0, end).trim()); remaining = remaining.slice(end).trim();
      }
      const local = localOnly();
      const purpose=conversation?'conversation':grant?.purpose==='latest'?'latest':'automatic';
      const authorization=rates()?grant:null;
      if(rates()&&!approved(purpose)){done?.(false,'Review natural voice again to continue.');return;}
      const value = playback = { controller: new AbortController(), url: null, native: null };
      let finished = false, index = 0;
      const current = () => !finished && playback === value && ticket === sequence && ctx.alive(epoch) && ctx.allowed() && local === localOnly();
      const finish = (ok, message) => {
        if (!current()) return;
        finished = true;
        if(authorization&&grant===authorization&&purpose==='latest')grant=null;
        stopPlayback(false); notify();
        if (done) done(ok, message); else if (!ok) (ctx.notice || ctx.onNotice)?.(message || 'Audio could not play. Your reply is available in chat.', true);
      };
      // Offline replies use an explicitly local voice or stay in the transcript.
      // Never let the browser choose a default voice, which can be remote.
      if (local) {
        const nextLocal = () => {
          if (!current()) return;
          if (index === chunks.length) { finish(true); return; }
          const failed = () => finish(false, 'On-device playback is unavailable. Your reply is in chat.');
          try {
            const voice = localVoice();
            if (!voice) { failed(); return; }
            const utterance = value.utterance = new window.SpeechSynthesisUtterance(chunks[index++]);
            utterance.voice = voice; utterance.lang = voice.lang;
            if (utterance.voice?.localService !== true) { failed(); return; }
            utterance.onend = () => {
              if (!current() || value.utterance !== utterance) return;
              clearTimeout(playbackTimer); value.utterance = null; nextLocal();
            };
            utterance.onerror = () => { if (value.utterance === utterance) failed(); };
            playbackTimer = setTimeout(failed, 75000);
            window.speechSynthesis.speak(utterance);
          } catch { failed(); }
        };
        speaking = true;
        if (conversation) conversation.paint('speaking', 'Speaking on this device'); else notify();
        nextLocal(); return;
      }
      const fetchChunk = async text => {
        let timer, abort;
        try {
          const cancelled = new Promise((_, reject) => {
            abort = () => reject(new Error('Voice was stopped.'));
            value.controller.signal.addEventListener('abort', abort, { once: true });
            timer = setTimeout(() => { reject(new Error(audioRetry('Natural voice took too long.'))); value.controller.abort(); }, 45000);
          });
          const request = async () => {
            let body={text};
            if(authorization||rates()){
              if(!authorization||grant!==authorization||!approved(purpose))throw Error('Review natural voice again to continue.');
              const {model,maximum_usd,session_id,session_usd}=grant;
              body={text,model,maximum_usd,session_id,session_usd,allow_paid:true,request_id:window.crypto.randomUUID()};
            }
            const response = await requestSpeech(body, value.controller.signal);
            if (!current()) return { cancelled: true };
            if (!response?.ok) {
              const data = await response?.json?.().catch(() => ({}));
              if(['VOICE_LIMIT','VOICE_REVIEW'].includes(data?.code)&&authorization===grant)grant=null;
              throw new Error(typeof data?.error === 'string' && /^VOICE_|^SESSION_REQUIRED$|^ACCESS_DENIED$/.test(data.code || '') ? data.error.slice(0, 300) : 'Natural voice is unavailable. Try again or continue in chat.');
            }
            if (!/^audio\/(?:wav|x-wav)(?:;|$)/i.test(response.headers?.get('content-type') || '')) throw new Error('The voice service returned no playable audio. Try again or continue in chat.');
            const blob = await response.blob();
            if (!blob.size || blob.size > 2880044) throw new Error('This voice reply could not be played. Continue reading it in chat.');
            return { blob };
          };
          return await Promise.race([request(), cancelled]);
        } catch (caught) { return { error: caught?.message || 'Natural voice is unavailable. Try again or continue in chat.' }; }
        finally { clearTimeout(timer); value.controller.signal.removeEventListener('abort', abort); }
      };
      let pending;
      const next = async () => {
        if (!current()) return;
        if (index === chunks.length) { finish(true); return; }
        if (conversation?.active) conversation.paint('preparing', 'Preparing audio');
        const chunk = await pending;
        if (!current()) return;
        if (chunk.error || chunk.cancelled) { finish(false, chunk.error); return; }
        index++;
        let ended = false;
        const onplaying = () => {
          if (!current() || ended) return;
          audioPrimed = true; clearTimeout(playbackTimer);
          playbackTimer = setTimeout(() => finish(false, audioRetry('Audio playback stopped.')), 75000);
          if (conversation?.active) conversation.paint('speaking', 'Speaking');
        };
        const onended = () => { if (!current() || ended) return; ended = true; clearTimeout(playbackTimer); playbackTimer = null; if (value.native) { window.removeEventListener('pure-studio-playback', value.native.listener); value.native = null; } void next(); };
        const onerror = () => { if (!current() || ended) return; ended = true; finish(false, audioRetry('Audio could not play.')); };
        playbackTimer = setTimeout(() => finish(false, audioRetry('Audio could not start.')), 12000);
        // The next request begins only once this chunk is ready for playback.
        if (index < chunks.length) pending = fetchChunk(chunks[index]);
        try {
          if (conversation?.nativePlaybackReady?.()) {
            const bytes = new Uint8Array(await chunk.blob.arrayBuffer());
            if (!current()) return;
            if (!bytes.length || bytes.length > 2880044) throw new Error('Invalid audio length');
            let binary = ''; for (let offset = 0; offset < bytes.length; offset += 16384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
            const id = `playback-${Date.now()}-${++nativePlaybackSequence}`;
            const listener = event => { if (!current() || value.native?.id !== id || event.detail?.id !== id) return; if (event.detail.type === 'playing') onplaying(); else if (event.detail.type === 'ended') onended(); else if (event.detail.type === 'error') onerror(); };
            value.native = { id, listener }; window.addEventListener('pure-studio-playback', listener); nativeSpeech.play(id, window.btoa(binary));
          } else {
            // Web Speech cannot prove acoustic echo cancellation. Keep that
            // fallback half-duplex rather than submit the speaker's own audio.
            stopListening(); const media = player();
            if (value.url) window.URL.revokeObjectURL(value.url);
            value.url = window.URL.createObjectURL(chunk.blob); media.src = value.url;
            media.onplaying = onplaying; media.onended = onended; media.onerror = onerror;
            const started = media.play(); started?.catch?.(() => finish(false, audioRetry('Audio could not start.')));
          }
        } catch { finish(false, audioRetry('Audio could not start.')); }
      };
      speaking = true; notify(); pending = fetchChunk(chunks[0]); void next();
    }
    function open(trigger) {
      stop();
      const epoch = ctx.epoch(), content = ctx.openDialog('Dictation', trigger), features = supported();
      content.append(ctx.node('p', 'st-dialog-description', localOnly() ? 'Review your words before sending. Dictation and playback stay on this device.' : 'Speak a message, then review and edit it before sending. Spoken replies use an AI-generated voice.'));
      if (features.readback) {
        const label = ctx.node('label', 'st-toggle-row'), input = ctx.node('input'); input.type = 'checkbox'; input.checked = preference(); input.disabled = !canRead();
        label.append(input, ctx.node('span', null, 'Read completed replies aloud'));
        input.onchange = () => {
          if(rates()){
            if(input.checked){
              input.checked=false;
              return review(input,'automatic',()=>{input.checked=true;primePlayback();notify();},content);
            }
            grant=null;
          }
          try { localStorage.setItem(preferenceKey(), String(input.checked)); } catch {}
          if (!input.checked) stopPlayback(!recognition); else primePlayback(); notify();
        };
        content.append(label);
        readButton = ctx.button('Read latest reply', 'st-button', () => {
          if (speaking) { stopPlayback(); notify(); }
          else if(rates()&&!approved('automatic'))review(readButton,'latest',()=>{primePlayback();speak(ctx.latestReply());},content);
          else { primePlayback(); speak(ctx.latestReply()); }
        }); readButton.disabled = !canRead() || !ctx.latestReply(); readButton.setAttribute('aria-pressed', 'false'); content.append(readButton);
      }
      if (!features.capture) {
        content.append(ctx.node('p', 'st-notice', localOnly() ? localUnavailable : 'Speech capture is unavailable in this browser. Type a message or use your device keyboard’s dictation.'));
        ctx.setDialogCleanup(stop); return;
      }
      const transcriptLabel = ctx.node('label', 'st-field', 'Transcript'), transcript = ctx.node('textarea'); transcript.rows = 5; transcript.maxLength = 16000; transcript.placeholder = 'Your words appear here. You can edit them before sending.'; transcriptLabel.append(transcript);
      const status = ctx.node('p', 'st-muted', 'Microphone is off.'); status.setAttribute('role', 'status');
      const actions = ctx.node('div', 'st-dialog-actions');
      const capture = ctx.button('Start listening', 'st-button'), use = ctx.button('Use transcript', 'st-button st-primary'); use.disabled = true;
      transcript.oninput = () => { use.disabled = !transcript.value.trim(); };
      use.onclick = () => { const value = transcript.value.trim(); if (!value || !ctx.alive(epoch)) return; stop(); ctx.onTranscript(value); ctx.closeDialog(); };
      capture.onclick = () => {
        if (recognition) { capture.disabled = true; status.textContent = 'Finishing dictation…'; try { recognition.stop(); } catch { stop(); } return; }
        stopPlayback();
        let current; try { current = createCapture(); } catch { status.textContent = localOnly() ? localUnavailable : 'Speech capture could not start. Check your microphone and browser permissions.'; notify(); return; }
        recognition = current; const ticket = ++sequence;
        current.interimResults = true; current.continuous = false;
        const original = transcript.value.trim(), results = new Map();
        const active = () => recognition === current && ticket === sequence && ctx.alive(epoch);
        dictationReset = () => { capture.disabled = false; capture.textContent = 'Start listening'; status.textContent = 'Microphone is off. Review your transcript.'; };
        capture.textContent = 'Stop listening'; status.textContent = 'Listening…'; notify();
        current.onresult = event => {
          if (!active()) return;
          for (let i = event.resultIndex; i < event.results.length; i++) results.set(i, event.results[i][0]?.transcript || '');
          for (const index of results.keys()) if (index >= event.results.length) results.delete(index);
          transcript.value = [original, ...[...results].sort((a, b) => a[0] - b[0]).map(item => item[1].trim())].filter(Boolean).join(' ').slice(0, 16000); use.disabled = !transcript.value.trim();
        };
        current.onerror = event => { if (!active()) return; status.textContent = localPackError(event) ? localUnavailable : ({ 'not-allowed': 'Microphone permission was denied. Allow it in browser settings, then try again.', 'service-not-allowed': 'This browser’s speech service is unavailable.', 'audio-capture': 'No microphone is available.', 'no-speech': 'No speech was detected. Try again.', network: 'The browser’s speech service could not connect.' })[event.error] || 'Speech capture stopped. You can edit or type your message.'; };
        current.onend = () => { if (!active()) return; recognition = null; dictationReset = null; capture.disabled = false; capture.textContent = 'Start listening'; if (['Listening…', 'Finishing dictation…'].includes(status.textContent)) status.textContent = 'Microphone is off. Review your transcript.'; notify(); };
        try { current.start(); } catch { recognition = null; dictationReset = null; capture.disabled = false; capture.textContent = 'Start listening'; status.textContent = 'Speech capture could not start. Check your microphone and browser permissions.'; notify(); }
      };
      actions.append(capture, use); content.append(transcriptLabel, status, actions); ctx.setDialogCleanup(stop);
      if (localOnly() && typeof Recognition.install === 'function') {
        const install = ctx.button('Install on-device speech pack', 'st-button', async () => {
          install.disabled = true; status.textContent = 'Checking the speech pack for ' + language() + '…';
          try {
            const ready = await Recognition.install({ langs: [language()], processLocally: true });
            status.textContent = ready ? 'Speech pack ready. Start listening when you’re ready.' : localUnavailable;
            install.hidden = ready === true;
          } catch { status.textContent = localUnavailable; }
          finally { install.disabled = false; }
        });
        content.append(install);
      }
    }
    function openConversation(trigger) {
      if(!conversation&&rates()&&!approved('conversation')&&supported().capture&&supported().readback&&canRead())
        return review(trigger,'conversation',()=>openConversation(trigger));
      stop();
      ctx.composerInput?.blur();
      ctx.closeDialog?.(false);
      const content = ctx.voiceHost || document.getElementById('st-voice-session'), features = supported(), epoch = ctx.epoch();
      if (!content) { (ctx.notice || ctx.onNotice)?.('Voice could not open. Refresh Studio and try again.', true); return; }
      content.hidden = false; content.replaceChildren(); content.closest('.st-conversation')?.classList.add('st-voice-active');
      const screen = ctx.node('section', 'st-voice-inline'), orb = ctx.button('', 'st-voice-orb');
      screen.setAttribute('aria-label', 'Voice conversation');
      orb.dataset.state = 'idle'; orb.setAttribute('aria-label', 'Voice bubble');
      for (let i = 0; i < 5; i++) { const layer = ctx.node('span'); layer.setAttribute('aria-hidden', 'true'); orb.append(layer); }
      const status = ctx.node('span', 'st-voice-status st-sr');
      status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      screen.append(orb, status); content.append(screen);
      const value = { active: false, awaiting: false, phase: 'idle', epoch, host: content, retryTimer: null, idleTimer: null, finishTimer: null, heldText: '', heldTurn: null, pendingText: '', pendingTurn: null, pendingComplete: false, lastInput: Date.now(), userSpeaking: false, workSuspended: false, idleCount: 0, failures: 0, turn: null, retrySpeech: '', volume: 0, controller: new AbortController(), pending: new Set(), liveText: '', liveTurn: null, deferredReply: null, requestId: null, manualListen: false };
      conversation = value;
      const local = localOnly();
      const alive = () => conversation === value && ctx.alive(epoch) && ctx.allowed() && local === localOnly();
      const canSend = () => typeof ctx.sendVoice === 'function' && ctx.canSendVoice?.() !== false;
      const workActive = () => ctx.isVoiceWorkActive?.() === true;
      // Browsers that implement continuous recognition can steer running Work
      // until a private handoff or playback requires us to release the mic.
      const browserWork = () => value.webContinuous && ctx.isVoiceWorkMode?.() === true;
      const canListen = () => !value.awaiting || continuousNative || browserWork() || value.manualListen;
      value.nativePlaybackReady = () => nativeAudio && recognition?.continuous === true && recognition.echoCancellation === true;
      const transcript = (text, turnId, final = false) => { value.liveText = text; value.liveTurn = turnId; ctx.onLiveTranscript?.(text, { turnId, final }); };
      const clearFinish = () => { clearTimeout(value.finishTimer); value.finishTimer = null; };
      const clearUtterance = () => { clearFinish(); value.heldText = ''; value.heldTurn = null; value.pendingText = ''; value.pendingTurn = null; value.pendingComplete = false; };
      const discardPreview = () => { clearUtterance(); if (value.liveTurn) ctx.onLiveTranscript?.('', { turnId: value.liveTurn, cancelled: true }); value.liveText = ''; value.liveTurn = null; };
      const joined = text => [value.heldText, text].filter(Boolean).join(' ').trim();
      const blocked = () => ctx.voiceBlockReason?.() || 'Finish the current task or clear your message draft before starting voice.';
      const idle = () => {
        clearTimeout(value.idleTimer); value.idleTimer = null;
        if (!alive() || value.awaiting || speaking || value.userSpeaking || ['thinking', 'preparing', 'speaking'].includes(value.phase)) return;
        if (workActive()) { value.workSuspended = true; value.idleTimer = setTimeout(idle, 1000); return; }
        if (value.workSuspended) { value.workSuspended = false; value.lastInput = Date.now(); }
        if(!Number.isFinite(idleTimeout))return;
        const remaining = idleTimeout - (Date.now() - value.lastInput);
        value.idleTimer = setTimeout(() => {
          if (!alive()) return;
          if (value.awaiting || speaking || value.userSpeaking || workActive()) { idle(); return; }
          if (Date.now() - value.lastInput < idleTimeout) { idle(); return; }
          stop(); (ctx.notice || ctx.onNotice)?.('Voice ended after a period of inactivity. Tap voice to start again.');
        }, Math.max(0, remaining));
      };
      value.activityChanged = () => {
        if (value.active && value.awaiting && value.webContinuous && !canListen() && recognition) {
          stopListening(); discardPreview(); value.userSpeaking = false;
          value.paint('thinking', 'Waiting for your reply');
        }
        idle();
      };
      value.touch = () => { value.lastInput = Date.now(); idle(); };
      value.level = input => {
        const number = Number(input), level = Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
        value.volume = level ? value.volume * .35 + level * .65 : 0;
        orb.style.setProperty('--st-voice-level', value.volume.toFixed(3));
        orb.style.setProperty('--st-voice-scale', (1 + value.volume * .16).toFixed(3));
      };
      value.level(0);
      value.paint = (phase, text) => {
        if (!alive()) return;
        value.phase = phase; orb.dataset.state = phase; status.textContent = text;
        const interruptible = phase === 'speaking' || phase === 'preparing' || phase === 'thinking' && !recognition;
        const sendable = Boolean(value.pendingComplete && value.pendingText && !value.userSpeaking);
        orb.disabled = !interruptible && !sendable && phase !== 'paused';
        orb.setAttribute('aria-label', sendable ? 'Send voice message now' : interruptible ? 'Interrupt reply and listen' : phase === 'paused' ? value.retrySpeech ? 'Retry audio' : 'Resume voice' : 'Voice bubble');
        orb.title = orb.getAttribute('aria-label'); orb.toggleAttribute('data-send-now', sendable);
        if (!recognition) value.level(0);
        idle(); notify();
      };
      value.pause = text => {
        if (!alive()) return;
        const wasWorking = value.awaiting || speaking || ['thinking', 'preparing', 'speaking'].includes(value.phase);
        value.active = false; clearTimeout(value.retryTimer); value.retryTimer = null;
        // Submission can still be queued in the host after its microtask ran.
        // Invalidate dispatch, never the network request of already issued Work.
        if (value.pending.size) {
          for (const turn of value.pending) turn.controller.abort();
          value.pending.clear(); value.turn = null; value.awaiting = workActive();
        }
        stopListening(); stopPlayback();
        discardPreview(); value.deferredReply = null;
        value.userSpeaking = false;
        if (wasWorking || !text) value.lastInput = Date.now();
        value.paint('paused', text || 'Voice paused');
        if (text) (ctx.notice || ctx.onNotice)?.(text, true);
      };
      value.schedule = (delay, text = 'Listening…') => {
        if (!alive() || !value.active || !canListen()) return;
        clearTimeout(value.retryTimer); if (!value.awaiting && !speaking) value.paint('connecting', text);
        value.retryTimer = setTimeout(() => { value.retryTimer = null; if (alive() && value.active) value.listen(); }, delay);
      };
      value.flushReply = () => {
        if (!alive() || !value.deferredReply || value.pending.size || value.userSpeaking || value.liveText) return;
        const reply = value.deferredReply; value.deferredReply = null; completed(reply.text, reply.meta);
      };
      value.finishTurn = () => {
        clearFinish();
        if (!alive() || !value.active || value.userSpeaking || !value.pendingComplete || !value.pendingText) return;
        const text = value.pendingText, turnId = value.pendingTurn;
        clearUtterance(); clearTimeout(value.retryTimer); value.retryTimer = null;
        if (recognition && browserWork()) value.advanceWebTurn();
        else if (!continuousNative) stopListening();
        value.submit(text, turnId);
        if (value.active && browserWork() && !recognition) value.schedule(180);
      };
      const waitForPause = () => {
        if (value.finishTimer !== null) return;
        if (alive() && value.active && value.pendingComplete && value.pendingText && !value.userSpeaking) value.finishTimer = setTimeout(value.finishTurn, pauseTimeout);
      };
      const queueTurn = (text, turnId) => { value.pendingText = text; value.pendingTurn = turnId; value.pendingComplete = true; waitForPause(); };
      value.submit = (text, turnId) => {
        if (!text || !alive() || !value.active) return;
        if (!canSend()) { value.pause(blocked()); return; }
        stopPlayback(); value.retrySpeech = ''; value.currentReply = ''; value.deferredReply = null; value.manualListen = false;
        value.idleCount = 0; value.failures = 0;
        const turn = value.turn = { started: false, id: turnId, controller: new AbortController() }; value.pending.add(turn); value.awaiting = true; value.paint('thinking', 'Thinking');
        const discarded = () => {
          value.pending.delete(turn);
          if (!value.pending.size && !workActive() && (!value.turn || value.turn === turn)) {
            value.awaiting = false;
            if (value.active && value.phase === 'thinking') value.paint('listening', 'Listening');
            else idle();
          }
        };
        Promise.resolve().then(() => {
          if (!alive() || !value.active || !value.pending.has(turn) || turn.controller.signal.aborted) return;
          turn.started = true; return ctx.sendVoice(text, { turnId, signal: value.controller.signal, dispatchSignal: turn.controller.signal, interrupt: workActive() });
        }).then(sent => {
          if (!alive()) return;
          if (turn.controller.signal.aborted) { discarded(); return; }
          value.pending.delete(turn);
          if (!turn.started) return;
          if (sent !== true && sent?.accepted !== true) { value.awaiting = false; value.turn = null; value.pause('Your message could not be sent. Check the conversation, then resume voice.'); return; }
          if (sent?.requestId) value.requestId = sent.requestId;
          ctx.onLiveTranscript?.('', { turnId, committed: true });
          if (value.liveTurn === turnId) value.liveText = '';
          value.flushReply();
        }).catch(error => { if (alive()) { if (turn.controller.signal.aborted) { discarded(); return; } value.pending.delete(turn); value.awaiting = false; value.turn = null; value.pause(error?.message || 'Your message could not be completed. Check the conversation, then resume voice.'); } });
      };
      const retry = message => {
        if (!alive() || !value.active) return;
        if (continuousNative && speaking) {
          value.replyOnStart = value.currentReply || ''; value.retrySpeech = value.currentReply || ''; value.awaiting = Boolean(value.currentReply);
          stopPlayback();
        }
        discardPreview(); value.userSpeaking = false; stopListening();
        if (++value.failures > 3) { value.pause(message || 'The microphone could not reconnect. Tap to try again.'); return; }
        value.schedule(Math.min(2000, 400 * 2 ** (value.failures - 1)), 'Reconnecting microphone…');
      };
      value.listen = () => {
        if (!alive() || !value.active || !canListen() || recognition || speaking && !nativeAudio) return;
        clearTimeout(value.retryTimer); value.retryTimer = null;
        if (!canSend()) { value.pause(blocked()); return; }
        let capture;
        try { capture = createCapture(); } catch { value.pause(local ? localUnavailable : 'Speech capture could not start. Check your microphone permission.'); return; }
        recognition = capture; const results = new Map(), preview = new Map(); let userSpeaking = false, utterance = -1, finalUtterance = -1, turnId = value.heldTurn || `voice-turn-${++nativeCaptureSequence}`, lastSignal = Date.now();
        value.webContinuous = !nativeSpeech?.start && 'continuous' in capture;
        capture.interimResults = true; capture.continuous = continuousNative || !nativeSpeech?.start;
        let firstResult = 0;
        // Web Speech retains all previous finals for the life of this recorder.
        // Ignore callbacks for committed indexes, even after the next turn starts.
        value.advanceWebTurn = () => {
          for (const index of results.keys()) firstResult = Math.max(firstResult, index + 1);
          results.clear(); preview.clear(); turnId = `voice-turn-${++nativeCaptureSequence}`;
        };
        const active = () => alive() && value.active && recognition === capture;
        const watchCapture = () => {
          clearTimeout(captureTimer);
          captureTimer = null;
          // Some WebKit versions start after playback but then emit no events.
          // Give speech and interim results time to finish; a microphone with no
          // response gets the same bounded retry policy as a failed connection.
          if (userSpeaking) return;
          captureTimer = setTimeout(() => {
            if (!active()) return;
            if (continuousNative && Date.now() - lastSignal < 30000) { watchCapture(); return; }
            if (browserWork() && value.awaiting && workActive() && !preview.size) { watchCapture(); return; }
            const finalized = [...results.values()].some(text => text.trim());
            const pending = [...preview.keys()].some(index => !results.has(index));
            if (finalized && !pending) { capture.onend?.(); try { capture.abort(); } catch {} }
            else retry('The microphone stopped responding. Tap the bubble to reconnect.');
          }, 30000);
        };
        value.paint('connecting', 'Connecting microphone…');
        capture.onstart = () => {
          if (!active()) return;
          lastSignal = Date.now(); watchCapture(); value.paint(value.awaiting ? 'thinking' : 'listening', value.awaiting ? 'Working and listening' : 'Listening');
          if (value.replyOnStart) { const text = value.replyOnStart; value.replyOnStart = ''; completed(text); }
        };
        capture.onpermission = () => {
          if (!active()) return;
          clearTimeout(captureTimer);
          captureTimer = setTimeout(() => { if (active()) value.pause('Microphone permission is still pending. Allow access, then tap the bubble to resume.'); }, 120000);
        };
        capture.onaudiolevel = event => { if (active()) { lastSignal = Date.now(); value.level(event.level); } };
        capture.onspeechstart = () => {
          if (!active()) return;
          // A long spoken turn is not an idle microphone. Some engines emit no
          // interim result until speech ends, so do not time out active speech.
          clearFinish(); value.pendingComplete = false;
          userSpeaking = value.userSpeaking = true; value.touch(); watchCapture();
          if (speaking && value.nativePlaybackReady()) { stopPlayback(); value.retrySpeech = ''; value.currentReply = ''; }
          value.paint('listening', 'Listening');
        };
        capture.onspeechend = () => { if (active()) { userSpeaking = value.userSpeaking = false; value.touch(); watchCapture(); waitForPause(); value.flushReply(); } };
        capture.onsoundstart = capture.onsoundend = () => { if (active()) watchCapture(); };
        capture.onresult = event => {
          if (!active()) return;
          if (continuousNative) {
            if (!Number.isSafeInteger(event.utterance) || event.utterance < 0 || event.utterance <= finalUtterance || event.utterance < utterance) return;
            if (utterance !== event.utterance) { utterance = event.utterance; results.clear(); preview.clear(); turnId = value.heldTurn || `voice-turn-${++nativeCaptureSequence}`; }
          }
          let changed = false, newFinal = false;
          for (let i = Math.max(firstResult, event.resultIndex); i < event.results.length; i++) {
            const result = event.results[i], text = result[0]?.transcript || '';
            if (preview.get(i) === text && results.has(i) === result.isFinal) continue;
            changed = true;
            if (result.isFinal && text.trim()) newFinal = true;
            preview.set(i, text); if (result.isFinal) results.set(i, text); else results.delete(i);
          }
          for (const map of [preview, results]) for (const index of map.keys()) if (index >= event.results.length) { map.delete(index); changed = true; }
          if (!changed) return;
          clearFinish(); value.pendingComplete = false;
          watchCapture(); value.touch(); value.idleCount = 0; value.failures = 0;
          const fragment = [...preview].sort((a, b) => a[0] - b[0]).map(item => item[1].trim()).filter(Boolean).join(' '), text = joined(fragment);
          if (text.length > 16000) { value.pause('That spoken message is too long. Please send a shorter message.'); return; }
          // A recognizer may retract an interim suffix. Its disappearance is
          // not a final for that speech and must not commit just the prefix.
          const final = newFinal && preview.size > 0 && results.size === preview.size;
          transcript(text, turnId, final);
          if (final) {
            // In continuous Chrome sessions speechend can arrive only when
            // the recorder closes. A final starts the grace period on its own.
            userSpeaking = value.userSpeaking = false;
            if (continuousNative) {
              finalUtterance = utterance;
              value.heldText = text; value.heldTurn = turnId; results.clear(); preview.clear();
            }
            watchCapture();
            if (text) queueTurn(text, turnId);
          }
          value.paint('listening', 'Listening');
        };
        capture.onerror = event => {
          if (!active()) return;
          if (localPackError(event)) { value.pause(localUnavailable + ' Open Dictation to set up the speech pack.'); return; }
          if (event.error === 'no-speech') {
            if (continuousNative) { retry(); return; }
            if (value.pendingText && value.pendingComplete) {
              value.heldText = value.pendingText; value.heldTurn = value.pendingTurn;
              value.userSpeaking = false; stopListening(); value.schedule(180); return;
            }
            value.failures = 0; value.userSpeaking = false; discardPreview(); stopListening(); value.schedule(Math.min(2000, 250 * ++value.idleCount)); return;
          }
          if (event.error === 'network' || event.error === 'aborted') { retry('The speech service could not reconnect. Tap the bubble to try again.'); return; }
          value.pause(({ 'not-allowed': 'Microphone permission was denied. Allow it in Settings, then resume voice.', 'service-not-allowed': window.PureNativeLifecycle ? 'Speech recognition is unavailable. Check Speech Recognition access in iPhone Settings, then tap the bubble to resume.' : 'Speech recognition is unavailable in this browser. Check speech and microphone permissions, then resume voice.', 'audio-capture': 'No microphone is available. Check your device, then resume voice.', 'too-long': 'That spoken message is too long and was not sent. Tap the bubble and use a shorter message.', interrupted: 'Voice was interrupted by another audio session or a microphone change. Tap the bubble to resume.' })[event.error] || 'Speech capture stopped. Tap the bubble to try again.');
        };
        capture.onend = () => {
          if (!active()) return;
          recognition = null; clearTimeout(captureTimer); captureTimer = null;
          value.userSpeaking = false; value.level(0);
          capture.onstart = capture.onresult = capture.onerror = capture.onend = capture.onspeechstart = capture.onspeechend = capture.onsoundstart = capture.onsoundend = capture.onaudiolevel = capture.onpermission = null;
          const text = [...results].sort((a, b) => a[0] - b[0]).map(item => item[1].trim()).filter(Boolean).join(' ');
          if (continuousNative) { retry(); return; }
          if (userSpeaking || text && !value.pendingComplete || [...preview.keys()].some(index => !results.has(index))) { retry('The microphone stopped before your message was complete. Tap the bubble to reconnect.'); return; }
          if (joined(text).length > 16000) { value.pause('That spoken message is too long and was not sent. Please use a shorter message.'); return; }
          if (!text) {
            if (!value.heldText || !value.pendingComplete) discardPreview();
            value.failures = 0; value.schedule(Math.min(2000, 250 * ++value.idleCount)); return;
          }
          value.heldText = joined(text); value.heldTurn = turnId;
          queueTurn(value.heldText, turnId);
          // Browser engines may close a phrase even in continuous mode. Reopen
          // during the grace period so another phrase extends this same turn.
          value.schedule(180);
        };
        captureTimer = setTimeout(() => { if (active()) retry('The microphone did not start. Tap the bubble to try again.'); }, 8000);
        try { capture.start(); } catch { if (active()) retry('Speech capture could not start. Check microphone permission, then resume voice.'); }
      };
      const resume = () => {
        if (!alive()) return;
        if(rates()&&!approved('conversation'))return review(trigger,'conversation',resume);
        value.active = true; value.idleCount = 0; value.failures = 0; value.touch();
        (ctx.notice || ctx.onNotice)?.('');
        const readiness = ctx.status?.()?.capabilities?.voice;
        if (!local && readiness?.state === 'needs_connection') { value.pause('Natural voice is not connected yet. Continue in chat until the Venice connection is available.'); return; }
        primePlayback();
        if (value.retrySpeech) { const text = value.retrySpeech; value.retrySpeech = ''; value.awaiting = true; if (continuousNative) { value.replyOnStart = text; value.listen(); } else completed(text); return; }
        if (!canListen()) value.paint('thinking', 'Waiting for your reply'); else value.listen();
      };
      value.resume = resume;
      orb.onclick = () => {
        if (!alive()) return;
        if (value.phase === 'paused') { resume(); return; }
        if (value.pendingComplete && value.pendingText && !value.userSpeaking) { value.finishTurn(); return; }
        if (!value.active || !['speaking', 'preparing', 'thinking'].includes(value.phase)) return;
        stopPlayback(); value.retrySpeech = ''; value.currentReply = ''; value.manualListen = true; value.touch();
        if (recognition) value.paint('listening', 'Listening'); else value.schedule(180, 'Listening…');
      };
      const unavailable = !features.capture || !features.readback;
      if (unavailable) {
        value.pause(local ? !features.capture ? localUnavailable : 'No on-device playback voice is available for your language. Try Dictation instead.' : !features.capture ? 'Voice conversation is unavailable in this browser. Use keyboard dictation in the message box.' : 'Natural voice playback is unavailable in this browser. Dictation is still available from the microphone button.');
        orb.disabled = true; orb.setAttribute('aria-label', 'Voice unavailable');
      }
      notify();
      // This function is called by the visible voice button. Start during that
      // gesture so iPhone microphone permission can open without a second tap.
      if (!unavailable) resume();
    }
    function completed(text, meta = {}) {
      const value = conversation;
      if (!value || !value.awaiting) { if (!value && preference()) speak(text); return; }
      if (!ctx.alive(value.epoch) || !ctx.allowed()) return;
      if (value.pending.size || value.userSpeaking || value.liveText) { value.deferredReply = { text, meta }; return; }
      if (meta.requestId && value.requestId && meta.requestId !== value.requestId) return;
      value.awaiting = false; value.turn = null;
      if (!value.active) { value.touch(); value.paint('paused', 'Your reply is ready in the conversation. Resume voice when you are ready.'); return; }
      value.retrySpeech = ''; value.currentReply = text; value.paint('preparing', 'Preparing audio');
      speak(text, (ok, message) => {
        if (conversation !== value || !value.active) return;
        if (ok) { value.touch(); if (recognition && continuousNative) value.paint('listening', 'Listening'); else value.schedule(180); } else { value.retrySpeech = text; value.pause(message || 'Audio could not play. Your reply is available in the conversation.'); }
      });
    }
    function settle(result = {}) {
      if (!conversation || !['waiting', 'failed', 'cancelled', 'stopped'].includes(result.status)) return;
      if (result.status === 'waiting') {
        conversation.awaiting = true;
        if (conversation.active) { if (!conversation.userSpeaking) conversation.paint('thinking', 'Working and listening'); if (continuousNative && !recognition) conversation.schedule(180); }
        return;
      }
      conversation.awaiting = false; conversation.turn = null;
      conversation.pause(result.message || (result.status === 'waiting' ? 'Your task is paused. Review its status in the conversation before resuming voice.' : 'The task stopped. Review the conversation before resuming voice.'));
    }
    return { supported, open, openConversation, speak, stop, reset, completed, settle,
      isOpen: () => Boolean(conversation),
      toggleConversation: trigger => { if (conversation) { stop(); trigger?.focus?.(); } else openConversation(trigger); },
      pause: () => conversation?.pause(), resume: () => conversation?.resume?.(),
      activityChanged() {
        // Chrome may populate its voice list asynchronously on first use.
        if (localOnly() && !localVoicesRequested) { localVoicesRequested = true; localVoice(); }
        conversation?.activityChanged?.();
      } };
  };
})();
