"""Offline regression for requests to the Runpod REST v2 control plane."""
from hashlib import sha256
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import json
import re
import sys

from jsonschema import Draft202012Validator, FormatChecker

REVISION = "8724599f240610fae001fb2ef851a7174041b84a"
SHA = "b08f86769ca23c1574e27dd2c33e222a07e4e535b65ea9f311c4956f62d7c177"
GET = {"account", "billing/balance", "billing/pods", "billing/serverless", "billing/network-volumes",
       "catalog/gpus", "pods", "pods/{id}", "serverless", "serverless/{id}", "serverless/{id}/workers", "network-volumes/{id}"}
EXPECTED = {("GET", "/v2/" + path) for path in GET} | {
    ("POST", "/v2/pods"), ("POST", "/v2/serverless"), ("POST", "/v2/pods/{id}/action"), ("DELETE", "/v2/pods/{id}")}


def check(ok):
    if not ok:
        raise ValueError()


def resolve(doc, obj):
    if "$ref" not in obj:
        return obj
    parts = obj["$ref"].split("/")
    check(parts[0] == "#")
    value = doc
    for key in parts[1:]:
        value = value[key]
    return value


def validate(doc, row):
    method, url, body = row["method"], urlsplit(row["url"]), row["body"]
    check(url.scheme == "https" and not url.fragment)
    check(url.scheme + "://" + url.netloc == doc["servers"][0]["url"])
    routes = []
    for verb, path in EXPECTED:
        match = re.fullmatch(path.replace("{id}", "(?P<id>[a-zA-Z0-9_-]+)"), url.path)
        if verb == method and match:
            routes.append((path, match.groupdict()))
    check(len(routes) == 1)
    route, identifiers = routes[0]
    definition = doc["paths"][route]
    operation = definition[method.lower()]
    check(operation.get("security", doc.get("security")) == [{"bearerAuth": []}])
    check(doc["components"]["securitySchemes"]["bearerAuth"]["scheme"] == "bearer")
    params = parse_qs(url.query, strict_parsing=True, keep_blank_values=True)
    checker = Draft202012Validator(doc, format_checker=FormatChecker())
    for item in definition.get("parameters", []) + operation.get("parameters", []):
        param = resolve(doc, item)
        key = param["name"]
        if param["in"] == "path":
            value = identifiers.pop(key)
        elif param["in"] == "query" and key in params:
            values = params.pop(key)
            check(len(values) == 1)
            value = values[0]
            kind = resolve(doc, param["schema"]).get("type")
            if kind == "integer":
                check(re.fullmatch("[0-9]+", value))
                value = int(value)
            elif kind == "array":
                check(param["style"] == "form" and param["explode"] is False)
                value = value.split(",")
        else:
            check(not param.get("required"))
            continue
        checker.evolve(schema=param["schema"]).validate(value)
    check(not params and not identifiers)
    if "requestBody" in operation:
        schema = resolve(doc, operation["requestBody"])["content"]["application/json"]["schema"]
        checker.evolve(schema=schema).validate(body)
    else:
        check(body is None)
    return method, route


def main():
    with Path(sys.argv[1]).open("rb") as source:
        data = source.read(2 << 20)
    check(sha256(data).hexdigest() == SHA)
    doc = json.loads(data)
    rows = json.load(sys.stdin)
    checked = {validate(doc, row) for row in rows}
    check(checked == EXPECTED)
    print(json.dumps(dict(openapi_revision=REVISION, sha256=SHA, request_samples=len(rows),
                          control_operations=len(checked))))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        raise SystemExit("Offline API schema check failed: " + type(error).__name__) from None
