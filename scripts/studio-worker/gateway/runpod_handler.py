"""RunPod queue adapter. The SDK stays outside the per-job model process."""
import json
import os
import subprocess

import runpod


def handler(job):
    safe = {key: os.environ[key] for key in ("PATH", "LD_LIBRARY_PATH", "CUDA_VISIBLE_DEVICES",
            "NVIDIA_VISIBLE_DEVICES", "NVIDIA_DRIVER_CAPABILITIES") if key in os.environ}
    result = subprocess.run(["/usr/local/bin/node", "/opt/studio/gateway.cjs", "queue"],
                            input=json.dumps(job["input"]).encode(), stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, check=False, env=safe, cwd="/tmp")
    if result.returncode or len(result.stdout) > 9 << 20:
        return {"error": "The Studio job failed or exceeded the response limit."}
    return json.loads(result.stdout)


if __name__ == "__main__":
    runpod.serverless.start({"handler": handler})
