#!/usr/bin/env bash
set -euo pipefail

: "${LLAMA_SERVER:?Set LLAMA_SERVER to the llama-server binary}"
: "${MODEL_FILE:?Set MODEL_FILE to the first model GGUF shard}"
: "${PLE_FILE:?Set PLE_FILE to the separate Engram GGUF}"
export PORT="${PORT:-18081}" MODEL="${MODEL_ALIAS:-qwen4-iq3-xxs}"
kv_type=${KV_TYPE:-q8_0}
ple_lazy=${PLE_LAZY_MODE:-on}
scope=${BENCHMARK_SCOPE:-all}
case "$kv_type" in q8_0|f16) ;; *) echo 'KV_TYPE must be q8_0 or f16.' >&2; exit 2 ;; esac
case "$ple_lazy" in on|off) ;; *) echo 'PLE_LAZY_MODE must be on or off.' >&2; exit 2 ;; esac
case "$scope" in all|quick|capacity) ;; *) echo 'BENCHMARK_SCOPE must be all, quick or capacity.' >&2; exit 2 ;; esac
endpoint="http://127.0.0.1:$PORT"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"

mkdir -p artifacts
run_dir=$(mktemp -d artifacts/qwen4-256k.XXXXXXXX)
printf 'Logs: %s/%s\n' "$repo" "$run_dir"
if curl -sS --max-time 2 "$endpoint/health" >/dev/null 2>&1; then
  printf 'Port %s already has an HTTP server. Set PORT to an unused port.\n' "$PORT" >&2
  exit 1
fi

scripts/serve-qwen4-256k.sh -ctk "$kv_type" -ctv "$kv_type" --lazy-mode "$ple_lazy" > "$run_dir/server.log" 2>&1 &
server_pid=$!
sampler_pid=
cleanup() {
  if [[ -n "$sampler_pid" ]]; then kill "$sampler_pid" 2>/dev/null || true; fi
  kill "$server_pid" 2>/dev/null || true
  wait "$server_pid" || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for attempt in {1..90}; do
  kill -0 "$server_pid"
  if curl -fsS --max-time 2 "$endpoint/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS --max-time 2 "$endpoint/health" >/dev/null
python scripts/sample-linux.py "$server_pid" > "$run_dir/resources.jsonl" &
sampler_pid=$!

export BASE_URL="$endpoint/v1" CONTEXT_WINDOW=262144 TASK_VERSION=v5
export SEED=42 TEMPERATURE=0 QUANTIZATION=UD-IQ3_XXS REQUEST_TIMEOUT_MS=10800000
export SERVER_CONFIG="256K; all Vulkan layers; $kv_type K/V; b512 ub128; PLE mmap lazy=$ple_lazy; cache-ram 0; checkpoints 4"
status=0
run_pair() {
  local label=$1
  local pair_status=0
  kill -0 "$server_pid"
  printf '%s start %s\n' "$(date -Is)" "$label"
  node src/eval.js > "$run_dir/$label.eval.log" 2>&1 || pair_status=$?
  printf '%s finish %s exit %d\n' "$(date -Is)" "$label" "$pair_status"
  if (( pair_status != 0 )); then status=$pair_status; fi
}
archive_targets=()
archive_cache_state='fresh server; OS cache unknown; new archive prefix'
if [[ "$scope" != capacity ]]; then
  CACHE_STATE='fresh server; OS cache unknown' PREFIX_FILE= run_pair short
  archive_targets+=(31744)
  archive_cache_state='server warm; new archive prefix'
fi
if [[ "$scope" != quick ]]; then
  # pi-ai leaves 4096 tokens of safety room in addition to the output budget.
  archive_targets+=(253952)
fi
for target in "${archive_targets[@]}"; do
  prefix="$run_dir/archive-$target.txt"
  python scripts/make-archive.py "$target" "$prefix" --endpoint "$endpoint" > "$prefix.json"
  CACHE_STATE="$archive_cache_state" PREFIX_FILE="$prefix" run_pair "$target"
done
exit "$status"
