"""Install a reviewed, public ONNX export in a dedicated private directory."""
import argparse
import fcntl
import hashlib
import json
import os
import shutil
import stat
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = json.loads((HERE / "weights.json").read_text())
ORIGINS = {"huggingface.co", "cas-bridge.xethub.hf.co", "cdn-lfs.huggingface.co",
           "cdn-lfs.hf.co", "us.aws.cdn.hf.co"}


def require(value):
    if not value:
        raise ValueError("Invalid voice model, destination or limit")


def safe(url):
    parts = urllib.parse.urlsplit(url)
    require(parts.scheme == "https" and parts.netloc in ORIGINS)
    return url


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, safe(newurl))


def verify(path, item):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.geteuid())
    require(info.st_size == item["size"])
    with path.open("rb") as src:
        require(hashlib.file_digest(src, "sha256").hexdigest() == item["sha256"])


def install(root, fetch, limit):
    root.mkdir(mode=0o700, exist_ok=True)
    root = root.absolute()
    require(root.resolve() == root and root.is_dir() and root.stat().st_uid == os.geteuid())
    require(stat.S_IMODE(root.stat().st_mode) == 0o700)
    handle = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        entries = SPEC["files"]
        for path in root.rglob("*"):
            name = str(path.relative_to(root))
            require(not path.is_symlink() and (name in entries or name == "onnx" and path.is_dir()))
        missing = sum(v["size"] for k, v in entries.items() if not (root / k).exists())
        require(not missing or fetch and missing <= limit and shutil.disk_usage(root).free >= missing + (512 << 20))
        if missing:
            (root / "onnx").mkdir(mode=0o700, exist_ok=True)
        require((root / "onnx").resolve() == root / "onnx")
        client = urllib.request.build_opener(Redirect())
        for name, item in entries.items():
            target = root / name
            require(target.resolve() == target and target.is_relative_to(root))
            if not target.exists():
                url = "https://huggingface.co/" + SPEC["repo"] + "/resolve/" + SPEC["revision"] + "/" + name
                with tempfile.TemporaryDirectory(dir=root) as staging:
                    temp = Path(staging) / "weight"
                    with client.open(safe(url), timeout=90) as response, temp.open("xb") as out:
                        require(response.status == 200)
                        while block := response.read(1 << 20):
                            require(out.tell() + len(block) <= item["size"])
                            out.write(block)
                    verify(temp, item)
                    temp.chmod(0o444)
                    os.link(temp, target)
            verify(target, item)
            require(stat.S_IMODE(target.stat().st_mode) == 0o444)
            print("Verified", name, item["size"], flush=True)
        print("Verified revision", SPEC["revision"], "downloaded bytes", missing)
    finally:
        os.close(handle)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--fetch-reviewed", action="store_true")
    parser.add_argument("--download-limit", type=int, default=0)
    args = parser.parse_args()
    try:
        install(args.directory, args.fetch_reviewed, args.download_limit)
    except Exception as problem:
        raise SystemExit("Voice model verification failed. Check the manifest, permissions, disk and transfer limit. " +
                         type(problem).__name__) from None
