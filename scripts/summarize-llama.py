#!/usr/bin/env python3
"""Match sequential pi-durable requests with llama-server timing lines."""

import argparse
import json
import re
from pathlib import Path


PROMPT = re.compile(
    r"\btask (\d+) \| new prompt, n_ctx_slot = (\d+),.*\btask\.n_tokens = (\d+)"
)
TIMING = re.compile(
    r"\btask (\d+) \|\s*(prompt )?eval time =\s*([\d.]+) ms /\s*(\d+) tokens"
    r"\s*\(.*?,\s*([\d.]+) tokens per second\)"
)


def server_requests(log):
    tasks = {}
    with log.open(encoding="utf-8") as stream:
        for line in stream:
            if match := PROMPT.search(line):
                task, capacity, prompt = map(int, match.groups())
                if task in tasks:
                    raise ValueError(f"Duplicate server task ID {task}. Use a single server log.")
                tasks[task] = {"task": task, "context_window": capacity, "prompt_tokens": prompt}
            elif match := TIMING.search(line):
                task, prompt_phase, ms, tokens, tps = match.groups()
                if (task := int(task)) in tasks:
                    phase = "prefill" if prompt_phase else "decode"
                    tasks[task][phase] = {"ms": float(ms), "tokens": int(tokens), "tps": float(tps)}
    return iter(tasks.values())


def match_reports(paths, tasks):
    for path in paths:
        report = json.loads(path.read_text(encoding="utf-8"))
        runs = []
        for run in report["runs"]:
            requests = []
            for request in run["requests"]:
                native = next(tasks, None)
                if native is None:
                    raise ValueError(f"{path}: missing a server request in run {run['run']}.")
                prefill = native.get("prefill")
                expected_prompt = request["input_tokens"] + request["cache_read_tokens"]
                if (
                    prefill is None
                    or expected_prompt != native["prompt_tokens"]
                    or request["input_tokens"] != prefill["tokens"]
                    or report["settings"]["context_window"] != native["context_window"]
                ):
                    raise ValueError(f"{path}: server task {native['task']} does not match input usage.")
                requests.append({
                    **native,
                    "ttft_ms": request["ttft_ms"],
                    "cache_read_tokens": request["cache_read_tokens"],
                })
            runs.append({
                "run": run["run"],
                "pass": run["pass"],
                "checks": run["checks"],
                "wall_ms": run["wall_ms"],
                "requests": requests,
            })
        yield {"result": path.name, "timestamp": report["timestamp"], "runs": runs}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("server_log", type=Path)
    parser.add_argument("reports", type=Path, nargs="+", help="Finished result files in execution order")
    args = parser.parse_args()
    try:
        matched = list(match_reports(args.reports, server_requests(args.server_log)))
    except (KeyError, TypeError, ValueError) as error:
        parser.error(f"Cannot match reports to server log: {error}")
    print(json.dumps(matched, indent=2))


if __name__ == "__main__":
    main()
