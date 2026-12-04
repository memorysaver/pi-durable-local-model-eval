#!/usr/bin/env python3
"""Generate synthetic text for a long-context pi-durable trial."""

import argparse
import hashlib
import json
import urllib.request
from pathlib import Path


def token_count(endpoint, content):
    request = urllib.request.Request(
        endpoint.rstrip("/") + "/tokenize",
        data=json.dumps({"content": content, "add_special": False}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        return len(json.load(response)["tokens"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tokens", type=int, help="approximate token target, excluding chat framing")
    parser.add_argument("output", type=Path)
    parser.add_argument("--endpoint", default="http://127.0.0.1:18081")
    args = parser.parse_args()
    if args.tokens < 1024:
        parser.error("Use at least 1,024 tokens.")
    code = hashlib.sha256(f"archive-v1:{args.tokens}".encode()).hexdigest()[:12].upper()
    records = [f"Archive verification code: {code}\n"]
    for i in range(args.tokens // 10):
        digest = hashlib.sha256(f"record:{i}".encode()).hexdigest()
        records.append(
            f"Record {i:06d}: reference {digest[:16]}, sample {int(digest[16:22], 16)}, "
            f"inspection {digest[22:30]}. This entry is an archived inventory observation.\n"
        )
    low, high = 1, len(records)
    while high - low > 1:
        middle = (low + high) // 2
        if token_count(args.endpoint, "".join(records[:middle])) <= args.tokens:
            low = middle
        else:
            high = middle
    content = "".join(records[:low])
    count = token_count(args.endpoint, content)
    args.output.write_text(content, encoding="utf-8")
    print(json.dumps({"tokens": count, "sha256": hashlib.sha256(content.encode()).hexdigest()}))


if __name__ == "__main__":
    main()
