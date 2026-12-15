"""Network-free Studio media container. One job per process, JSON on stdin."""
import base64
import ctypes as c
import hashlib
import io
import json
import sys
import wave

sys.path.insert(0, "/opt/lib")
import av
import numpy as np

LIMIT = 20 << 20
RATE = 16000
MAX_SECONDS = 480
MODELS = {
    "audio-cleanup": ("spectral-gate", "dsp-v1"),
    "audio-enhancement": ("speech-level", "dsp-v1"),
    "audio-classification": ("signal-analysis", "dsp-v1"),
    "transcription": ("whisper-tiny", "whispercpp-1.8.5"),
    "text-to-speech": ("espeak-ng", "1.52.0"),
    "speaker-separation": ("stereo-ica", "dsp-v1"),
    "voice-conversion": ("pitch-shift", "dsp-v1"),
    "text-to-audio": ("score-synth", "dsp-v1"),
}
LANGUAGES = {"en-us", "en-gb", "de", "es", "fr-fr", "it", "pt-br", "pl", "nl", "uk",
             "ru", "hi", "cmn", "ja", "ko", "ar", "sv", "tr"}
# eSpeak selects these two exact packaged voice files by basename.
# gmw/en declares English (Great Britain), roa/fr declares French (France).
VOICE_NAMES = {"en-gb": "en", "fr-fr": "fr"}
FORMATS = {"audio/wav": "wav", "audio/mpeg": "mp3", "audio/webm": "webm", "audio/flac": "flac"}


def require(condition):
    if not condition:
        raise ValueError("Invalid media or job")


def attachment(job):
    value = job["attachment"]
    data = base64.b64decode(value["base64"], validate=True)
    require(0 < len(data) <= LIMIT and hashlib.sha256(data).hexdigest() == value["sha256"])
    return data, value["mime"]


def open_media(data, fmt):
    # No paths, playlists, external data references, network protocols or proxies.
    return av.open(io.BytesIO(data), mode="r", format=fmt,
                   options={"protocol_whitelist": "pipe", "enable_drefs": "0",
                            "use_absolute_path": "0", "err_detect": "explode"})


def verify_video(job):
    data, mime = attachment(job)
    require(mime == "video/mp4")
    count = 0
    with open_media(data, "mov") as container:
        require(len(container.streams.video) == 1)
        stream = container.streams.video[0]
        require(0 < stream.width * stream.height <= 4096 * 2160)
        require(stream.codec_context.name in {"h264", "hevc", "mpeg4", "av1", "vp9"})
        stream.thread_count = 2
        rate = stream.average_rate
        start = previous = None
        regular = bool(rate and rate > 0 and stream.time_base and stream.time_base > 0)
        for frame in container.decode(stream):
            count += 1
            if regular:
                if count == 1:
                    start = frame.pts
                regular = frame.pts is not None and (previous is None or frame.pts > previous)
                if regular:
                    # Allow at most one time-base tick of rounding, and
                    # never accept a missing or doubled frame interval.
                    step = stream.time_base * rate
                    regular = abs((frame.pts - start) * step - (count - 1)) <= min(step, 0.125)
                    previous = frame.pts
            require(not frame.is_corrupt and (frame.width, frame.height) == (stream.width, stream.height))
            require(count <= 3600 and count * stream.width * stream.height <= 2_000_000_000)
        require(count and (not stream.frames or count == stream.frames))
        if regular and stream.duration is not None:
            regular = abs(stream.duration * step - count) <= min(step, 0.125)
        return {"frames": count, "width": stream.width, "height": stream.height,
                "fps": float(rate or 0), "constant_rate": bool(regular),
                "audio_streams": len(container.streams.audio)}


