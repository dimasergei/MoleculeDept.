"""Isolated static review of a narrow, dependency-free Python or CommonJS archive.

Runs inside the pinned Python sandbox. No extraction to the worker filesystem.
A passed scan does not make a package trusted. Execution stays sandboxed.
"""
import ast
import base64
import email
import io
import json
import re
import stat
import sys
import tarfile
import zipfile

MAX = 2 << 20
SAFE_MODULES = {"abc", "collections", "dataclasses", "datetime", "decimal", "enum", "fractions",
                "functools", "itertools", "json", "math", "operator", "re", "statistics",
                "string", "textwrap", "typing", "unicodedata", "__future__"}
DANGEROUS = {"exec", "eval", "__import__", "open", "compile", "input", "breakpoint", "help",
             "locals", "globals", "getattr", "setattr", "delattr", "vars", "memoryview", "exit", "quit"}


def require(ok):
    if not ok:
        raise ValueError("Source needs review")


def review_python(text, package):
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            names = [node.module or ""] if isinstance(node, ast.ImportFrom) else [alias.name for alias in node.names]
            for name in names:
                require(name.split(".")[0] in SAFE_MODULES | {package} or getattr(node, "level", 0) > 0)
        if isinstance(node, ast.Name):
            require(node.id not in DANGEROUS)
        if isinstance(node, ast.Attribute):
            require(not node.attr.startswith("__") and node.attr not in DANGEROUS)


def review_js(text):
    require(not re.search(r"\b(?:process|globalThis|global|Function|eval|constructor|prototype|__proto__|"
                          r"child_process|fetch|import|Worker|WebAssembly|require|moduleLoadList|Deno)\b", text))


def sources(job):
    blob = base64.b64decode(job["archive"], validate=True)
    require(len(blob) <= 1 << 20)
    meta = job["plan"]
    files, names = {}, set()
    total = 0
    metadata = None
    py = meta["source"] == "pypi"
    root = meta["adapter"].get("module", "").split(".")[0]

    def read(name, size, loader):
        nonlocal total, metadata
        require(0 < len(name) < 220 and len(names) < 192 and 0 <= size <= MAX)
        require(all(p not in (".", "..") and re.fullmatch(r"[\w.+-]+", p, re.ASCII) for p in name.split("/")))
        require(name.casefold() not in names)
        names.add(name.casefold())
        total += size
        require(total <= MAX)
        require(not name.lower().endswith((".bin", ".node", ".so", ".exe", ".sh", ".dll", ".pyd", ".pyc",
                                           ".dylib", ".wasm", ".bat", ".pth", ".ps1", ".mjs")))
        content = loader()
        require(len(content) == size)
        if py and name.endswith(".dist-info/METADATA"):
            require(metadata is None)
            metadata = email.message_from_bytes(content)
        if not py and name == "package.json":
            metadata = json.loads(content)
        if py and name.endswith(".py"):
            text = content.decode()
            review_python(text, root)
            files[name] = text
        if not py and name.endswith((".js", ".cjs")):
            text = content.decode()
            review_js(text)
            files[name] = text

    if py:
        with zipfile.ZipFile(io.BytesIO(blob)) as archive:
            for item in archive.infolist():
                require(not stat.S_ISLNK(item.external_attr >> 16) and not item.flag_bits & 1)
                if item.is_dir():
                    continue
                read(item.filename, item.file_size, lambda: archive.read(item))
        require(metadata is not None and not metadata.get_all("Requires-Dist"))
        require(metadata["Version"] == meta["version"])
        require(re.sub("[-_.]+", "-", metadata["Name"].lower()) == re.sub("[-_.]+", "-", meta["id"]))
        require(root + ".py" in files or root + "/__init__.py" in files)
        entry = meta["adapter"]["module"]
    else:
        with tarfile.open(fileobj=io.BytesIO(blob), mode="r|gz") as archive:
            for item in archive:
                if item.isdir():
                    continue
                require(item.isfile() and not item.issparse() and item.name.startswith("package/"))
                read(item.name[8:], item.size, lambda: archive.extractfile(item).read(MAX + 1))
        require(metadata and metadata["name"] == meta["id"] and metadata["version"] == meta["version"])
        require(not any(metadata.get(k) for k in ("dependencies", "peerDependencies", "optionalDependencies",
                                                 "bundleDependencies", "bin", "gypfile")))
        require(not any(re.search("install|prepublish|prepare|prepack", k) for k in metadata.get("scripts", {})))
        entry = metadata.get("main", "index.js").removeprefix("./")
        require(entry in files)
    require(files)
    return {"entry": entry, "files": files, "inspected": len(names)}


if __name__ == "__main__":
    try:
        print(json.dumps(sources(json.load(sys.stdin)), ensure_ascii=False))
    except Exception:
        sys.exit("Source needs review")
