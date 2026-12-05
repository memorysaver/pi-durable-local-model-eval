# Strata comparison and Beelink MTP experiment

Strata 0.2.26 added Qwen4-35B-A3B support. The RTX 5090 community report describes long generation on Strata with 128K configured, MTP enabled and thinking disabled. Q4 model weights gave 341–371 output tok/s at 25.4 GiB device VRAM. Q8 weights gave 281–288 tok/s at 30.9 GiB. A separate Q8 capacity check reported a 31.17 s first response with about 262,000 input tokens. Capacity and first response leave the completion of subsequent tool turns untested. [Strata release](https://github.com/Niko1221/Strata/releases/tag/v0.2.26) · [RTX 5090 report](https://ai-coding.wiselychen.com/qwen4-35b-a3b-local-agent-enterprise-reality/)

An independent RTX 5090 sweep used the same `UD-Q4_K_XL` weights for an engine change. Its agent workload rose from 275.7 to 346.8 output tok/s with MTP after a batched router change. Strata can allocate GPU expert slots and trade some device memory for host-resident KV or parked conversations. These policies can use host memory. Track Linux memory pressure separately when evaluating them on the 890M. [Same-card experiment](https://github.com/Niko1221/Strata/pull/7785) · [Strata memory modes](https://github.com/Niko1221/Strata/blob/main/docs/DETAILS.md#memory-modes)

| Dimension | RTX 5090 report | Beelink reference |
|---|---|---|
| Memory | 32 GB dedicated GDDR7 at 1,792 GB/s peak | 32 GiB reserved for Radeon 890M within 64 GiB DDR5-5600. Dual-channel peak is 89.6 GB/s, shared with the CPU. |
| Quantization | Q4 and Q8 refer to model weights | UD-IQ3_XXS main weights, IQ4_NL Engram, Q8_0 K/V. |
| Runtime | Strata's CUDA path and MTP | llama.cpp Vulkan, all model layers offloaded, one 256K slot, lazy NVMe Engram and prior baseline without MTP. |
| Unit of work | Long generation and a first-response capacity test | Two independent Pi Durable conversations per prompt. Exact tool sequence, successful calls, byte-exact files, and archive recall where applicable. |

The Beelink baseline finished the 674-token repeated task in 15.75 s, including its first successful write at 4.50 s. At 254,645 input tokens, initial TTFT was 1,833.49 s and repeated TTFT was 1.17 s after prefix reuse. The 32 GiB reservation governs placement capacity. The 890M and CPU share the same DDR5 channels. [NVIDIA architecture](https://images.nvidia.cn/aem-dam/Solutions/geforce/blackwell/nvidia-rtx-blackwell-gpu-architecture.pdf#page=15) · [AMD memory specification](https://www.amd.com/en/products/processors/laptop/ryzen/ai-300-series/amd-ryzen-ai-9-hx-370.html) · [Beelink benchmark](2026-12-04-qwen4-256k-beelink.md)

Strata lists the 890M (`gfx1150`, Strix Point) as a manual-build, unvalidated target. Its 890M report demonstrates Qwen3.8-Flash-Next. A separate Linux report demonstrates Qwen4 at 256K and MTP on the Radeon 8060S (`gfx1151`, Strix Halo). The host and engine paths differ. A Strata trial on the 890M needs its own 256K and multi-turn tool evidence. [HIP support table](https://github.com/Niko1221/Strata/blob/main/docs/AMD_HIP.md) · [890M report](https://github.com/Niko1221/Strata/issues/1217) · [Qwen4 Strix Halo report](https://github.com/Niko1221/Strata/pull/7774)

## Beelink experiment

llama.cpp can use Qwen4's embedded MTP head through `--spec-type draft-mtp`. The head drafts candidate tokens for verification. Measure acceptance against added GPU allocations and any prompt-processing overhead. Keep the proven 256K Vulkan profile and test `none`, draft depth 1 and draft depth 2 with the same model, Q8_0 K/V, batch 512, microbatch 128, and lazy Engram. Use the V5 short task and its approximately 32K archive variant, two runs each, on a single server at a time. Keep temperature 0, seed 42, and the existing thinking template. Record correctness, first successful write, wall time, TTFT, decode and prefill, VRAM and host memory. [Qwen4 llama.cpp integration](https://huggingface.co/blog/qwen4#llamacpp) · [V5 benchmark protocol](2026-12-04-qwen4-256k-beelink.md#test-matrix)

### December 5 results

[Machine-readable results](2026-12-05-qwen4-mtp-beelink.json)

The trials used llama.cpp `72a780e6`, Pi Durable 1.5.0 and the same UD-IQ3_XXS GGUF with the embedded draft head. Each arm started its own server in the order off, depth 1, depth 2. The prompt hashes matched across arms. All short repeats reused 540 of 674 input tokens. The 32K repeats reused 32,307 of 32,439 input tokens. A first archive request already shared 540 tokens with the preceding short workload. OS page cache and background load varied. Each row is one pair. Use a larger, interleaved trial to estimate percentiles and separate small differences between depths.

| Workload | Speculation | Strict passes | TTFT first / repeat | First write first / repeat | Task wall first / repeat | Native decode first / repeat |
|---|---|---:|---:|---:|---:|---:|
| 674 tokens | Off | 2/2 | 3.35 / 0.65 s | 7.36 / 4.20 s | 18.94 / 14.95 s | 22.07 / 24.15 tok/s |
| 674 tokens | Depth 1 | 2/2 | 3.12 / 0.83 s | 6.07 / 3.89 s | 14.27 / 11.30 s | 32.67 / 32.46 tok/s |
| 674 tokens | Depth 2 | 2/2 | 3.27 / 0.70 s | 6.32 / 3.34 s | 14.13 / 11.15 s | 31.60 / 32.50 tok/s |
| 32,439 tokens | Off | 2/2 | 130.07 / 0.71 s | 133.44 / 4.15 s | 143.57 / 14.53 s | 21.70 / 21.22 tok/s |
| 32,439 tokens | Depth 1 | 2/2 | 141.78 / 0.77 s | 144.19 / 2.89 s | 152.53 / 11.53 s | 30.28 / 29.75 tok/s |
| 32,439 tokens | Depth 2 | 2/2 | 142.54 / 0.75 s | 144.85 / 2.90 s | 153.05 / 12.12 s | 28.81 / 27.94 tok/s |

Native decode is the sum of generated tokens divided by the sum of native decode times across the five model requests of a task. TTFT is the first streamed delta. All strict passes check the ordered tools and two exact files. Archive passes also verify the code at the beginning of the input.

| Speculation | Device VRAM peak | Linux MemAvailable minimum | Server SwapPss peak | Native prefill on the first 32K request | Short / 32K drafts accepted |
|---|---:|---:|---:|---:|---:|
| Off | 20.38 GiB | 17.99 GiB | 0 MiB | 245.38 tok/s | — |
| Depth 1 | 21.69 GiB | 18.33 GiB | 0 MiB | 225.09 tok/s | 300/329 (91.2%) / 274/289 (94.8%) |
| Depth 2 | 21.72 GiB | 18.20 GiB | 0 MiB | 223.89 tok/s | 338/530 (63.8%) / 303/464 (65.3%) |

Memory counters were sampled every five seconds. The MTP model buffer grew by 464 MiB, and the server allocated 640 MiB of additional Vulkan attention and indexer cache for the draft context plus a compute buffer. The device peak rose by about 1.3 GiB. The small differences in Linux `MemAvailable` reflect host-wide activity across separate sessions. The experimental servers ran serially. The comparison includes only the six measured task pairs above.

### Operating decision

Retain the resident reference as the general-purpose profile. Use depth 1 as an opt-in candidate for short, cache-friendly duties. It cut short-task wall time by about 25% and the cached archive task by 21%, with an observed 1.31 GiB increase in peak VRAM. First-write time improved by 0.31 s in the repeated short task and 1.26 s in the repeated archive task. The small warm TTFT changes do not establish a startup benefit. Continue to use the existing shared-prefix policy to reduce first-request prefill.

The first 32K archive took about 9 s longer with either depth in this sequence. Depth 2 reached the first write sooner on the repeated short task, but its total-time advantage there was 0.15 s and it finished the repeated archive later than depth 1. These data support testing depth 1 first for predictable duties. Continue to evaluate cold large inputs on the established profile. This experiment allocated 256K and exercised 32K of actual input. The next deployment check is repeatability on real Omarchy workflows and tool continuation near capacity with MTP enabled.

To reproduce the depth 1 candidate, pass `--spec-type draft-mtp --spec-draft-n-max 1` to the published 256K launch script. The embedded head in the tested GGUF requires no separate draft file. Run `file-tools-v5` twice per workload and verify the server's draft acceptance, the first verified tool result, and the output checks. [256K launch script](../scripts/serve-qwen4-256k.sh) · [Pinned llama.cpp draft options](https://github.com/ggml-org/llama.cpp/blob/72a780e6a6b5e64aee96379f67765760003d7948/docs/speculative.md)
