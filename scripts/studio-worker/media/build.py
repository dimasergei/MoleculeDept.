"""Create a CPU image from an operator-reviewed, hash-locked, amd64 input set."""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ORIGINS = {"files.pythonhosted.org", "huggingface.co", "cas-bridge.xethub.hf.co",
           "us.aws.cdn.hf.co", "cdn-lfs.hf.co", "cdn-lfs.huggingface.co"}


def checked(url):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc not in ORIGINS:
        raise ValueError("Unapproved origin")
    return url


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, checked(newurl))


def verify(path, expected):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError("Checksum mismatch for " + path.name)


def prepare(cache, fetch, manifest=ROOT / "pins.json", source=checked):
    cache.mkdir(mode=0o700, exist_ok=True, parents=True)
    opener = urllib.request.build_opener(Redirect())
    for name, url, digest in json.loads(manifest.read_text()):
        if not name or Path(name).name != name or name in (".", ".."):
            raise ValueError("Invalid cache filename")
        dest = cache / name
        if not dest.exists() and fetch:
            # Fail closed on interrupted downloads. Never execute a wheel on the host.
            with tempfile.TemporaryDirectory(dir=cache) as directory:
                tmp = Path(directory) / name
                with opener.open(source(url), timeout=90) as response, tmp.open("xb") as out:
                    while block := response.read(1 << 20):
                        if out.tell() + len(block) > 100 << 20:
                            raise ValueError("Download limit exceeded")
                        out.write(block)
                verify(tmp, digest)
                os.link(tmp, dest)
        if not dest.is_file() or dest.is_symlink():
            raise ValueError("Provide the reviewed file " + name)
        verify(dest, digest)
        yield dest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--fetch-reviewed", action="store_true")
    args = parser.parse_args()
    # Restrict the build context. Never send the checkout or its .env to a daemon.
    with tempfile.TemporaryDirectory() as directory:
        for item in [ROOT / f for f in ("Dockerfile", "worker.py", "pins.json")]:
            shutil.copyfile(item, Path(directory) / item.name)
        for item in prepare(args.cache, args.fetch_reviewed):
            shutil.copyfile(item, Path(directory) / item.name)
        subprocess.run(["docker", "build", "--network=none", "--pull=false", "--quiet",
                        "--platform=linux/amd64", directory], check=True)


if __name__ == "__main__":
    main()
