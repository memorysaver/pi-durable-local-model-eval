#!/usr/bin/env bash
set -euo pipefail
# Set paths explicitly to avoid downloading or silently changing the model.
: "${LLAMA_SERVER:?Set LLAMA_SERVER to llama-server binary}"
: "${MODEL_FILE:?Set MODEL_FILE to Qwen4 GGUF shard 1}"
: "${PLE_FILE:?Set PLE_FILE to Qwen4 PLE GGUF}"
exec "$LLAMA_SERVER" -m "$MODEL_FILE" --ple "$PLE_FILE" --alias "${MODEL_ALIAS:-qwen4-iq3-xxs}" \
  --host 127.0.0.1 --port "${PORT:-18081}" -c "${CONTEXT:-8192}" -np 1 \
  -ngl "${GPU_LAYERS:-8}" --fit off --load-mode mmap --lazy-mode on \
  -ot per_layer_token_embd=CPU --jinja "$@"
