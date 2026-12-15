"""Verify the selected offline gateway inputs and optional queue SDK."""
import argparse
import concurrent.futures
import hashlib
import os
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
COMFY = ("0ac4575f58f26ae2243329e38cc03bb96fbbbe27e3ad7c8e51a5ba2ead459aba",
         "https://codeload.github.com/Comfy-Org/ComfyUI/tar.gz/81ede5430d11d1b4020e8bf0d84fbf990896696e")


def check(url):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or parts.netloc not in {
        "files.pythonhosted.org", "codeload.github.com", "download-r2.pytorch.org", "download.pytorch.org",
        "github.com", "release-assets.githubusercontent.com", "deb.debian.org"
    }:
        raise ValueError("Unexpected source")
    return url


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, url):
        return super().redirect_request(req, fp, code, msg, headers, check(url))


def fetch(item):
    path, expected, url, allowed = item
    path.parent.mkdir(mode=0o700, exist_ok=True, parents=True)
    if path.is_symlink():
        raise ValueError("Cache must be operator controlled")
    if not path.exists() and allowed:
        client = urllib.request.build_opener(Redirect())
        with tempfile.TemporaryDirectory(dir=path.parent) as directory:
            tmp = Path(directory) / "download"
            digest = hashlib.sha256()
            with client.open(check(url), timeout=90) as response, tmp.open("xb") as output:
                while chunk := response.read(1 << 20):
                    if output.tell() + len(chunk) > 2 << 30:
                        raise ValueError("Excessive download")
                    output.write(chunk)
                    digest.update(chunk)
            if digest.hexdigest() != expected:
                raise ValueError("Incorrect SHA-256 for " + path.name)
            os.link(tmp, path)
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != expected:
            raise ValueError("Bad input " + path.name)
    return path.stat().st_size


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("stack", choices=["cpu", "cu128", "queue", "gguf-cpu", "gguf-cu128"])
    parser.add_argument("--fetch-reviewed", action="store_true")
    options = parser.parse_args()
    stacks = [options.stack]
    inputs = []
    if options.stack in {"cpu", "cu128"}:
        stacks.append("comfy")
        inputs.append((options.cache / "comfy.tar.gz", *COMFY, options.fetch_reviewed))
    for stack in stacks:
        for line in (HERE / (stack + ".lock")).read_text().splitlines():
            digest, url = line.split(" ")
            filename = urllib.parse.unquote(url.rsplit("/", 1)[1])
            suffix = (".tar.gz", ".deb") if stack.startswith("gguf-") else (".whl",)
            if not filename.endswith(suffix) or "/" in filename:
                raise ValueError("Unexpected package format")
            inputs.append((options.cache / filename, digest, url, options.fetch_reviewed))
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        total = sum(pool.map(fetch, inputs))
    print("Verified", len(inputs), "files and", total, "bytes")


if __name__ == "__main__":
    main()
