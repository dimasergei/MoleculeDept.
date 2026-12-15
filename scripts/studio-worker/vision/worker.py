"""One local visual job over stdin/stdout. No model-supplied code, URLs or paths."""
import base64
import hashlib
import io
import json
import math
import re
import signal
import sys
import warnings

from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 16_777_216
warnings.simplefilter("error", Image.DecompressionBombWarning)
SPECS = {
    "ocr": ("tesseract-fast-eng", "5.5.4-eng-4.1.0", "english-ocr-v1"),
    "document-analysis": ("pdfium-eng", "5.15.2-ocr-5.5.4", "pdf-extract-v1"),
    "image-classification": ("clip-vit-base-patch32", "6b7c5237-int8", "classify-v1"),
}
LABELS = ["a landscape", "a building", "a vehicle", "a dog", "a cat", "food", "a flower",
          "a bird", "a printed document", "a computer screen", "a product photo", "a drawing"]
SAFE_NAME = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9 .'-]{0,63}")


def require(ok):
    if not ok:
        raise ValueError("Input, model or evidence unavailable")


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def picture(data, mime):
    expected = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}[mime]
    with Image.open(io.BytesIO(data), formats=[expected]) as original:
        require(original.format == expected and getattr(original, "n_frames", 1) == 1)
        require(8 <= min(original.size) and max(original.size) <= 8192 and
                original.width * original.height <= Image.MAX_IMAGE_PIXELS)
        source = ImageOps.exif_transpose(original)
        if "A" in source.getbands() or "transparency" in source.info:
            rgba = source.convert("RGBA")
            merged = Image.new("RGB", source.size, "white")
            merged.paste(rgba, mask=rgba.getchannel("A"))
            return merged
        return source.convert("RGB")


def ocr_engine():
    import tesserocr
    require(tesserocr.tesseract_version().startswith("tesseract 5.5.4"))
    return tesserocr.PyTessBaseAPI(path="/opt/", lang="eng", psm=tesserocr.PSM.AUTO, oem=tesserocr.OEM.LSTM_ONLY)


def recognize(api, source):
    gray = ImageOps.autocontrast(source.convert("L"))
    if gray.width < 1200 and gray.width * gray.height <= 3_000_000 and gray.height <= 3200:
        gray = gray.resize((gray.width * 2, gray.height * 2), Image.Resampling.LANCZOS)
    pixels = gray.tobytes()
    api.SetImageBytes(pixels, gray.width, gray.height, 1, gray.width)
    api.SetSourceResolution(250)
    text = api.GetUTF8Text().strip()
    confidence = api.MeanTextConf() if text else 0
    api.Clear()
    return text, confidence


def extract_pdf(data, api):
    import pypdfium2 as pdf
    require(str(pdf.PYPDFIUM_INFO) == "5.15.2" and b"%PDF-" in data[:1024])
    pages = []
    # No form environment, URL action, embedded files or document scripting.
    with pdf.PdfDocument(data) as document:
        require(1 <= len(document) <= 24)
        for index in range(len(document)):
            page = document[index]
            try:
                layer = page.get_textpage()
                require(layer.count_chars() <= 100_000)
                text = layer.get_text_bounded().strip()
                layer.close()
                method = "embedded"
                if not text:
                    width, height = page.get_size()
                    require(0 < width <= 8192 and 0 < height <= 8192)
                    scale = min(3.0, 3000 / max(width, height), math.sqrt(5_000_000 / (width * height)))
                    bitmap = page.render(scale=scale, draw_annots=False)
                    try:
                        text, confidence = recognize(api, bitmap.to_pil())
                        method = "OCR %d/100" % confidence if text else "no text"
                    finally:
                        bitmap.close()
                pages.append((method, clean(text)))
                require(sum(len(row[1]) for row in pages) <= 180_000)
            finally:
                page.close()
    return pages


def clean(text):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]", "",
                  text.replace("\r\n", "\n").replace("\r", "\n")).strip()


def extract(data, mime):
    with ocr_engine() as api:
        if mime == "application/pdf":
            pages = extract_pdf(data, api)
        else:
            text, confidence = recognize(api, picture(data, mime))
            pages = [("OCR %d/100" % confidence, clean(text))]
    require(any(text for _, text in pages))
    full = "\n\n".join("Page %d · %s\n%s" % (number, method, text)
                       for number, (method, text) in enumerate(pages, 1))
    require(len(full) <= 200_000)
    preview = full[:4200]
    if len(full) > len(preview):
        preview += "\n\nOpen the private text file for the remaining pages."
    return ("Extracted text · %d page%s. Verify OCR against the original.\n\n%s" %
            (len(pages), "" if len(pages) == 1 else "s", preview), "text/plain", full.encode())


