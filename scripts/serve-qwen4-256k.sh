#!/usr/bin/env bash
set -euo pipefail
export CONTEXT=262144 GPU_LAYERS=all
exec "$(dirname "$0")/serve-qwen4.sh" \
  -fa on -ctk q8_0 -ctv q8_0 -b 512 -ub 128 \
  --cache-ram 0 --ctx-checkpoints 4 --metrics -lv 4 "$@"
