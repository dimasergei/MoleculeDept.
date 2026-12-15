"""Queue SDK in the parent only. No provider environment in the model process."""
import json
import os
import signal
import subprocess
import tempfile
import threading

import runpod

SINGLE = threading.Lock()
FAILED = "The Studio job did not return a verified response."


def execute(data):
    safe = {key: os.environ[key] for key in ("PATH", "LD_LIBRARY_PATH", "CUDA_VISIBLE_DEVICES",
            "NVIDIA_VISIBLE_DEVICES", "NVIDIA_DRIVER_CAPABILITIES") if key in os.environ}
    with open("/opt/studio/manifest.json", "rb") as file:
        seconds = json.load(file)["profile"]["seconds"]
    if type(seconds) is not int or not 1 <= seconds <= 86400:
        raise ValueError()
    # A warm endpoint can receive another task. Discard files, caches and
    # descendant processes even if a child terminates without its normal cleanup.
    with tempfile.TemporaryDirectory(prefix="studio-run-", dir="/tmp") as directory:
        safe.update(HOME=directory, TMPDIR=directory, STUDIO_QUEUE_CHILD="1")
        with subprocess.Popen(["/usr/local/bin/node", "/opt/studio/gateway.cjs", "queue"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              env=safe, cwd=directory, start_new_session=True) as child:
            try:
                output, _ = child.communicate(data, timeout=seconds)
            finally:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            if child.returncode or len(output) > 9 << 20:
                raise ValueError()
            return json.loads(output)


def handler(job):
    if not SINGLE.acquire(blocking=False):
        return {"error": FAILED}
    try:
        request = job["input"]
        data = json.dumps(request, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        if not isinstance(request, dict) or len(data) > 9 << 20:
            raise ValueError()
        response = execute(data)
        if response.get("id") != request["id"] or response.get("state") != "completed":
            raise ValueError()
        return response
    except (KeyError, TypeError, ValueError, AttributeError, OSError, subprocess.SubprocessError):
        return {"error": FAILED}
    finally:
        SINGLE.release()


if __name__ == "__main__":
    runpod.serverless.start({"handler": handler})
