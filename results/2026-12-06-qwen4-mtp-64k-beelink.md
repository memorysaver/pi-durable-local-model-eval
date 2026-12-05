# Qwen4 native MTP with about 64K of input on Beelink

This follow-up uses the original 256K resident Vulkan configuration with speculation off and with native MTP depth 1. The slot was configured for 262,144 tokens in both arms. Each task began with 65,197 rendered input tokens, including the same synthetic archive. The first run in each arm started in a fresh slot. The second run used a fresh Pi Durable conversation and workspace on the same server. The engine was llama.cpp `72a780e6`. Pi Durable was 1.5.0, with seed 42, temperature 0 and a 2,048-token maximum output per turn. [Prior comparison](2026-12-05-qwen4-mtp-beelink.md) · [64K measurements](2026-12-06-qwen4-mtp-64k-beelink.json)

| Speculation | Strict passes | Reused input tokens, first / repeat | TTFT, first / repeat | First write, first / repeat | Task wall, first / repeat | Native decode, first / repeat (tok/s) |
|---|---:|---:|---:|---:|---:|---:|
| Off | 2/2 | 0 / 65,065 | 284.75 s / 0.77 s | 288.10 s / 4.08 s | 299.62 s / 15.63 s | 21.55 / 21.59 |
| Depth 1 | 2/2 | 0 / 65,065 | 311.45 s / 0.83 s | 313.97 s / 3.17 s | 321.92 s / 11.62 s | 29.32 / 29.75 |

The same V5 fixture verifies four successful tool calls in order, two byte-exact files, and a code found at the start of the archive. TTFT measures the first streamed delta. Native decode combines generated tokens and generation time across the task's model requests.

| Speculation | Device VRAM peak | Linux MemAvailable minimum | Server SwapPss peak | First request native prefill | Accepted draft tokens |
|---|---:|---:|---:|---:|---:|
| Off | 20.48 GiB | 17.41 GiB | 0.00 MiB | 229.05 tok/s | — |
| Depth 1 | 21.77 GiB | 18.19 GiB | 0.00 MiB | 209.39 tok/s | 264/279 (94.6%) |

The servers ran sequentially in the order shown. The OS page cache and background host load were uncontrolled. Resource counters are sampled at five-second intervals. Use these pairs to compare the observed workflow stages. A larger interleaved trial would estimate variability.

Depth 1 reduced the repeated task from 15.63 s to 11.62 s, a 25.6% reduction. It reduced the repeated task’s first-write time from 4.08 s to 3.17 s. The fresh task rose from 299.62 s to 321.92 s, and observed device VRAM rose by 1.29 GiB. The first-request prefill was slower in the MTP arm. The pairs support a candidate for prefix reuse and retain the off profile as the reference for fresh long archives.

To reproduce the input, use `scripts/make-archive.py 64512` with the running model's tokenizer endpoint and use the resulting file as `PREFIX_FILE` for `TASK_VERSION=v5 CONTEXT_WINDOW=262144 npm run eval`. Use the same archive for both arms. Launch a new server for each arm with the published 256K profile and `--spec-type none` or `--spec-type draft-mtp --spec-draft-n-max 1`. [Launch script](../scripts/serve-qwen4-256k.sh) · [Benchmark runner](../README.md#run)
