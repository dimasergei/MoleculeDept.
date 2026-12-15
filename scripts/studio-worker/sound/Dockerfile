FROM python:3.12-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
COPY --chmod=0444 worker.py audio.py /opt/
WORKDIR /tmp
ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
RUN --mount=type=bind,source=assets,target=/assets,ro \
    cd /assets && python -I -c 'import hashlib,json,sys;sys.exit(any(hashlib.sha256(open(f,"rb").read()).hexdigest()!=h for f,_,h in json.load(open("pins.json"))))' \
 && python -m pip --isolated install --no-index --no-deps --no-compile --no-cache-dir --disable-pip-version-check --target /opt/lib /assets/*.whl \
 && PYTHONPATH=/opt/lib python -B -m pip check \
 && install -m 0444 yamnet.tflite /opt/yamnet.tflite \
 && python -IB /opt/worker.py --verify
USER 65534:65534
ENTRYPOINT ["python","-IB","/opt/worker.py"]
