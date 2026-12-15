FROM python:3.12-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS runtime
ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 OMP_THREAD_LIMIT=2 TESSDATA_PREFIX=/opt/
RUN --mount=type=bind,source=assets,target=/assets,ro \
    cd /assets && python -IBc 'import hashlib,json,sys;sys.exit(any(hashlib.sha256(open(f,"rb").read()).hexdigest()!=h for f,_,h in json.load(open("pins.json"))))' \
 && python -m pip --isolated install --no-index --no-deps --no-compile --no-cache-dir --disable-pip-version-check /assets/*.whl \
 && install -m 0444 eng.traineddata tokenizer.json *_quantized.onnx /opt/ \
 && python -IBc 'import numpy, onnxruntime, tokenizers, tesserocr, pypdfium2, PIL; assert "CPUExecutionProvider" in onnxruntime.get_available_providers(); assert "eng" in tesserocr.get_languages("/opt/")[1]'
FROM runtime
COPY --chmod=0444 worker.py /opt/worker.py
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["python","-IB","/opt/worker.py"]
