# pi-durable local model eval

A repeatable, two-run smoke test of a local model as an agent using **pi-durable's built-in `read`, `write`, and `bash`** tools. Each run gets a fresh directory and conversation; both run sequentially against the same server process. The first run's prior cache state is recorded as unknown unless explicitly described; the second is only potentially warm, not guaranteed warm.

The [Qwen4 local inference research report](docs/qwen4-local-inference-research.md) connects the Beelink GPU, 256K, warm-up and MTP results to local agent work. It also compares the evidence for Strata, DFlash2, Looped Qwen4 and HiDraft.

## Run

Install Node.js 24+ and `npm ci`. Start an OpenAI-compatible local inference server with tool calling enabled. Then:

```sh
MODEL=your-model-id BASE_URL=http://127.0.0.1:8080/v1 \
  QUANTIZATION=UD-IQ3_XXS SERVER_CONFIG='llama.cpp; Vulkan; context=8192' \
  npm run eval
```

`MODEL` must match the server model ID. Optional `CONTEXT_WINDOW`, `MAX_TOKENS`, `CACHE_STATE`, and `LOCAL_API_KEY` configure the adapter. Remote endpoints require `ALLOW_REMOTE=1`; this is intended for trusted local servers.

The fixed task writes and reads a CSV, uses bash to compute sorted totals, then reads the result. Each run passes only if the harness completes, all three tools were invoked, and both files match the expected contents. This is a functional smoke test, not a coding benchmark. A separate directory and conversation prevent a previous output being reused; model and operating-system caches may still be warm. Shell tools are not a security sandbox; only run against a trusted model/server in a safe environment.

Each model request records client-side TTFT from provider dispatch to its first text, reasoning or tool-call delta, request duration, server-reported token usage if available, and estimated decode TPS = output tokens / (duration − TTFT). This estimate includes streaming/network overhead and may include the first token; it is not server-native decode speed. Null means unavailable. Prefill speed is not inferred from TTFT. A run also measures elapsed time from agent submission until the first committed successful tool result. Its wall time includes all model turns and tools. Run 1 versus run 2 is a cache/warmth observation, not a controlled cold-start experiment. For comparable results record server version, settings, quantization, hardware, model identifier, load and cache state.

Results are JSON files in `results/` and ignored by default; inspect for private data before explicitly adding. The evaluator itself does not launch or unload the model. There is no fabricated result when a model cannot be loaded.

For the architecture-based optimization hypotheses and controlled experiment plan for Qwen4 on Radeon 890M, see [docs/qwen4-uma-agent-optimization.md](docs/qwen4-uma-agent-optimization.md). `scripts/serve-qwen4.sh` provides an explicit, configurable starting configuration; its eight GPU layers are a provisional baseline, not a proven optimum.

The validated Beelink 256K baseline is launched by `scripts/serve-qwen4-256k.sh` with the same `LLAMA_SERVER`, `MODEL_FILE`, and `PLE_FILE` variables as `scripts/serve-qwen4.sh`. It uses Q8_0 K/V, lazy Engram reads and full Vulkan placement within the 32 GiB GPU carveout. Both capacity rounds completed the file task after starting with 254,645 prompt tokens. [256K benchmark matrix and results](results/2026-12-04-qwen4-256k-beelink.md)

Set `CONTEXT_WINDOW=262144` on the evaluator as well. `TASK_VERSION=v3` gives the original four file operations and exact bytes as JSON, including the final LF. Earlier versions remain available for comparison. `SEED=42 TEMPERATURE=0` pins sampling on compatible servers. To verify actual context occupancy, run `python scripts/make-archive.py 253952 artifacts/archive-248k.txt` against the running local server and set `PREFIX_FILE=artifacts/archive-248k.txt REQUEST_TIMEOUT_MS=10800000` for the two-run evaluation. The archive is synthetic and the final reply must recover a code from its first line. Verify the formatted prompt length in the serving engine's log and `request_max_tokens` in the evaluator result. Pi AI 1.5.0 reserves 4,096 tokens when calculating output capacity from the previous response's token usage. Allow room for that margin, the configured output budget and the tool transcript.

For the Qwen XML tool syntax, `TASK_VERSION=v4` explicitly asks to preserve the final LF before the closing tag. `TASK_VERSION=v5` assigns LF verification and conditional repair to the Bash step before aggregation. Both preserve the four tool calls and exact final byte checks. In v3 and v4 the initial write argument must also have the exact bytes.

On the Radeon 890M host, `scripts/benchmark-qwen4-256k.sh` launches a dedicated server and runs the three V5 pairs in sequence: short, approximately 32K, and near 256K. Set `LLAMA_SERVER`, `MODEL_FILE` and `PLE_FILE` first. The script saves server timing and resource samples in the printed artifact directory and the evaluator writes its usual JSON files in `results/`. Use an unused local `PORT` and keep the job alive through the long prefill. The server stops when the script exits.

Set `KV_TYPE=f16` to compare cache precision, or `PLE_LAZY_MODE=off` to compare loading PLE pages at startup. Defaults are Q8_0 and lazy reading. `BENCHMARK_SCOPE=quick` runs the short and approximately 32K pairs, and `BENCHMARK_SCOPE=capacity` runs the near-256K pair. Keep other settings and host load comparable when changing one option.