def session(name):
    import onnxruntime as ort
    ort.disable_telemetry_events()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.enable_mem_pattern = False
    return ort.InferenceSession("/opt/" + name + "_model_quantized.onnx", sess_options=options,
                                providers=["CPUExecutionProvider"])


def labels_for(text):
    if not text.lstrip().startswith("{"):
        return LABELS
    cfg = json.loads(text, object_pairs_hook=unique)
    require(set(cfg) == {"labels"})
    labels = cfg["labels"]
    require(isinstance(labels, list) and 2 <= len(labels) <= 24 and
            all(isinstance(v, str) and SAFE_NAME.fullmatch(v) and v == v.strip() for v in labels) and
            len(set(v.lower() for v in labels)) == len(labels))
    return labels


def classify(image, labels, digest):
    import numpy as np
    from tokenizers import Tokenizer
    visual = session("vision")
    # CLIP uses a bicubic square center crop and per-channel normalization.
    rgb = ImageOps.fit(image, (224, 224), Image.Resampling.BICUBIC)
    x = np.asarray(rgb, dtype=np.float32) / np.float32(255)
    x = (x - np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)) / \
        np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
    visual_vector = visual.run(["image_embeds"], {"pixel_values": x.transpose(2, 0, 1)[None]})[0]
    require(visual_vector.shape == (1, 512))
    del visual
    codec = Tokenizer.from_file("/opt/tokenizer.json")
    prompts = ["a photo of " + label.lower() for label in labels]
    ids = [encoding.ids for encoding in codec.encode_batch(prompts)]
    require(all(2 < len(row) <= 77 and row[0] == 49406 and row[-1] == 49407 for row in ids))
    length = max(map(len, ids))
    # EOS has the largest ID. Right padding does not change the pooled token.
    tokens = np.zeros((len(ids), length), dtype=np.int64)
    for index, row in enumerate(ids):
        tokens[index, :len(row)] = row
    linguistic = session("text")
    vectors = linguistic.run(["text_embeds"], {"input_ids": tokens})[0]
    require(vectors.shape == (len(labels), 512))
    scores = (vectors @ visual_vector[0]) / (np.linalg.norm(vectors, axis=1) * np.linalg.norm(visual_vector))
    require(np.isfinite(scores).all())
    ranked = [{"label": labels[i], "cosine": round(float(scores[i]), 6)} for i in np.argsort(-scores)]
    best = ", ".join("%s (%.3f)" % (row["label"], row["cosine"]) for row in ranked[:3])
    message = "Highest CLIP similarity among %d candidate labels · %s. Cosine scores measure similarity only." % (len(labels), best)
    output = {"schema": 1, "source_sha256": digest, "model": SPECS["image-classification"][0],
              "version": SPECS["image-classification"][1], "ranked": ranked}
    return message, "application/json", json.dumps(output, allow_nan=False, separators=(",", ":")).encode()


def probe(task):
    if task == "image-classification":
        classify(Image.new("RGB", (224, 224), "red"), ["a blue field", "a red field"], "0" * 64)
    else:
        with ocr_engine() as api:
            require(api.GetInitLanguagesAsString() == "eng")
        if task == "document-analysis":
            import pypdfium2 as pdf
            require(str(pdf.PYPDFIUM_INFO) == "5.15.2")


def main(job):
    task = job["task"]
    model, version, workflow = SPECS[task]
    shape = {"schema": 1, "task": task, "model": model, "version": version, "workflow": workflow}
    require(all(job[k] == v for k, v in shape.items()))
    if job.get("action") == "describe":
        probe(task)
        return {**shape, "state": "ready"}
    attachment = job["attachment"]
    data = base64.b64decode(attachment["base64"], validate=True)
    digest = hashlib.sha256(data).hexdigest()
    require(0 < len(data) <= 12 << 20 and digest == attachment["sha256"])
    mime = attachment["mime"]
    require((mime == "application/pdf") == (task == "document-analysis"))
    if task == "image-classification":
        message, out, payload = classify(picture(data, mime), labels_for(job.get("text", "")), digest)
    else:
        message, out, payload = extract(data, mime)
    return {**shape, "id": job["id"], "state": "completed", "text": message,
            "artifact": {"mime": out, "sha256": hashlib.sha256(payload).hexdigest(),
                         "base64": base64.b64encode(payload).decode()}}


if __name__ == "__main__":
    try:
        signal.alarm(300)
        request = json.loads(sys.stdin.buffer.read(17 << 20), object_pairs_hook=unique)
        print(json.dumps(main(request), allow_nan=False))
    except Exception:
        raise SystemExit("Visual job unavailable. Check the input format, image, pages and output.") from None
