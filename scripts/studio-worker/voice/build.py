"""Build the private CPU voice image. Generate and verify the mandatory spoken label."""
import argparse
import hashlib
import importlib.util
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("media", HERE.parent / "media" / "build.py")
media = importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)


def build(cache, image, fetch):
    label = subprocess.check_output(["node", str(HERE / "disclosure.cjs"), image], timeout=70)
    if hashlib.sha256(label).hexdigest() != "7da5634c296231ab682fcc9c0cfad2cd96aa4da0c44c3753fa347db3c5449dea":
        raise ValueError("Unexpected disclosure")
    with tempfile.TemporaryDirectory() as directory:
        dest = Path(directory)
        (dest / "label.wav").write_bytes(label)
        wheels = dest / "wheels"
        wheels.mkdir()
        for name in ("Dockerfile", "weights.json", "worker.py"):
            shutil.copyfile(HERE / name, dest / name)
        shutil.copyfile(HERE / "pins.json", wheels / "pins.json")
        for item in media.prepare(cache, fetch, HERE / "pins.json"):
            shutil.copyfile(item, wheels / item.name)
        subprocess.run(["docker", "build", "--network=none", "--pull=false", "--quiet",
                        "--platform=linux/amd64", directory], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--media-image", required=True)
    parser.add_argument("--fetch-reviewed", action="store_true")
    args = parser.parse_args()
    build(args.cache, args.media_image, args.fetch_reviewed)
