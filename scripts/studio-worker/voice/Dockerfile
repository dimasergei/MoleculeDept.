FROM python:3.12-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
RUN --mount=type=bind,source=wheels,target=/wheels,ro \
    cd /wheels && python -I -c 'import hashlib,json,sys;sys.exit(any(hashlib.sha256(open(f,"rb").read()).hexdigest()!=h for f,_,h in json.load(open("pins.json"))))' \
 && python -m pip --isolated install --no-index --no-deps --no-cache-dir --no-compile --disable-pip-version-check /wheels/*.whl \
 && python -IBc 'import numpy, onnxruntime, tokenizers; assert "CPUExecutionProvider" in onnxruntime.get_available_providers()' \
 && mkdir -p /opt/weights/onnx
COPY --chmod=0444 worker.py weights.json label.wav /opt/
ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["python","-IB","/opt/worker.py"]
