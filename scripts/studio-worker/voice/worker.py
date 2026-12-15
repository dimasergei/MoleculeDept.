"""Single-use, network-isolated CPU voice synthesis from an approved PCM sample."""
import base64
import hashlib
import io
import json
import re
import signal
import sys
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path("/opt/weights")
SPEC = json.loads(Path("/opt/weights.json").read_text())
FORMAT = {"schema": 1, "model": "chatterbox-onnx-q4", "version": SPEC["revision"],
          "workflow": "voice-en-labelled", "task": "voice-cloning"}
RATE = 24000
START, END = 6561, 6562
LABEL = Path("/opt/label.wav").read_bytes()


def require(value):
    if not value:
        raise ValueError("Invalid voice operation")


def wave_samples(data, short=False):
    with wave.open(io.BytesIO(data), "rb") as wav:
        count, rate = wav.getnframes(), wav.getframerate()
        require(wav.getnchannels() == 1 and wav.getsampwidth() == 2 and 8000 <= rate <= 48000)
        require((1 if short else 3) * rate <= count <= 10 * rate)
        pcm = np.frombuffer(wav.readframes(count), dtype="<i2").astype(np.float32) / 32768
        require(pcm.size == count and pcm.std() > 0.003)
    return np.interp(np.arange(round(count * RATE / rate)) * rate / RATE, np.arange(count), pcm).astype(np.float32)


def session(name):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.log_severity_level = 3
    return ort.InferenceSession(str(ROOT / "onnx" / (name + ".onnx")), sess_options=options,
                                providers=["CPUExecutionProvider"])


def synthesize(text, reference):
    # The four graphs implement the public Chatterbox ONNX export contract.
    # Paths, graph names, cache dimensions and generation limits are fixed here.
    tokenizer = Tokenizer.from_file(str(ROOT / "tokenizer.json"))
    tokens = tokenizer.encode(text).ids
    require(2 <= len(tokens) <= 140)
    encoded, prompt, speaker, features = session("speech_encoder").run(None, {"audio_values": reference[None]})
    embed = session("embed_tokens")
    model = session("language_model_q4")
    history = [START]
    cache = {"past_key_values.%d.%s" % (layer, field): np.empty((1, 16, 0, 64), dtype=np.float32)
             for layer in range(30) for field in ("key", "value")}
    size = 0
    for step in range(450):
        ids = np.array([tokens if not step else history[-1:]], dtype=np.int64)
        positions = np.where(ids >= START, 0, np.arange(ids.size, dtype=np.int64) - 1) if not step else np.array([[step]], dtype=np.int64)
        embeddings = embed.run(None, {"input_ids": ids, "position_ids": positions,
                                      "exaggeration": np.array([0.5], dtype=np.float32)})[0]
        if not step:
            embeddings = np.concatenate([encoded, embeddings], axis=1)
        size += embeddings.shape[1]
        logits, *updated = model.run(None, {"inputs_embeds": embeddings,
                                            "attention_mask": np.ones((1, size), dtype=np.int64), **cache})
        scores = logits[0, -1]
        require(np.isfinite(scores).all())
        used = np.unique(history)
        scores[used] *= np.where(scores[used] < 0, 1.2, 1 / 1.2)
        token = int(scores.argmax())
        if token == END:
            break
        history.append(token)
        cache = dict(zip(cache, updated, strict=True))
    else:
        raise ValueError("Speech length exceeded")
    require(len(history) > 5)
    del embed, model, cache, updated
    codes = np.concatenate([prompt, np.array([history[1:]], dtype=np.int64)], axis=1)
    result = session("conditional_decoder").run(None, {"speech_tokens": codes,
                 "speaker_embeddings": speaker, "speaker_features": features})[0].reshape(-1)
    require(RATE // 5 <= result.size <= 20 * RATE and np.isfinite(result).all() and result.std() > 0.003)
    return result


def render(samples):
    # Every artifact carries a spoken disclosure. Omit all input metadata.
    merged = np.concatenate([wave_samples(LABEL, short=True), np.zeros(RATE // 4), samples])
    buf = io.BytesIO()
    with wave.open(buf, "wb") as dest:
        dest.setparams((1, 2, RATE, 0, "NONE", ""))
        dest.writeframes((np.clip(merged, -1, 1) * 32767).astype("<i2").tobytes())
    data = buf.getvalue()
    return {"mime": "audio/wav", "base64": base64.b64encode(data).decode(),
            "sha256": hashlib.sha256(data).hexdigest()}


def main(job):
    require(all(job.get(k) == v for k, v in FORMAT.items()))
    require(hashlib.sha256(LABEL).hexdigest() == "7da5634c296231ab682fcc9c0cfad2cd96aa4da0c44c3753fa347db3c5449dea")
    for name, info in SPEC["files"].items():
        with (ROOT / name).open("rb") as stream:
            require(hashlib.file_digest(stream, "sha256").hexdigest() == info["sha256"])
    if job.get("action") == "describe":
        return {**FORMAT, "state": "ready"}
    item = job["attachment"]
    data = base64.b64decode(item["base64"], validate=True)
    require(item["mime"] == "audio/wav" and hashlib.sha256(data).hexdigest() == item["sha256"])
    text = job["text"].strip()
    require(re.fullmatch(r"[ -~]{1,160}", text) and re.search("[a-zA-Z]", text))
    samples = synthesize(text, wave_samples(data))
    return {**FORMAT, "id": job["id"], "state": "completed", "artifact": render(samples),
            "text": "AI-generated voice. The WAV begins with a spoken disclosure."}


if __name__ == "__main__":
    signal.alarm(600)
    try:
        print(json.dumps(main(json.loads(sys.stdin.buffer.read(1400000)))))
    except Exception:
        raise SystemExit("Voice synthesis unavailable.") from None
