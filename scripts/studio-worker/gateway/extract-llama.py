"""Extract the reviewed amd64 llama.cpp server and shared libraries only.
The containing archives have already been verified against the release locks.
"""
import hashlib
import os
import re
import shutil
import subprocess
import tarfile
from pathlib import Path

LIB = re.compile(r"(?:lib(?:llama(?:-common|-server-impl)?|mtmd|ggml(?:-base|-cpu-[a-z0-9_-]+|-cuda|-cuda-common)?)|"
                 r"libcu(?:blasLt|blas|dart))\.so(?:\.[0-9]+)*")
DEST = Path("/opt/llama")


def extract(archive):
    links = []
    with tarfile.open(archive, "r:gz") as source:
        for entry in source:
            name = Path(entry.name).name
            if name not in {"llama-server", "LICENSE"} and not LIB.fullmatch(name):
                continue
            if name == "LICENSE":
                name = archive.name + ".LICENSE"
            target = DEST / name
            if entry.issym():
                if not LIB.fullmatch(entry.linkname):
                    raise ValueError("Unexpected library alias")
                links.append((target, entry.linkname))
                continue
            if not entry.isfile() or not 0 < entry.size < 2 << 30:
                raise ValueError("Invalid runtime file")
            with source.extractfile(entry) as inp, target.open("xb") as out:
                shutil.copyfileobj(inp, out)
            target.chmod(0o555)
    for target, link in links:
        os.symlink(link, target)
    for target, link in links:
        if not target.is_file() or target.resolve().parent != DEST:
            raise ValueError("Broken library alias")


def main():
    DEST.mkdir(mode=0o755)
    for archive in Path("/llama").glob("*.tar.gz"):
        extract(archive)
    # dpkg-deb only unpacks files. No maintainer scripts are executed.
    subprocess.run(["dpkg-deb", "-x", "/llama/libgomp1_14.2.0-19_amd64.deb", "/tmp/gomp"], check=True)
    subprocess.run(["dpkg-deb", "-x", "/llama/gcc-14-base_14.2.0-19_amd64.deb", "/tmp/gomp"], check=True)
    lib = Path("/tmp/gomp/usr/lib/x86_64-linux-gnu/libgomp.so.1.0.0")
    if hashlib.sha256(lib.read_bytes()).hexdigest() != "6456b504ac347bd50c419667440b691f6966ad8aff5309d2f06c977fe2f9debe":
        raise ValueError("Mismatched OpenMP runtime")
    shutil.copyfile(lib, DEST / "libgomp.so.1")
    shutil.copyfile("/tmp/gomp/usr/share/doc/libgomp1/copyright", DEST / "libgomp1.LICENSE")
    shutil.rmtree("/tmp/gomp")
    if not (DEST / "llama-server").is_file() or not (DEST / "libllama-server-impl.so").is_file():
        raise ValueError("Missing server executable")
    if any(Path("/llama").glob("*cuda*")):
        if not (DEST / "libggml-cuda.so").is_file() or not (DEST / "libcudart.so.12").is_file():
            raise ValueError("Missing CUDA runtime")


if __name__ == "__main__":
    main()