def samples(job, stereo=False):
    data, mime = attachment(job)
    blocks = []
    count = 0
    with open_media(data, FORMATS[mime]) as container:
        require(len(container.streams.audio) == 1 and not container.streams.video)
        stream = container.streams.audio[0]
        require(not stereo or stream.codec_context.channels == 2)
        resampler = av.AudioResampler(format="fltp", layout="stereo" if stereo else "mono", rate=RATE)
        stream.thread_count = 1
        for frame in container.decode(stream):
            require(not frame.is_corrupt and 0 < frame.samples <= 1 << 20)
            for out in resampler.resample(frame):
                count += out.samples
                require(count <= RATE * MAX_SECONDS)
                blocks.append(out.to_ndarray())
        for out in resampler.resample(None):
            blocks.append(out.to_ndarray())
    signal = np.concatenate(blocks, axis=1)
    require(np.isfinite(signal).all() and 160 <= signal.shape[1] <= RATE * MAX_SECONDS)
    return signal if stereo else signal.ravel()


def clean(signal):
    # Overlap-add short-time spectral gate. Estimate a stationary noise floor from
    # quiet frames in each block. Keep a residual floor to limit musical noise.
    size, hop = 512, 128
    window = np.hanning(size).astype(np.float32)
    source = np.pad(signal, (size, size))
    frames = np.lib.stride_tricks.sliding_window_view(source, size)[::hop]
    dest = np.zeros_like(source)
    for start in range(0, len(frames), 512):
        spectrum = np.fft.rfft(frames[start:start + 512] * window)
        energy = np.abs(spectrum) ** 2
        noise = np.quantile(energy, 0.12, axis=0)
        gain = np.clip(1 - 1.25 * noise / (energy + 1e-10), 0.12, 1)
        gain[:, :3] = 0
        filtered = np.fft.irfft(spectrum * gain) * window
        for index, frame in enumerate(filtered):
            offset = (start + index) * hop
            dest[offset:offset + size] += frame
    return dest[size:-size] / 1.497


def enhance(signal):
    centered = signal - signal.mean()
    rms = float(np.sqrt(np.mean(centered ** 2)))
    return 0.94 * np.tanh(centered * min(5, 0.18 / max(rms, 0.001)))


def classify(signal):
    rms = float(np.sqrt(np.mean(signal ** 2)))
    clipping = float((np.abs(signal) >= 0.999).mean())
    if rms < 0.001:
        label = "near silence"
    elif clipping > 0.01:
        label = "clipped"
    else:
        label = "audible"
    return json.dumps({"signal": label, "seconds": round(signal.size / RATE, 3),
                       "rms": round(rms, 6), "clipping_fraction": round(clipping, 6)})


