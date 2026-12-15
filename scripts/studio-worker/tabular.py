"""Numeric Studio worker. No model deserialization, user code, remote I/O or persistent dataset."""
import base64
import csv
import hashlib
import io
import json
import math
import random
import re
import signal
import sys

import torch

WORKFLOWS = {"ridge-v1": "training", "logistic-v1": "training",
             "predict-v1": "batch-inference", "numeric-summary-v1": "data-processing"}
LABEL = re.compile(r"[a-zA-Z][a-zA-Z0-9_.-]{0,47}")
NUMBER = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", re.ASCII)
DTYPE = torch.float64


def require(condition):
    if not condition:
        raise ValueError("Invalid numeric job")


def unique(items):
    mapping = dict(items)
    require(len(items) == len(mapping))
    return mapping


def names(values):
    require(isinstance(values, list) and 1 <= len(values) <= 257 and
            all(isinstance(v, str) and LABEL.fullmatch(v) for v in values) and len(set(values)) == len(values))
    return values


def numeric(x, bound=1e9):
    return type(x) in {int, float} and math.isfinite(x) and abs(x) <= bound


def dataset(data, mime):
    raw = data.decode("utf-8-sig")
    if mime == "text/csv":
        csv.field_size_limit(96)
        values = csv.reader(io.StringIO(raw, newline=""), strict=True)
        features = names(next(values))
    else:
        require(mime == "application/json")
        doc = json.loads(raw, object_pairs_hook=unique)
        require(set(doc) == {"columns", "rows"} and isinstance(doc["rows"], list))
        features, values = names(doc["columns"]), doc["rows"]
    rows = []
    for row in values:
        require(isinstance(row, list) and len(row) == len(features) and
                len(rows) < 100000 and (len(rows) + 1) * len(features) <= 1048576)
        if mime == "text/csv":
            require(all(NUMBER.fullmatch(s.strip()) for s in row))
            row = [float(s) for s in row]
        require(all(numeric(v) for v in row))
        rows.append(row)
    require(rows)
    return features, torch.tensor(rows, dtype=DTYPE)


