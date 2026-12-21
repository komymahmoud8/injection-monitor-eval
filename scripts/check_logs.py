"""Scan log files for credentials before they are committed. Prints file names only, never values.

Checks every file under the given folder (and every member of .eval zip files) for:
- the exact values of ANTHROPIC_API_KEY, OPENAI_API_KEY, HOMELAB_API_KEY, HOMELAB_BASE_URL
  and the base URL's host name, read from the environment or .env;
- generic key shapes (sk-..., Bearer tokens, 64-hex tokens) and Tailscale-looking hosts
  (*.ts.net names and addresses in the 100.64/10 range).

Usage: uv run python scripts/check_logs.py [PATH ...]   (default: logs)
"""

import os
import re
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlparse

import inspect_ai._util.zipfile  # noqa: F401  adds zstd to zipfile on Python < 3.14 (.eval logs use it)

from dotenv import load_dotenv

load_dotenv(Path(__file__).parents[1] / ".env")

secrets = {name: os.environ.get(name, "") for name in
           ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "HOMELAB_API_KEY", "HOMELAB_BASE_URL"]}
host = urlparse(secrets["HOMELAB_BASE_URL"]).hostname or ""
if host:
    secrets["HOMELAB_BASE_URL host"] = host
secrets = {k: v.encode() for k, v in secrets.items() if len(v) >= 6}

PATTERNS = {
    # not preceded by a base64 character, so random text inside encrypted reasoning blobs doesn't match
    "sk- key shape": re.compile(rb"(?<![A-Za-z0-9+/_-])sk-[A-Za-z0-9_-]{20,}"),
    "Bearer token": re.compile(rb"Bearer [A-Za-z0-9._-]{16,}"),
    "ts.net host": re.compile(rb"[a-z0-9-]+\.[a-z0-9-]+\.ts\.net"),
    "tailnet IP": re.compile(rb"\b100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b"),
    "64-hex token": re.compile(rb"(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])"),
}


def blobs(path: Path):
    if path.suffix == ".eval":
        with zipfile.ZipFile(path) as z:
            for member in z.namelist():
                yield f"{path}:{member}", z.read(member)
    else:
        yield str(path), path.read_bytes()


def main() -> None:
    roots = [Path(p) for p in sys.argv[1:]] or [Path("logs")]
    print(f"checking {', '.join(map(str, roots))} for: {', '.join(secrets)} (values from env) and {', '.join(PATTERNS)}")
    hits = 0
    paths = [p for root in roots for p in ([root] if root.is_file() else root.rglob("*")) if p.is_file()]
    for path in sorted(paths):
        for where, data in blobs(path):
            for name, value in secrets.items():
                if value in data:
                    print(f"FOUND {name} in {where}")
                    hits += 1
            for name, pattern in PATTERNS.items():
                if pattern.search(data):
                    print(f"FOUND {name} in {where}")
                    hits += 1
    print("clean" if hits == 0 else f"{hits} finding(s)")
    sys.exit(1 if hits else 0)


if __name__ == "__main__":
    main()
