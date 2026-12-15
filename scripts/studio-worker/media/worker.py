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
}
LANGUAGES = {"en-us", "en-gb", "de", "es", "fr-fr", "it", "pt-br", "pl", "nl", "uk",
             "ru", "hi", "cmn", "ja", "ko", "ar", "sv", "tr"}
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
        for frame in container.decode(stream):
            count += 1
            require(not frame.is_corrupt and (frame.width, frame.height) == (stream.width, stream.height))
            require(count <= 3600 and count * stream.width * stream.height <= 2_000_000_000)
        require(count and (not stream.frames or count == stream.frames))
        return {"frames": count, "width": stream.width, "height": stream.height}


def samples(job):
    data, mime = attachment(job)
    blocks = []
    count = 0
    with open_media(data, FORMATS[mime]) as container:
        require(len(container.streams.audio) == 1 and not container.streams.video)
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=RATE)
        stream = container.streams.audio[0]
        stream.thread_count = 1
        for frame in container.decode(stream):
            require(not frame.is_corrupt and 0 < frame.samples <= 1 << 20)
            for out in resampler.resample(frame):
                count += out.samples
                require(count <= RATE * MAX_SECONDS)
                blocks.append(out.to_ndarray().ravel())
        for out in resampler.resample(None):
            blocks.append(out.to_ndarray().ravel())
    signal = np.concatenate(blocks)
    require(np.isfinite(signal).all() and 160 <= signal.size <= RATE * MAX_SECONDS)
    return signal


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


def transcribe(signal, language):
    import _pywhispercpp as w
    require(float(np.abs(signal).max()) > 0.001)
    config = w.whisper_context_default_params()
    config.use_gpu = False
    context = w.whisper_init_from_file_with_params("/opt/ggml-tiny.bin", config)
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


def speak(text, language):
    from espeakng_loader import get_data_path, load_library
    require(language in LANGUAGES and 0 < len(text.strip()) <= 4000)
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
    require(engine.espeak_SetVoiceByName(language.encode()) == 0)
    source = text.encode("utf-8")
    require(engine.espeak_Synth(source, c.c_size_t(len(source) + 1), 0, 1, 0, 1, None, None) == 0)
    engine.espeak_Terminate()
    require(buffer and len(buffer) < LIMIT - rate)
    return bytes(buffer), rate


def wav(pcm, rate):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as stream:
        stream.setnchannels(1)
        stream.setsampwidth(2)
        stream.setframerate(rate)
        stream.writeframes(pcm)
    data = buf.getvalue()
    require(44 < len(data) <= LIMIT)
    return {"mime": "audio/wav", "base64": base64.b64encode(data).decode(),
            "sha256": hashlib.sha256(data).hexdigest()}


def render(signal):
    return wav((np.clip(signal, -1, 1) * 32767).astype("<i2").tobytes(), RATE)


def main(job):
    require(job["schema"] == 1)
    if job.get("action") == "verify-video":
        return verify_video(job)
    if job.get("action") == "decode-flac":
        require(job["attachment"]["mime"] == "audio/flac")
        return {"artifact": render(samples(job))}
    if job.get("action") == "decoder":
        return {"schema": 1, "decoder": "pyav", "version": av.__version__}
    kind = job["task"]
    require((job["model"], job["version"]) == MODELS[kind])
    profile = {key: job[key] for key in ("schema", "task", "model", "version", "workflow")}
    flow = job["workflow"]
    if kind == "text-to-speech":
        require(flow.startswith("speak-") and flow[6:] in LANGUAGES)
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
