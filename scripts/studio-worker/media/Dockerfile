FROM python:3.12-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS build
COPY *.whl /wheels/
COPY ggml-tiny.bin pins.json /wheels/
WORKDIR /wheels
RUN python -I -c 'import hashlib,json,sys;sys.exit(any(hashlib.sha256(open(f,"rb").read()).hexdigest()!=h for f,_,h in json.load(open("pins.json"))))' \
 && python -m pip --isolated install --no-index --no-deps --no-compile --disable-pip-version-check --target /opt/lib /wheels/*.whl \
 && PYTHONPATH=/opt/lib python -Bc 'import av, numpy, _pywhispercpp, espeakng_loader; assert espeakng_loader.load_library()'

FROM python:3.12-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
COPY --from=build /opt/lib /opt/lib
COPY --chmod=0444 --from=build /wheels/ggml-tiny.bin /opt/ggml-tiny.bin
COPY --chmod=0444 worker.py /opt/worker.py
ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["python","-IB","/opt/worker.py"]
