#!/usr/bin/env python3
"""Prefill tokens shared by two rendered text-only chat requests."""

import argparse
import itertools
import json
import urllib.parse
import urllib.request
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request_a", type=Path)
    parser.add_argument("request_b", type=Path)
    parser.add_argument("--endpoint", default="http://127.0.0.1:18081")
    parser.add_argument("--max-prefix", type=int, default=2048)
    parser.add_argument("--dry-run", action="store_true", help="Render and count without modifying a slot")
    args = parser.parse_args()
    endpoint = args.endpoint.rstrip("/")
    if urllib.parse.urlsplit(endpoint).hostname not in {"127.0.0.1", "::1", "localhost"}:
        parser.error("Use a loopback llama-server endpoint.")
    if args.max_prefix < 1:
        parser.error("--max-prefix must be positive.")

    def call(path, body=None):
        request = urllib.request.Request(
            endpoint + path,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=3600 if path == "/completion" else 15) as response:
            return json.load(response)

    def tokens(path):
        request = json.loads(path.read_text(encoding="utf-8"))
        for message in request["messages"]:
            content = message.get("content")
            if isinstance(content, list) and any(part.get("type") != "text" for part in content):
                parser.error("Only text chat requests are supported.")
        prompt = call("/apply-template", request)["prompt"]
        return call("/tokenize", {"content": prompt, "add_special": True, "parse_special": True})["tokens"]

    first, second = (tokens(path) for path in (args.request_a, args.request_b))
    matched = [a for a, b in itertools.takewhile(lambda pair: pair[0] == pair[1], zip(first, second))]
    prefix = matched[:args.max_prefix]
    summary = {"shared_tokens": len(matched), "prefix_tokens": len(prefix), "dry_run": args.dry_run}
    if not args.dry_run and prefix:
        slots = call("/slots")
        if len(slots) != 1 or slots[0].get("is_processing") is not False:
            parser.error("Prefill requires an idle single-slot server.")
        if len(prefix) >= slots[0]["n_ctx"]:
            parser.error("Prefix would fill the entire context.")
        # This llama.cpp build samples once even when n_predict is zero.
        # Request one token explicitly and discard it with the response content.
        result = call("/completion", {
            "prompt": prefix,
            "n_predict": 1,
            "cache_prompt": True,
            "temperature": 0,
            "id_slot": slots[0]["id"],
        })
        generated = result.get("tokens_predicted")
        if generated not in (0, 1):
            raise SystemExit("Server did not confirm a single-token generation limit.")
        summary["tokens_predicted"] = generated
        summary["timings"] = result["timings"]
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