def separate(channels):
    """Two-source FastICA for synchronous, linearly mixed microphone signals."""
    require(channels.shape[0] == 2 and RATE <= channels.shape[1] <= RATE * 300)
    # Estimate the demixing matrix using bounded samples across the recording.
    # Do not infer identities or silently upmix a mono recording.
    stride = max(1, (channels.shape[1] + 149999) // 150000)
    sample = channels[:, ::stride].astype(np.float64)
    center = sample.mean(axis=1, keepdims=True)
    sample -= center
    spectrum, axes = np.linalg.eigh(sample @ sample.T / sample.shape[1])
    require(spectrum[0] > max(spectrum[1] * 1e-5, 1e-8))
    whiten = axes.T / np.sqrt(spectrum[:, None])
    x = whiten @ sample
    weights = None
    for start in (0.29, 1.1, 0.0):
        w = np.array([np.cos(start), np.sin(start)])
        for _ in range(80):
            y = np.tanh(w @ x)
            v = x @ y / y.size - w * (1 - y @ y / y.size)
            norm = np.linalg.norm(v)
            if not np.isfinite(norm) or norm < 1e-9:
                break
            v /= norm
            if abs(v @ w) > 1 - 1e-9:
                weights = np.array([v, [-v[1], v[0]]]) @ whiten
                break
            w = v
        if weights is not None:
            break
    require(weights is not None and np.isfinite(weights).all())
    stems = weights.astype(np.float32) @ (channels - center.astype(np.float32))
    peaks = np.abs(stems).max(axis=1, keepdims=True)
    require(np.isfinite(peaks).all() and np.all(peaks > 1e-6))
    return np.clip(stems * (0.92 / peaks), -1, 1)


def pitch(signal, semitones):
    """Duration-preserving phase vocoder with a fixed, non-identity pitch shift."""
    require(RATE // 4 <= signal.size <= RATE * 180 and semitones in {-3, 3})
    factor = 2 ** (semitones / 12)
    size, hop = 1024, 256
    window = np.hanning(size)
    # Center the first frame and pad the final interpolated pair.
    blocks = np.lib.stride_tricks.sliding_window_view(np.pad(signal, (size // 2, 2 * size)), size)[::hop]
    positions = np.arange(0, (signal.size + size) / hop, 1 / factor)
    stretch = np.zeros(positions.size * hop + size)
    advance = 2 * np.pi * hop * np.fft.rfftfreq(size)
    phase = np.angle(np.fft.rfft(blocks[0] * window))
    for start in range(0, len(positions), 128):
        steps = positions[start:start + 128]
        offsets = steps.astype(int)
        alpha = (steps - offsets)[:, None]
        a = np.fft.rfft(blocks[offsets] * window)
        b = np.fft.rfft(blocks[offsets + 1] * window)
        delta = np.angle(b) - np.angle(a) - advance
        delta -= 2 * np.pi * np.round(delta / (2 * np.pi))
        phase_block = np.vstack([phase, phase + np.cumsum(delta + advance, axis=0)])
        magnitude = (1 - alpha) * np.abs(a) + alpha * np.abs(b)
        if factor > 1:
            magnitude[:, int((size // 2) / factor):] = 0
        values = np.fft.irfft(magnitude * np.exp(1j * phase_block[:-1])) * window
        for i, frame in enumerate(values):
            pos = (start + i) * hop
            stretch[pos:pos + size] += frame
        phase = np.remainder(phase_block[-1], 2 * np.pi)
    out = np.interp(np.arange(signal.size) * factor + size // 2, np.arange(stretch.size), stretch)
    energy = float(np.sqrt(np.mean(out ** 2)))
    require(energy > 1e-6)
    return out * min(0.97 / np.abs(out).max(), float(np.sqrt(np.mean(signal ** 2))) / energy)


def score(text):
    """Render a bounded numeric note sequence. Never interpret code, paths or markup."""
    spec = json.loads(text)
    require(set(spec) == {"tempo", "instrument", "notes"})
    tempo, tone, notes = spec["tempo"], spec["instrument"], spec["notes"]
    require(type(tempo) is int and 30 <= tempo <= 240 and tone in {"sine", "bell", "pluck"})
    require(isinstance(notes, list) and 0 < len(notes) <= 256)
    for note in notes:
        require(isinstance(note, list) and len(note) == 2)
        midi, beats = note
        require(type(midi) is int and (midi == 0 or 24 <= midi <= 96))
        require(type(beats) in {float, int} and 0.125 <= beats <= 16)
    duration = sum(n[1] for n in notes) * 60 / tempo
    require(duration <= 120 and any(n[0] for n in notes))
    dest = np.zeros(int((duration + 0.5) * RATE) + len(notes) + 1, dtype=np.float32)
    position = 0
    for midi, beats in notes:
        count = round(beats * 60 * RATE / tempo)
        release = int(RATE * (0.025 if tone == "sine" else 0.5))
        if midi:
            t = np.arange(count + release) / RATE
            hz = 440 * 2 ** ((midi - 69) / 12)
            profile = {"sine": ((1, 1, 0),), "bell": ((1, 1, 1.8), (2.71, 0.26, 5), (4.01, 0.115, 8)),
                       "pluck": ((1, 1, 3), (2, 0.4, 6), (3, 0.19, 11), (4, 0.115, 18))}[tone]
            wave_data = sum(amp * np.sin(2 * np.pi * hz * multiple * t) * np.exp(-decay * t)
                            for multiple, amp, decay in profile if hz * multiple < RATE * 0.45)
            envelope = np.minimum(1, t / 0.008)
            envelope[-release:] *= np.linspace(1, 0, release) ** 2
            dest[position:position + len(t)] += wave_data * envelope
        position += count
    return 0.82 * dest[:position + release] / np.max(np.abs(dest))


def whisper_context():
    import _pywhispercpp as w
    config = w.whisper_context_default_params()
    config.use_gpu = False
    context = w.whisper_init_from_file_with_params("/opt/ggml-tiny.bin", config)
    require(context is not None)
    return w, context


def transcribe(signal, language):
    require(float(np.abs(signal).max()) > 0.001)
    w, context = whisper_context()
    params = w.whisper_full_default_params(w.whisper_sampling_strategy.WHISPER_SAMPLING_GREEDY)
    params.n_threads = 2
    params.language = language
    params.translate = False
    params.no_context = True
    params.print_progress = params.print_realtime = params.print_timestamps = False
    try:
        status = w.whisper_full(context, params, signal.astype(np.float32), signal.size)
        require(status in (0, None))
        text = b"".join(w.whisper_full_get_segment_text(context, n)
                        for n in range(w.whisper_full_n_segments(context)))
        require(text.strip() and len(text) <= 23000)
        return text.decode("utf-8", errors="replace").strip()
    finally:
        w.whisper_free(context)


def synthesize(requests):
    from espeakng_loader import get_data_path, load_library
    engine = load_library()
    # AUDIO_OUTPUT_SYNCHRONOUS, no audio device. No SSML, phoneme or markup flags.
    rate = engine.espeak_Initialize(2, 50, get_data_path().encode(), 0x8000)
    require(8000 <= rate <= 48000)
    buffer = bytearray()

    @c.CFUNCTYPE(c.c_int, c.POINTER(c.c_short), c.c_int, c.c_void_p)
    def collect(wav, count, _):
        if count < 0 or len(buffer) + 2 * count > LIMIT - 44:
            return 1
        if wav and count:
            buffer.extend(c.string_at(wav, count * 2))
        return 0

    engine.espeak_SetSynthCallback(collect)
    completed = {}
    try:
        for language, text in requests.items():
            require(language in LANGUAGES and 0 < len(text.strip()) <= 4000)
            if engine.espeak_SetVoiceByName(VOICE_NAMES.get(language, language).encode()) != 0:
                continue
            buffer.clear()
            source = text.encode("utf-8")
            if engine.espeak_Synth(source, c.c_size_t(len(source) + 1), 0, 1, 0, 1, None, None) != 0:
                continue
            if buffer and len(buffer) < LIMIT - rate:
                completed[language] = bytes(buffer), rate
    finally:
        engine.espeak_Terminate()
    return completed


def speak(text, language):
    return synthesize({language: text})[language]


def wav(pcm, rate, channels=1):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as stream:
        stream.setnchannels(channels)
        stream.setsampwidth(2)
        stream.setframerate(rate)
        stream.writeframes(pcm)
    data = buf.getvalue()
    require(44 < len(data) <= LIMIT)
    return {"mime": "audio/wav", "base64": base64.b64encode(data).decode(),
            "sha256": hashlib.sha256(data).hexdigest()}


def render(signal):
    return wav((np.clip(signal, -1, 1) * 32767).astype("<i2").tobytes(), RATE)


def capabilities():
    # Check this immutable image once per worker interval. No owner text or
    # recording is used, and the engine never opens a playback device.
    ready = []

    def record(task, workflow=None):
        model, version = MODELS[task]
        ready.append({"schema": 1, "task": task, "model": model, "version": version,
                      "workflow": workflow or task})

    with open("/opt/ggml-tiny.bin", "rb") as weights:
        digest = hashlib.file_digest(weights, "sha256").hexdigest()
    w, context = whisper_context()
    w.whisper_free(context)
    record("transcription", "whisper-auto")
    for language, (pcm, _) in synthesize(dict.fromkeys(sorted(LANGUAGES), "123")).items():
        if len(pcm) >= 400 and np.max(np.abs(np.frombuffer(pcm, dtype="<i2"))) > 10:
            record("text-to-speech", "speak-" + language)

    signal = score('{"instrument":"sine","tempo":120,"notes":[[69,2]]}')
    require(len(signal) >= RATE and np.isfinite(signal).all())
    record("text-to-audio")
    require(json.loads(classify(signal))["signal"] == "audible")
    record("audio-classification")
    for task, function in (("audio-cleanup", clean), ("audio-enhancement", enhance)):
        result = function(signal)
        require(result.shape == signal.shape and np.isfinite(result).all() and np.max(np.abs(result)) > 0.001)
        record(task)
    for direction, step in (("raise", 3), ("lower", -3)):
        result = pitch(signal, step)
        require(result.shape == signal.shape and np.isfinite(result).all())
        record("voice-conversion", "pitch-" + direction + "-3")
    second = np.sin(np.arange(signal.size) * 2 * np.pi * 219 / RATE).astype(np.float32)
    mixture = np.stack((signal + second * 0.3, 0.2 * signal + second))
    require(separate(mixture).shape == mixture.shape)
    record("speaker-separation")
    return {"schema": 1, "state": "ready", "action": "audio-capabilities", "weights": digest, "profiles": ready}


def main(job):
    require(job["schema"] == 1)
    if job.get("action") == "audio-capabilities":
        require(set(job) == {"schema", "action"})
        return capabilities()
    if job.get("action") == "verify-video":
        return verify_video(job)
    if job.get("action") == "decode-flac":
        require(job["attachment"]["mime"] == "audio/flac")
        return {"artifact": render(samples(job))}
    if job.get("action") == "decoder":
        return {"schema": 1, "decoder": "pyav", "version": av.__version__, "video_timing": 1}
    kind = job["task"]
    require((job["model"], job["version"]) == MODELS[kind])
    profile = {key: job[key] for key in ("schema", "task", "model", "version", "workflow")}
    flow = job["workflow"]
    if kind == "text-to-speech":
        require(flow.startswith("speak-") and flow[6:] in LANGUAGES)
    elif kind == "voice-conversion":
        require(flow in {"pitch-raise-3", "pitch-lower-3"})
    elif kind == "transcription":
        require(flow in {"whisper-auto", "whisper-en", "whisper-es", "whisper-fr",
                         "whisper-it", "whisper-pt", "whisper-de", "whisper-ru", "whisper-zh"})
    else:
        require(flow == kind)
    if job.get("action") == "describe":
        return {**profile, "state": "ready"}
    result = {**profile, "id": job["id"], "state": "completed"}
    if kind == "text-to-speech":
        result["artifact"] = wav(*speak(job["text"], flow[6:]))
    elif kind == "text-to-audio":
        result["artifact"] = render(score(job["text"]))
    elif kind == "speaker-separation":
        stems = separate(samples(job, stereo=True))
        result["artifact"] = wav((stems.T * 32767).astype("<i2").tobytes(), RATE, 2)
        result["text"] = "Two estimated sources, one per stereo channel. Channel order does not identify the speakers."
    elif kind == "voice-conversion":
        result["artifact"] = render(pitch(samples(job), 3 if flow == "pitch-raise-3" else -3))
    else:
        signal = samples(job)
        if kind == "transcription":
            result["text"] = transcribe(signal, flow[8:])
        elif kind == "audio-classification":
            result["text"] = classify(signal)
        else:
            result["artifact"] = render(clean(signal) if kind == "audio-cleanup" else enhance(signal))
    return result


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read((30 << 20) + 1)
        require(0 < len(raw) <= 30 << 20)
        print(json.dumps(main(json.loads(raw)), allow_nan=False))
    except Exception:
        sys.exit("Media job failed validation or execution.")
