#!/usr/bin/env python3
"""Sample Beelink/AMDGPU counters while a benchmark is running."""

import argparse
import json
import os
import re
import time
from pathlib import Path


def fields(path, names):
    return {
        parts[0].rstrip(":"): int(parts[1])
        for line in path.read_text().splitlines()
        if (parts := line.split()) and parts[0].rstrip(":") in names
    }


def mapped_file_fields(path, filename):
    names = {"Size", "Rss", "Pss", "SwapPss"}
    totals = dict.fromkeys(sorted(names), 0)
    mapped = False
    with path.open() as smaps:
        for line in smaps:
            if re.match(r"^[0-9a-f]+-[0-9a-f]+ ", line):
                parts = line.rstrip("\n").split(maxsplit=5)
                mapped = len(parts) == 6 and parts[5] == filename
            elif mapped:
                name, _, value = line.partition(":")
                if name in names:
                    totals[name] += int(value.split()[0])
    return totals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pid", type=int)
    parser.add_argument("--device", type=Path, default=Path("/sys/class/drm/card0/device"))
    parser.add_argument("--ple-file", type=Path, default=os.environ.get("PLE_FILE"))
    args = parser.parse_args()
    process = Path("/proc") / str(args.pid)
    ple_file = str(args.ple_file.resolve()) if args.ple_file else None
    last_ple_sample = float("-inf")
    while process.exists():
        try:
            sample = {
                "unix_seconds": time.time(),
                "system_kib": fields(Path("/proc/meminfo"), {"MemAvailable", "SwapTotal", "SwapFree"}),
                "vmstat_pages": fields(Path("/proc/vmstat"), {"pswpin", "pswpout", "pgmajfault"}),
                "server_io_bytes": fields(process / "io", {"read_bytes"}),
                "server_kib": fields(process / "smaps_rollup", {"Pss", "Pss_Anon", "Pss_File", "SwapPss"}),
                "gpu_vram_bytes": int((args.device / "mem_info_vram_used").read_text()),
                "gpu_gtt_bytes": int((args.device / "mem_info_gtt_used").read_text()),
                "gpu_busy_percent": int((args.device / "gpu_busy_percent").read_text()),
            }
            sample_clock = time.monotonic()
            if ple_file and sample_clock - last_ple_sample >= 30:
                sample["ple_mapping_kib"] = mapped_file_fields(process / "smaps", ple_file)
                last_ple_sample = sample_clock
        except (FileNotFoundError, ProcessLookupError):
            if not process.exists():
                return
            raise
        print(json.dumps(sample), flush=True)
        time.sleep(5)


if __name__ == "__main__":
    main()
