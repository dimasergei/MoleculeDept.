"""Build an offline CPU sound classifier after reviewing the model and wheels."""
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
MODEL = "https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite"


def source(url):
    if url == MODEL:
        return url
    if not url.startswith("https://files.pythonhosted.org/packages/"):
        raise ValueError("Unapproved sound dependency")
    return media.checked(url)


def build(cache, fetch):
    with tempfile.TemporaryDirectory() as root:
        context = Path(root)
        assets = context / "assets"
        assets.mkdir()
        for name in ("Dockerfile", "worker.py"):
            shutil.copyfile(HERE / name, context / name)
        shutil.copyfile(HERE.parent / "media" / "worker.py", context / "audio.py")
        shutil.copyfile(HERE / "pins.json", assets / "pins.json")
        for entry in media.prepare(cache, fetch, HERE / "pins.json", source):
            shutil.copyfile(entry, assets / entry.name)
        with tempfile.TemporaryDirectory() as receipt:
            identity = Path(receipt) / "image.id"
            subprocess.run(["docker", "build", "--network=none", "--pull=false", "--progress=plain",
                            "--platform=linux/amd64", "--iidfile", str(identity), root],
                           check=True, stdout=subprocess.DEVNULL)
            print(identity.read_text().strip())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--fetch-reviewed", action="store_true")
    args = parser.parse_args()
    build(args.cache, args.fetch_reviewed)
