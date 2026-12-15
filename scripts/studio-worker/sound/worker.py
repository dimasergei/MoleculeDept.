"""Google YAMNet, fixed CPU model. One verified audio file in, ranked scores out."""
import hashlib
import json
import math
import sys
import zipfile
from pathlib import Path

sys.path[:0] = ["/opt/lib", "/opt"]
import numpy as np
from ai_edge_litert.interpreter import Interpreter
from audio import samples, require, RATE

MODEL = Path("/opt/yamnet.tflite")
WEIGHTS = "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf"
LABELS = "8e1267a120c1932b7273c0d0e0c5529edbb9a35512b437b1c8982baa59047051"
WINDOW = 15600
CLASSES = 521
PROFILE = {"schema": 1, "task": "audio-classification", "model": "yamnet",
           "version": "mediapipe-1", "workflow": "sound-events-v1"}


def load():
    raw = MODEL.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == WEIGHTS and raw[4:8] == b"TFL3")
    with zipfile.ZipFile(MODEL) as model:
        labels = model.read("yamnet_label_list.txt")
        require(hashlib.sha256(labels).hexdigest() == LABELS)
    names = labels.decode("utf8").splitlines()
    require(len(names) == len(set(names)) == CLASSES)
    net = Interpreter(model_content=raw, num_threads=2)
    net.allocate_tensors()
    (source,) = net.get_input_details()
    (sink,) = net.get_output_details()
    require(source["dtype"] == sink["dtype"] == np.float32)
    require(tuple(source["shape"]) in ((WINDOW,), (1, WINDOW)))
    require(tuple(sink["shape"]) in ((CLASSES,), (1, CLASSES)))

    def score(chunk):
        net.set_tensor(source["index"], np.asarray(chunk, dtype=np.float32).reshape(source["shape"]))
        net.invoke()
        result = net.get_tensor(sink["index"]).ravel()
        require(np.all(np.isfinite(result)) and np.all((result >= 0) & (result <= 1)))
        return result
    return score, names


def verify():
    score, names = load()
    result = score(np.zeros(WINDOW, dtype=np.float32))
    require(names[int(result.argmax())] == "Silence")
    return {**PROFILE, "state": "ready", "weights": WEIGHTS, "labels": LABELS, "classes": CLASSES}


def classify(clip):
    score, names = load()
    length = clip.size
    # Include both endpoints with no gap over half a window. Only recordings
    # shorter than one model window are padded. Mean scores are estimates.
    span = max(0, length - WINDOW)
    count = 1 + math.ceil(span / (WINDOW // 2))
    clip = np.clip(clip, -1.0, 1.0)
    if length < WINDOW:
        clip = np.pad(clip, (0, WINDOW - length))
    totals = np.zeros(CLASSES, dtype=np.float64)
    for i in range(count):
        start = i * span // max(1, count - 1)
        totals += score(clip[start:start + WINDOW])
    means = np.round(totals / count, 6)
    indices = np.argsort(-means, kind="stable")[:5]
    return {"schema": 1, "weights": WEIGHTS, "labels": LABELS, "samples": length,
            "rate": RATE, "windows": count, "window_samples": WINDOW, "classes": CLASSES, "aggregation": "mean",
            "top": [{"index": int(i), "label": names[i], "score": float(means[i])} for i in indices]}


def main(job):
    require(all(job.get(k) == v for k, v in PROFILE.items()))
    if job.get("action") == "describe":
        require(set(job) == set(PROFILE) | {"action"})
        return verify()
    require(set(job) == set(PROFILE) | {"id", "attachment"})
    return {**PROFILE, "state": "completed", "id": job["id"],
            "text": json.dumps(classify(samples(job)), allow_nan=False, separators=(",", ":"))}


if __name__ == "__main__":
    if sys.argv[1:] == ["--verify"]:
        print(json.dumps(verify()))
    else:
        try:
            raw = sys.stdin.buffer.read((30 << 20) + 1)
            require(0 < len(raw) <= 30 << 20)
            print(json.dumps(main(json.loads(raw)), allow_nan=False))
        except Exception:
            sys.exit("Sound classification failed validation or execution.")