On this Linux host, resource logs measure process I/O and the AMDGPU driver counters. When the sampler receives `PLE_FILE`, it also records the Engram file mapping's resident and proportional memory every 30 seconds as `ple_mapping_kib`. Those file-backed pages can overlap with the kernel cache reported by `fincore`.

Run `bash scripts/benchmark-qwen4-warm-prefix.sh` with the same model paths and an unused local port to compare cold and explicitly prefilled slots. It repeats the exact short task and the same task with an 8K synthetic archive on one dedicated server. Compare the first run of each pair for TTFT, first successful tool, completion time and cached tokens. Its local artifact directory also records the separate prefill cost.

For a controlled checkpoint-spacing comparison, repeat the warm-prefix benchmark with `LLAMA_ARG_CHECKPOINT_MIN_SPACING_NT=1024`. The default spacing is 8,192 tokens in the pinned server build. For a recurring partial-prefill workload, compare the second task's reused tokens and total time before selecting a different spacing. The launcher accepts `--checkpoint-min-step 1024` for the tested archive pattern.

Use `QWEN_SAMPLING=thinking-high`, `thinking-low`, or `non-thinking` to send the [Qwen model card's sampling settings](https://huggingface.co/Qwen/Qwen4-35B-A3B#api-usage) to a compatible llama.cpp server. Omit `TEMPERATURE` to use the preset value. The original reproducible benchmark uses greedy sampling and the model's default thinking mode. All these runs use a 2,048-token output cap per turn unless `MAX_TOKENS` is set.

Use `python scripts/summarize-llama.py artifacts/<run>/server.log results/<first>.json results/<second>.json` to pair native llama.cpp prefill and decode timing with pi-durable TTFT. Supply finished result files in execution order, starting at the first request in that server log. The summarizer checks reported input and cache tokens against the engine's prompt count.

For a single machine running a recurring pi-durable task, see the [local duty guide](docs/beelink-agent-duty.md). It covers prefill versus decode, warm prefix reuse, serial jobs and recoverable task state.

The [Beelink maintenance pilot](docs/beelink-maintenance-plan.md) specifies the first scheduled tasks, local reporting scope and acceptance checks.

## MTP on the Beelink

The 256K Vulkan trial compared speculation off with Qwen4 MTP depths 1 and 2. Depth 1 reduced the repeated short task from 14.95 s to 11.30 s. The new 32K archive took 152.53 s with depth 1 and 143.57 s with speculation off. All twelve synthetic tasks passed. [Strata comparison and Beelink report](results/2026-12-05-qwen4-mtp-beelink.md) · [Machine-readable measurements](results/2026-12-05-qwen4-mtp-beelink.json)

The follow-up uses 65,197 input tokens and the same 256K allocation. [64K comparison and reproduction](results/2026-12-06-qwen4-mtp-64k-beelink.md) · [64K measurements](results/2026-12-06-qwen4-mtp-64k-beelink.json)

## Potential applications

A resident local model can draft an operational summary or choose the next step when a small amount of new evidence arrives. In the repeated 674-token file task, the resident profile reached the first successful write in 4.50 seconds and finished in 15.75 seconds. Explicitly prefilling 543 shared tokens took 2.51 seconds and reduced time to the first successful write from 7.55 to 4.96 seconds. The prefill saves interactive wait when it happens before the request. A new near-capacity prompt took about 31 minutes, so queue large cold inputs outside the latency budget for routine alerts. [Measured results](results/2026-12-04-qwen4-256k-beelink.md)

| DevOps workflow | Cadence and one unit of completed work | Initial pilot objective |
|---|---|---|
| Disk or service alert triage | Sample every 5 minutes or on an event. Save one evidence-based summary per distinct alert. | Steady-state p95 within 30 seconds from intake to saved triage. Track detection delay separately. |
| Scheduled operations reporting | Produce one daily report from backup, test, or deployment records. | At least 95% of reports ready within 2 minutes of their scheduled start. |
| CI failure handoff | Create one scoped handoff per distinct failure, with the failed check, evidence, and acceptance criteria. | Steady-state p95 within 90 seconds from intake to a validated handoff. Track time to a verified patch separately. |

Let rules collect samples and evaluate known thresholds. Use the local coordinator to classify unfamiliar failures and prepare a short evidence packet. A coding agent can work in an isolated checkout while the coordinator records the job and worker IDs. Verify any patch using the original failed check and the relevant regression tests. Compute queue time, execution time, and verification time separately. These pilot objectives and the cross-agent handoff still need validation. The published measurements cover local tools and prefix reuse.

Replay the same workload with fixed rules, one local worker, and a local coordinator plus one coding worker. Measure p50 and p95 time to a correct result, validated units per elapsed hour, operator review minutes, and false or unnecessary escalations. Include queueing and retries in elapsed time. Correctness includes retaining the known alerts and producing one verified output per job.

Run a separate burst drill with ten arrivals in a minute. As a planning example, ten serial jobs taking 15.75 seconds each require about 2 minutes and 38 seconds of worker time before queue overhead or retries. Try a 5-minute drain target and report the observed result. Replay duplicate events and restart the coordinator after dispatch. Use stable event IDs and reconcile worker status on restart, aiming for zero duplicate dispatches.

## License

Repository code, documentation, and synthetic benchmark results are available under the [MIT License](LICENSE).
