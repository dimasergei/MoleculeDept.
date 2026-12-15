"""One text-to-text adapter invocation in a new tmpfs and a fresh process."""
import importlib
import json
from pathlib import Path
import sys

job = json.load(sys.stdin)
root = Path("/tmp/adapter")
root.mkdir(mode=0o700)
for filename, source in job["files"].items():
    dest = (root / filename).resolve()
    if not dest.is_relative_to(root) or dest.suffix != ".py":
        sys.exit(1)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(source, encoding="utf-8")
sys.path.insert(0, str(root))
module = importlib.import_module(job["entry"])
function = getattr(module, job["method"])
result = function(job["value"])
if not isinstance(result, str) or not result.strip() or len(result.encode()) > 22000:
    sys.exit(1)
print(json.dumps({"text": result}, ensure_ascii=False))
