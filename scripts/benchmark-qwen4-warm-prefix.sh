#!/usr/bin/env bash
set -euo pipefail

: "${LLAMA_SERVER:?Set LLAMA_SERVER to the llama-server binary}"
: "${MODEL_FILE:?Set MODEL_FILE to the first model GGUF shard}"
: "${PLE_FILE:?Set PLE_FILE to the separate Engram GGUF}"
export PORT="${PORT:-18081}" MODEL="${MODEL_ALIAS:-qwen4-iq3-xxs}"
kv_type=${KV_TYPE:-q8_0}
checkpoint_min_step=${LLAMA_ARG_CHECKPOINT_MIN_SPACING_NT:-8192}
case "$kv_type" in q8_0|f16) ;; *) echo 'KV_TYPE must be q8_0 or f16.' >&2; exit 2 ;; esac
endpoint="http://127.0.0.1:$PORT"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"

if curl -sS --max-time 2 "$endpoint/health" >/dev/null 2>&1; then
  printf 'Port %s already has an HTTP server. Set PORT to an unused port.\n' "$PORT" >&2
  exit 1
fi

mkdir -p artifacts
run_dir=$(mktemp -d artifacts/qwen4-warm-prefix.XXXXXXXX)
chmod 700 "$run_dir"
mkdir "$run_dir/slots"
printf 'Logs: %s/%s\n' "$repo" "$run_dir"
scripts/serve-qwen4-256k.sh -ctk "$kv_type" -ctv "$kv_type" --slot-save-path "$run_dir/slots" > "$run_dir/server.log" 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true; wait "$server_pid" || true' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for attempt in {1..90}; do
  kill -0 "$server_pid"
  if curl -fsS --max-time 2 "$endpoint/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS --max-time 2 "$endpoint/health" >/dev/null

export BASE_URL="$endpoint/v1" CONTEXT_WINDOW=262144 TASK_VERSION=v5
export SEED=42 TEMPERATURE=0 MAX_TOKENS=2048 QUANTIZATION=UD-IQ3_XXS REQUEST_TIMEOUT_MS=600000
export SERVER_CONFIG="256K; all Vulkan layers; $kv_type K/V; b512 ub128; PLE mmap lazy=on; cache-ram 0; checkpoints 4; checkpoint min step $checkpoint_min_step"
unset QWEN_SAMPLING CAPTURE_FIRST_REQUEST
status=0
run_pair() {
  local label=$1
  local pair_status=0
  printf '%s start %s\n' "$(date -Is)" "$label"
  node src/eval.js > "$run_dir/$label.eval.log" 2>&1 || pair_status=$?
  printf '%s finish %s exit %d\n' "$(date -Is)" "$label" "$pair_status"
  if (( pair_status != 0 )); then status=$pair_status; fi
}

for label in short archive; do
  export PREFIX_FILE=
  if [[ "$label" == archive ]]; then
    export PREFIX_FILE="$run_dir/archive.txt"
    python scripts/make-archive.py 8192 "$PREFIX_FILE" --endpoint "$endpoint" > "$run_dir/archive.meta.json"
  fi
  first="$run_dir/$label.request.json"
  second="$run_dir/$label.other-request.json"
  curl -fsS --max-time 30 -X POST "$endpoint/slots/0?action=erase" >/dev/null
  CACHE_STATE='slot erased before the cold pair' CAPTURE_FIRST_REQUEST="$first" run_pair "$label-cold"
  python - "$first" "$second" <<'PY'
import json
import sys
from pathlib import Path

first, second = map(Path, sys.argv[1:])
request = json.loads(first.read_text(encoding="utf-8"))
message = next(message for message in reversed(request["messages"]) if message["role"] == "user")
archive, delimiter, _ = message["content"].partition("\n\nEnd of archive. Execute this task now:\n")
message["content"] = (archive + delimiter if delimiter else "") + "Inspect the newest report and summarize anomalies."
second.write_text(json.dumps(request), encoding="utf-8")
PY
  curl -fsS --max-time 30 -X POST "$endpoint/slots/0?action=erase" >/dev/null
  prefill="$run_dir/$label.prefill.json"
  python scripts/warm-llama-prefix.py "$first" "$second" --endpoint "$endpoint" --max-prefix 4096 > "$prefill"
  python - "$prefill" <<'PY'
import json
import sys
from pathlib import Path

prefill = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
if prefill["prefix_tokens"] == 0:
    raise SystemExit("The rendered requests have no shared tokens to prefill.")
PY
  CACHE_STATE='slot erased, then shared prefix prefilled with one-token ceiling' run_pair "$label-prewarmed"
done
exit "$status"
