"""Prepare a digest-pinned offline CPU image for document and visual workloads."""
import argparse
import importlib.util
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("media", HERE.parent / "media" / "build.py")
media = importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)
LANGUAGE = "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/eng.traineddata"


def source(url):
    return url if url == LANGUAGE else media.checked(url)


def build(cache, fetch=False, verify_only=False):
    pins = HERE / "pins.json"
    inputs = list(media.prepare(cache, fetch, pins, source))
    if verify_only:
        return print("Verified", len(inputs), "inputs,", sum(p.stat().st_size for p in inputs), "bytes")
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        deps = root / "assets"
        deps.mkdir()
        for name in ("Dockerfile", "worker.py"):
            shutil.copyfile(HERE / name, root / name)
        for item in [pins, *inputs]:
            shutil.copyfile(item, deps / item.name)
        subprocess.run(["docker", "build", "--network=none", "--pull=false", "--quiet",
                        "--platform=linux/amd64", directory], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--fetch-reviewed", action="store_true")
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    try:
        build(args.cache, args.fetch_reviewed, args.verify_only)
    except Exception as error:
        raise SystemExit("Vision worker unavailable. Check the pinned inputs and Docker. " + type(error).__name__) from None
