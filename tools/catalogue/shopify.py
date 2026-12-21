"""Thin wrapper around `shopify store execute` for the catalogue tool."""
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

STORE = "unika-nz.myshopify.com"
SNAPSHOT_DIR = Path(__file__).parent / "snapshots"


class ShopifyError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.errors = errors or []


def _last_json(stdout, stderr=""):
    """The CLI prints progress objects first; the result is the last JSON object."""
    last = None
    for line in stdout.splitlines():
        line = line.strip()
        if line.startswith("{"):
            try:
                last = json.loads(line)
            except json.JSONDecodeError:
                continue
    if last is None:
        try:
            last = json.loads(stdout)
        except json.JSONDecodeError:
            raise ShopifyError(f"No JSON in CLI output: {stdout[:200]!r}; stderr: {stderr.strip()}")
    return last


def _user_errors(node):
    found = []
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "userErrors" and value:
                found.extend(value)
            else:
                found.extend(_user_errors(value))
    elif isinstance(node, list):
        for item in node:
            found.extend(_user_errors(item))
    return found


def gql(query, variables=None, *, mutation=False):
    argv = ["shopify", "store", "execute", "--store", STORE, "--json"]
    if mutation:
        argv.append("--allow-mutations")
    argv += ["--query", query]
    if variables is not None:
        argv += ["--variables", json.dumps(variables)]
    try:
        proc = subprocess.run(argv, capture_output=True, text=True)
    except FileNotFoundError:
        raise ShopifyError("shopify CLI not found on PATH")
    stderr = proc.stderr or ""
    result = _last_json(proc.stdout or "", stderr)
    if "error" in result:
        err = result["error"]
        msg = err.get("tryMessage") or err.get("message") or str(err) if isinstance(err, dict) else str(err)
        raise ShopifyError(msg, [err])
    if proc.returncode != 0:
        raise ShopifyError(f"shopify CLI exited {proc.returncode}: {stderr.strip()}")
    data = result.get("data", {})
    errors = _user_errors(data)
    if errors:
        raise ShopifyError("; ".join(e.get("message", str(e)) for e in errors), errors)
    return data


def snapshot_name(command, now=None):
    """`<UTC timestamp>-<command>`, so snapshots sort by time."""
    now = now or datetime.now(timezone.utc)
    return f"{now.astimezone(timezone.utc):%Y%m%dT%H%M%SZ}-{command}"


def snapshot(name, payload):
    SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
    path = SNAPSHOT_DIR / (re.sub(r"[^A-Za-z0-9_.-]", "_", name) + ".json")
    path.write_text(json.dumps(payload, indent=2, sort_keys=True))
    return path


if __name__ == "__main__":
    print(gql("{ shop { name } }")["shop"]["name"])