def partition(target, logistic):
    # Fixed holdout. Stratify binary labels, then shuffle the training shards.
    rng = random.Random(4201)
    train, test = [], []
    if logistic:
        require(bool(((target == 0) | (target == 1)).all()))
        groups = [(target == k).nonzero().flatten().tolist() for k in (0, 1)]
    else:
        groups = [list(range(len(target)))]
    for group in groups:
        require(len(group) >= 5)
        rng.shuffle(group)
        cutoff = max(1, len(group) // 5)
        test.extend(group[:cutoff])
        train.extend(group[cutoff:])
    rng.shuffle(train)
    return train, test


def fit(x, y, devices, logistic):
    # Each accelerator holds its own parameter vector and a disjoint block of
    # rows. Reduce sufficient statistics or gradients, never pool device RAM.
    design = torch.cat([x, torch.ones((x.shape[0], 1), dtype=DTYPE)], dim=1)
    xs = [a.to(d) for a, d in zip(design.tensor_split(len(devices)), devices, strict=True)]
    ys = [b.to(d) for b, d in zip(y.tensor_split(len(devices)), devices, strict=True)]
    n, width = design.shape
    penalty = torch.eye(width, dtype=DTYPE) * 0.001
    penalty[-1, -1] = 0
    grams = [a.T @ a for a in xs]
    gram = sum(v.cpu() for v in grams) / n
    if not logistic:
        parts = [a.T @ b for a, b in zip(xs, ys, strict=True)]
        return torch.linalg.solve(gram + penalty, sum(v.cpu() for v in parts) / n)
    rate = 1 / (0.25 * torch.linalg.eigvalsh(gram)[-1].item() + 0.001)
    weights = torch.zeros(width, dtype=DTYPE)
    for _ in range(160):
        copies = [weights.to(d) for d in devices]
        parts = [a.T @ (torch.sigmoid(a @ w) - b) for a, b, w in zip(xs, ys, copies, strict=True)]
        grad = sum(v.cpu() for v in parts) / n + penalty @ weights
        weights = weights - rate * grad
    return weights


def train(columns, table, devices, logistic):
    require(len(columns) >= 2 and len(table) >= 10)
    if len(devices) > 1:
        require(len(table) >= 4096 * len(devices) and table.numel() >= 32768 * len(devices))
    x, y = table[:, :-1], table[:, -1]
    train_ids, test_ids = partition(y, logistic)
    x_train = x[train_ids]
    center, scale = x_train.mean(0), x_train.std(0, correction=0)
    scale = torch.where(scale > 1e-12, scale, torch.ones_like(scale))
    design = (x - center) / scale
    weights = fit(design[train_ids], y[train_ids], devices, logistic)
    predicted = design[test_ids] @ weights[:-1] + weights[-1]
    actual = y[test_ids]
    result = {"training_rows": len(train_ids), "test_rows": len(test_ids)}
    if logistic:
        accuracy = ((predicted >= 0).double() == actual).double().mean().item()
        loss = torch.nn.functional.binary_cross_entropy_with_logits(predicted, actual).item()
        result.update(accuracy=accuracy, log_loss=loss)
        score = "accuracy %.2f%%, log loss %.6g" % (100 * accuracy, loss)
    else:
        error = predicted - actual
        result.update(rmse=error.square().mean().sqrt().item(), mae=error.abs().mean().item())
        score = "RMSE %.6g, MAE %.6g" % (result["rmse"], result["mae"])
    return ({"kind": "linear-model", "features": columns[:-1], "target": columns[-1], "rows": len(table),
             "center": center.tolist(), "scale": scale.tolist(), "coefficients": weights[:-1].tolist(),
             "bias": weights[-1].item(), "evaluation": result},
            "Trained on %d rows. Held-out results on %d rows, %s. The private JSON includes the fitted parameters." %
            (len(train_ids), len(test_ids), score))


def predict(data, text, device):
    # The attachment is plain numeric JSON, never a PyTorch or pickle object.
    model = json.loads(data, object_pairs_hook=unique)
    require(model["schema"] == 1 and model["kind"] == "linear-model" and
            model["workflow"] in {"logistic-v1", "ridge-v1"})
    features = names(model["features"])
    width = len(features)
    require(width <= 256 and numeric(model["bias"], 1e24))
    for key in ("coefficients", "center", "scale"):
        require(isinstance(model[key], list) and len(model[key]) == width and all(numeric(v, 1e24) for v in model[key]))
    require(all(v > 1e-12 for v in model["scale"]))
    query = json.loads(text, object_pairs_hook=unique)
    require(set(query) == {"rows"} and isinstance(query["rows"], list) and 0 < len(query["rows"]) <= 2048)
    rows = query["rows"]
    require(all(isinstance(r, list) and len(r) == width and all(numeric(v) for v in r) for r in rows))
    matrix = torch.tensor(rows, dtype=DTYPE, device=device)
    center, scale, weights = [torch.tensor(model[k], dtype=DTYPE, device=device)
                              for k in ("center", "scale", "coefficients")]
    values = ((matrix - center) / scale) @ weights + model["bias"]
    binary = model["workflow"] == "logistic-v1"
    if binary:
        values = torch.sigmoid(values)
    return ({"kind": "predictions", "features": features, "rows": len(rows),
             "unit": "probability" if binary else "value", "predictions": values.cpu().tolist()},
            "Scored %d rows in input order. Open the private JSON for the predictions." % len(rows))


def cpu_checks(runtime):
    # No user data. Exercise the same CSV decoder, model fit, evaluation,
    # model reload and serialization used by individual Work jobs.
    def run(kind, data, mime="text/csv", text=""):
        job = {"schema": 1, "model": "studio-tabular", "version": runtime,
               "id": "self-test", "workflow": kind, "task": WORKFLOWS[kind],
               "text": text, "attachment": {"mime": mime,
                   "sha256": hashlib.sha256(data).hexdigest(),
                   "base64": base64.b64encode(data).decode()}}
        return main(job, 0)["artifact"]

    linear = ("x,y\n" + "".join("%d,%d\n" % (i, 2 * i + 3) for i in range(20))).encode()
    binary = ("x,y\n" + "".join("%d,%d\n" % (i, int(i >= 10)) for i in range(20))).encode()
    ridge = run("ridge-v1", linear)
    fitted = base64.b64decode(ridge["base64"], validate=True)
    return {"ridge-v1": ridge, "logistic-v1": run("logistic-v1", binary),
            "predict-v1": run("predict-v1", fitted, "application/json", '{"rows":[[2],[18]]}'),
            "numeric-summary-v1": run("numeric-summary-v1", linear)}


def main(job, count):
    require(count in {0, 1, 2, 4, 8} and torch.cuda.device_count() == count)
    torch.set_num_threads(2)
    devices = [torch.device("cuda", i) for i in range(count)] if count else [torch.device("cpu")]
    runtime = "torch-2.13.0-cu129-x%d" % count if count else "torch-2.15.0-cpu"
    require(torch.__version__ == ("2.13.0+cu129" if count else "2.15.0+cpu"))
    kind = job["workflow"]
    fields = {"schema": 1, "model": "studio-tabular", "version": runtime, "workflow": kind, "task": WORKFLOWS[kind]}
    require(all(job[k] == v for k, v in fields.items()) and (count <= 1 or job["task"] == "training"))
    if job.get("action") == "describe":
        require(all(torch.ones((2, 2), dtype=DTYPE, device=d).square().sum().item() == 4 for d in devices))
        response = {**fields, "state": "ready"}
        if count == 0 and job.get("checks") == "cpu-v1":
            response["checks"] = cpu_checks(runtime)
        return response
    item = job["attachment"]
    data = base64.b64decode(item["base64"], validate=True)
    require(0 < len(data) <= 8 << 20 and hashlib.sha256(data).hexdigest() == item["sha256"])
    if kind == "predict-v1":
        require(item["mime"] == "application/json")
        result, text = predict(data, job["text"], devices[0])
    else:
        columns, table = dataset(data, item["mime"])
        if kind == "numeric-summary-v1":
            require(len(columns) <= 256)
            table = table.to(devices[0])
            result = {"kind": "numeric-summary", "features": columns, "rows": len(table),
                      "minimum": table.amin(0).tolist(), "maximum": table.amax(0).tolist(),
                      "mean": table.mean(0).tolist(), "stddev": table.std(0, correction=0).tolist()}
            text = "Summarized %d numeric rows and %d columns. The JSON includes population standard deviations." % table.shape
        else:
            result, text = train(columns, table, devices, kind == "logistic-v1")
    output = json.dumps({"schema": 1, "workflow": kind, "version": runtime, "devices": count,
                         "source_sha256": item["sha256"], **result}, allow_nan=False, separators=(",", ":")).encode()
    return {**fields, "id": job["id"], "state": "completed", "text": text,
            "artifact": {"mime": "application/json", "base64": base64.b64encode(output).decode(),
                         "sha256": hashlib.sha256(output).hexdigest()}}


if __name__ == "__main__":
    signal.alarm(3600)
    try:
        request = json.loads(sys.stdin.buffer.read(12 << 20), object_pairs_hook=unique)
        print(json.dumps(main(request, int(sys.argv[1])), allow_nan=False))
    except Exception:
        raise SystemExit("Numeric job unavailable. Check the contract, numeric columns and runtime.") from None
