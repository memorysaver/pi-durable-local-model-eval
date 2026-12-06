# Qwen4 inference for a single-host Pi Durable agent

Research report · December 6, 2026

## Decision

Keep the resident **256K llama.cpp Vulkan profile with Q8_0 K/V and lazy NVMe Engram** as the general-purpose reference on Radeon 890M. Prewarm the stable instruction and tool prefix when the next task is predictable and the slot is idle. Keep routine health, security and reboot work on small prompts. A 256K allocation gives longer jobs room while their actual input determines most initial prefill cost. Native MTP depth 1 is the measured candidate for short or repeated work. At 65,197 input tokens it reduced cached task time by 25.6% and increased fresh task time by 7.4%, with 1.29 GiB more peak device VRAM. [256K baseline][baseline] · [MTP through 64K][mtp64]

Treat DFlash2 as the next end-to-end speed experiment, the Titus Loop as a potential quality option for difficult read-only diagnosis, and HiDraft as a longer-term decoder experiment once an AMD far-page path is usable. The community results use different GPUs, formats and workload definitions. The deployment decision depends on the 890M's time to a verified result, its memory pressure, and durable tool behavior. [Experiment sequence](#validation-and-promotion)

## Scope and measurement

The deployment scenario is one Beelink running a local agent alongside a Linux desktop. Example workloads include collecting host evidence, triaging health or defensive security events, and resuming scheduled maintenance after a restart. The measurements here use synthetic tasks. The public [maintenance pilot](beelink-maintenance-plan.md) specifies how to measure those operational workflows separately.

The V5 benchmark is a fixed synthetic file task. It requires `write`, `read`, `bash`, `read` in order, two byte-exact files, and for long prompts the code placed at the start of the archive. A successful run usually spans five model requests. A pair uses fresh Pi Durable conversations and workspaces against the same server. The second request may reuse engine state from the first task. The harness uses Pi Durable 1.5.0 for these measured runs. Temperature, seed, model and prompt are fixed within each comparison. [Benchmark definition and input framing][baseline] · [Per-run data at 64K][mtp64-json]

| Measurement | What it answers |
|---|---|
| Readiness and idle prefill | How long before the server can accept work, and how much work was moved ahead of event intake? |
| TTFT | How long from provider dispatch until the first streamed text, thought, or tool delta? |
| First successful tool | How long until the model finishes tool arguments, the tool executes, and its successful result is recorded? |
| Native prefill and decode | How fast are new input tokens processed, and how fast does the engine generate after prefill? |
| Verified task wall time | How long until all tool turns and final checks finish? Report failure, extra turns and timeouts alongside successful runs. |
| Operating cost | Track device VRAM, GTT, Linux `MemAvailable`, model-process PSS and `SwapPss`, SSD I/O, queue delay and idle overhead. |

Two rounds show feasibility and a reuse effect. Production latency and reliability need enough independent observations to estimate percentiles and failure rates. Comparisons also need an explicit cache history. Distinguish model process launch, OS page cache, a resident model with a fresh slot, and a resident slot with a matching token prefix. [Benchmark protocol][baseline] · [Reuse trial][mtp64]

## Why Qwen4 fits this machine

Qwen4-35B-A3B uses a mixture of experts and 40 trunk layers, with 30 Gated DeltaNet layers and 10 Qwen Sparse Attention layers. A small fraction of experts runs for each token while routing can access the full model. Gated DeltaNet carries recurrent state across the sequence. Qwen Sparse Attention keeps attention K/V and a selection index. The auxiliary Engram table provides n-gram embeddings, and a separate MTP layer proposes future tokens. These components have distinct placement and memory costs. A high native context limit describes the model architecture. The serving engine and the Pi AI output budget determine usable task capacity. [Qwen4 model card](https://huggingface.co/Qwen/Qwen4-35B-A3B#model-overview) · [Measured placement][baseline]

| Component | Reference choice and evidence |
|---|---|
| Physical memory | 64 GiB dual-channel DDR5-5600, 32 GiB reserved for the iGPU, and 30.98 GiB visible to Linux. Both share DRAM bandwidth. GTT can borrow from Linux's available memory. |
| Model and runtime | UD-IQ3_XXS main weights, IQ4_NL Engram, llama.cpp `72a780e6`, Vulkan with full offload, Flash Attention, batch 512 and microbatch 128. The 42/42 offload count is the loader's count. |
| Resident slot and checkpoints | 262,144 tokens, one slot, Q8_0 K/V, four recurrent checkpoints, default minimum spacing 8,192, and the separate host-RAM prompt cache disabled. The active slot can still reuse a matching prefix. |
| Vulkan allocation | The startup report showed 15,669.92 MiB for weights, 3,400 MiB for attention and indexer caches, about 63 MiB for recurrent state, and a 198.42 MiB compute buffer. Near-capacity Q8_0 peak device use was 20.95 GiB including other GPU users. Active GPU samples reached 95–100% in the placement experiment. |
| Engram placement | Lazy mmap leaves the Engram file on NVMe and faults in pages on demand. A 10.73 GiB mapping had sampled proportional residence of 403 MiB and subsequently 72 MiB in one Q8_0 trial. The F16 eager comparison reached 6.92 GiB Engram PSS and took about 20.34 s to listen, versus 6.38 s on the earlier lazy server. OS cache and background load varied. |

The source readings show file-backed residency, device allocations, and host/GTT accounting. Some counters cover the same physical pages. Use their trends and minimum available memory when deciding whether an optimization preserves capacity for Linux. The measured full Vulkan path also enabled fused sparse-attention top-k. The interrupted partial-offload probe used a different microbatch. A matched probe would quantify the speedup attributable to placement alone. [Baseline memory evidence][baseline] · [Linux AMDGPU memory accounting](https://docs.kernel.org/gpu/amdgpu/driver-misc.html)

## What local measurements establish

### Long-context cost and usable capacity

| Archive input | Profile | TTFT first / repeated | Complete task first / repeated | Strict passes |
|---|---|---:|---:|---:|
| 32,439 tokens | Q8_0 baseline, December 4 | 163.19 / 1.06 s | 182.48 / 19.23 s | 2/2 |
| 254,645 tokens | Q8_0 baseline | 1,833.49 / 1.17 s | 1,860.41 / 20.83 s | 2/2 |
| 254,645 tokens | F16 cache candidate | 1,647.03 / 1.22 s | 1,668.43 / 23.80 s | 2/2 |
| 258,698 tokens | Q8_0, capacity edge | 1,860.39 / 1.23 s | Stopped after the first write and clipped follow-up | 0/2 |

At 254,645 tokens the Q8_0 first request processed 254,105 new tokens at 138.60 tok/s. Its repeat reused 254,513 tokens and processed 132 new tokens. Initial and repeat TTFT differ mainly because they prefill different amounts of input. F16 allocated 3,000 MiB more K/V plus indexer memory and reached 23.53 GiB peak device use. The cold F16 arm finished about 192 seconds earlier in this one sequential comparison, while the cached Q8_0 arm was about 3 seconds faster. Treat F16 as an archive candidate before changing a resident default. [Context and precision measurements][baseline]

At 258,698 tokens the server could issue the first write. Pi AI then reserved 4,096 tokens, leaving a one-token follow-up budget based on reported usage. The later 254,645-token case peaked at 254,928 on Q8_0 and carried the 2,048-token output limit through all five requests. Reserve space for rendering, tool results, subsequent tool calls and output on every turn. Record the actual request limit and stop reason when testing capacity. [Capacity edge and passing rerun][baseline]

### Warm-up for interactive work

The reference short prompt rendered to 674 tokens. Removing the three tool schemas and their template instructions reduced it to 147 tokens. The shared prefix for two different tasks was 543 tokens. On a resident server, explicitly prefilling that prefix took 2.51 s and lowered first-run TTFT from 3.28 s to 0.87 s and the first successful write from 7.55 s to 4.96 s. Idle prefill moves the wait ahead of the task. When it runs after intake, include its cost in the operator's delay. [Warm-up measurements][baseline] · [Shared-prefix method][duty]

Keep the tools, schema order, template, thinking mode and standing instructions stable within a workload. Append timestamps and new evidence after the shared prefix and load lengthy skill material on demand. Measure cache reuse via reported cached and new token counts. In the 8,890-token archive experiment, a prefilled pair with the 8,192-token default checkpoint spacing retained 3,964 tokens on repeat and took 37.50 s. At 1,024 spacing the repeat retained 8,758 and took 17.47 s. That is a workload-specific override for partial archive prefill. A model restart requires a fresh measurement of prefix warmth. [Checkpoint-spacing experiment][baseline]

The short sampler comparison on the previous profile passed 2/2 at thinking high, and 1/2 at both low and off. The two failed arms used extra tool calls on their second round. This single-seed result motivates holding the reasoning setting fixed during engine comparisons. Measure actual tool outcome and retries before using a faster thinking profile for unattended work. [Sampling comparison][baseline]

### Native MTP

MTP uses the model's trained draft head to propose output tokens. Target verification can advance multiple output positions per step when drafts match. Draft state and verification can add prefill and memory cost. The Beelink measurements hold the reference weights, context allocation and tool fixture steady within each pair. [Qwen4 MTP integration](https://huggingface.co/blog/qwen4#llamacpp) · [December 5 benchmark][mtp32] · [December 6 benchmark][mtp64]

| Input and cache state | Wall time off | Wall time depth 1 | Observed change |
|---|---:|---:|---:|
| 674 tokens, first | 18.94 s | 14.27 s | −4.67 s |
| 674 tokens, repeated | 14.95 s | 11.30 s | −3.65 s |
| 32,439 tokens, first archive | 143.57 s | 152.53 s | +8.96 s |
| 32,439 tokens, repeated | 14.53 s | 11.53 s | −3.01 s |
| 65,197 tokens, fresh slot | 299.62 s | 321.92 s | +22.30 s |
| 65,197 tokens, repeated | 15.63 s | 11.62 s | −4.01 s |

All 16 runs across both MTP reports passed, including the off controls and depth 2. At 64K, depth 1 accepted 264 of 279 draft tokens. Repeated native decode rose from 21.59 to 29.75 tok/s and verified first write improved from 4.08 to 3.17 s. Warm TTFT shifted from 0.77 to 0.83 s. New-input prefill fell from 229.05 to 209.39 tok/s and fresh TTFT rose from 284.75 to 311.45 s. Device VRAM peaked at 20.48 versus 21.77 GiB. No server `SwapPss` was observed in the five-second samples. At 32K, depth 2 finished the repeated task in 12.12 s versus 11.53 s at depth 1. The small short-task win for depth 2 was 0.15 s and warrants a larger comparison before changing the depth. [MTP comparison data][mtp32] · [64K data][mtp64-json]

Using those measured task times as a scheduling illustration, three cached repeats offset one 32K first-run penalty. At 64K the corresponding break-even count is six cached repeats. An equivalent mixed-work calculation gives about 75% and 85% repeats, respectively. Those values assume matching workloads, repeat costs that stay constant, and zero profile-switching overhead. Both datasets contain a single pair per arm. Use the calculation to select a test workload, then measure actual cache hits and scheduling delay before changing the live profile. [32K data][mtp32-json] · [64K data][mtp64-json]

## What the external studies add

### Strata on RTX 5090

The community report measured 341–371 output tok/s for Q4 weights and 281–288 tok/s for Q8 weights at 128K configured with MTP on and thinking off. Those quantization labels apply to the model weights. The Beelink reference uses UD-IQ3_XXS weights with Q8_0 K/V. Device VRAM was 25.4 and 30.9 GiB. A separate Q8 capacity probe reported first response at 31.17 s with around 262,000 input tokens. These are generation and first-response measurements. In an independent Strata submission, an RTX 5090 router change raised the same Q4 weight and MTP agent-style decode result from 275.7 to 346.8 tok/s. The 5090 offers 1,792 GB/s theoretical dedicated GDDR7 bandwidth. The Beelink's two DDR5-5600 channels total 89.6 GB/s theoretical and are shared with the CPU. The bandwidth figures explain part of the platform difference. Kernel placement, draft acceptance and prompt mix also matter. [5090 community article](https://ai-coding.wiselychen.com/qwen4-35b-a3b-local-agent-enterprise-reality/) · [Same-card engine change](https://github.com/Niko1221/Strata/pull/7785) · [NVIDIA architecture](https://images.nvidia.cn/aem-dam/Solutions/geforce/blackwell/nvidia-rtx-blackwell-gpu-architecture.pdf#page=15) · [AMD memory specification](https://www.amd.com/en/products/processors/laptop/ryzen/ai-300-series/amd-ryzen-ai-9-hx-370.html)

Strata can trade GPU expert placement against host-resident KV and parked conversations. That makes Linux memory part of the decision on UMA. On December 6 the 890M `gfx1150` was documented as a manual-build, unvalidated target. The reference Vulkan result supplies the Beelink deployment evidence. Any Strata trial needs its own same-engine baseline, native counters, valid tool parsing and 256K continuation. [Strata memory modes](https://github.com/Niko1221/Strata/blob/main/docs/DETAILS.md#memory-modes) · [AMD compatibility](https://github.com/Niko1221/Strata/blob/main/docs/AMD_HIP.md)

### DFlash2 on Qwen4

RadixArk's draft has five sliding-attention layers, a 2,048-token local window and an eight-token block. It uses intermediate features from Qwen4 and proposes candidates in parallel. In Hibana on one GB10 with thinking on, the exact-profile single-request median was 73.9 tok/s for DFlash2 and 59.0 tok/s for MTP at greedy sampling. That experiment uses the RadixArk NVFP4 target and the Hibana serving stack. On December 6, llama.cpp PR `#33695` was open at `8e86d543c8aa`. Its changes cover conversion and target feature support specific to Qwen4. Test a matched converter/engine pair and confirm accepted drafts with the actual Qwen4 weights. [Draft model and revision](https://huggingface.co/RadixArk/Qwen4-35B-A3B-Dflash2/tree/cb9d9b21871526620506c9a6fb4d3f5ffff1bdc7) · [Hibana Qwen4 comparison](https://github.com/sharar-project/hibana/blob/896971499b33/docs/qwen4.md#drafters) · [Upstream implementation](https://github.com/ggml-org/llama.cpp/pull/33695)

### Titus Looped Qwen4

Looped Qwen4 changes the computation that produces the target answer. The adapter trains an entry and four mixers over frozen weights, then repeats the 16 central layers. Two passes execute 56 layer steps per token and three execute 72. The 22.8 MB bundle is the Apple Silicon `sushi` export. The canonical checkpoint for the Strata/vLLM format is 104.6 MB and includes inactive tensors. The stored weights are small, while execution and cache costs grow with the engine and pass count. [Author article](https://blog.tiltastech.com/projects/looped-qwen4-35b-recurrent-depth/) · [Weights and formats](https://huggingface.co/sliderforthewin/Looped-Qwen4-35B-A3B#which-bundle-should-you-load) · [Source](https://github.com/jasontitus/loopedqwen)

The author's H100 FP8 comparison raised LiveCodeBench from 29/60 to 40/60, AIME 2024 from 26/30 to 28/30 and BFCL from 108/120 to 112/120 at three passes. The eight-suite macro average rose from 75.37% to 81.08%, and the problem-weighted count rose from 561/681 to 585/681. Two passes held LiveCodeBench at 29/60 and lowered the state planner from 78/80 to 76/80. Some individual questions changed from pass to fail even where a suite's score improved. The measured gains are for these prompts, format and scoring settings. A Pi Durable file-tool pass rate and maintenance action quality need direct tests. [Paired scorecard][loop-scores]

The reference Vulkan binary exposes standard LoRA loading. Titus recurrence requires a specific runtime. The experimental Strata HIP port runs it on an RX 6900 XT at 128K configured. The port reports about 60.2 to 34.1 decode tok/s and 416 to 240 prefill tok/s in its long probe at three passes, with whole-host RAM rising from 12.9 to 14.2 GiB. That HIP branch disables MTP when looping. Strata's built-in two-pass adapter is a separate implementation. The Titus HIP proposal `#8066` and the CUDA GGUF PR `#8197` were open on December 6. The 890M quality, latency and 256K behavior remain unmeasured. [HIP fork measurements](https://github.com/aiordanescu/Strata/blob/qwen4-titus-loop/docs/QWEN4_TITUS_LOOP.md#speed-and-memory) · [HIP proposal](https://github.com/Niko1221/Strata/issues/8066) · [CUDA PR](https://github.com/Niko1221/Strata/pull/8197)

### HiDraft and SSD-backed draft KV

HiDraft addresses a drafter that loses relevant context at long prompts. It keeps the newest 512 tokens and fills the rest of an approximately 2,048-token drafting budget with selected 64-token pages from older context. Recent queries at a target layer score the pages. The drafter reads its own matching K/V. Hibana keeps the full draft history on SSD and overlaps page selection and reads with target verification. Greedy exact verification remains the target's check on output tokens. The SSD here stores request-derived draft state. The baseline Engram file stores fixed model embeddings. Those are separate I/O and retention concerns. [HiDraft article][hidraft] · [Far-page implementation](https://github.com/sharar-project/hibana/blob/5cbdb0b/hibana/proposers/parallel.py)

HiDraft's fastest published result was **2.082× decode** for Qwen3.8-27B with a 64K MRCR prompt on DGX Spark. Its timing starts after the first output token, excluding prefill. The same article reports 4.08 to 6.82 accepted tokens per verify step at 256K for that model and task. Hibana's Qwen4 guide documents far pages with RadixArk DFlash2 on its NVIDIA GB10 and CUDA 13 stack. The Qwen4 drafter comparison above measures that full setup. A separate HiDraft-on/off comparison would isolate HiDraft's effect on Qwen4. [HiDraft methods and results][hidraft] · [Qwen4 implementation](https://github.com/sharar-project/hibana/blob/896971499b33/docs/qwen4.md#drafters) · [Hibana requirements](https://github.com/sharar-project/hibana/blob/896971499b33/README.md#requirements)

The fresh 64K Beelink task spent about 95% of its 299.62 s wall time waiting for the first streamed delta. If a change halved everything after that delta, it would save at most 7.44 s, about 2.5% of the task. A pure decode optimization affects only part of that interval. This illustrates why the same decoder can matter for warmed agent sessions and have a small effect on a fresh archive. [64K timings][mtp64-json]

On the 890M, parity requires an engine path for target query capture, scoring, draft KV page placement, storage and measurement. An SSD trace must show reads, waits or stale picks, cache size and writes across restart. Keep any persisted state local and account for retention because it comes from task inputs. Prefix cache recovery speeds serving. Pi Durable's job ledger is the authority for whether a tool result was committed and a maintenance action needs reconciliation. [Hibana operations](https://github.com/sharar-project/hibana/blob/5cbdb0b/docs/operations.md) · [Pi Durable persistence](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md#persist-and-resume)

## Operating profiles for local agent duty

| Job | Inference strategy | Unit to time and verify |
|---|---|---|
| Regular health and security watch | Collect and apply known rules at the watch cadence. Use a small fixed instruction and inspection-tool prefix for the reports that require interpretation. A product prefix needs its own tokenizer measurement. | One correct, saved report per distinct event. Record collection and queue delays plus first verified evidence or result. |
| Recurring job with a shared archive | Keep the same rendered prefix and append the new observations. Prefill the identified common portion in idle time. Trial native MTP depth 1 after recording how often the slot actually reuses that archive. | One validated report per occurrence, with intake-to-result time and new versus reused tokens. |
| New, large archive | Collect targeted excerpts for routine triage. Reserve the full 256K slot for jobs that need broad evidence and use the measured off configuration for the fresh archive baseline. | One verified report with source evidence and the expected retrieval checks, including the first request's prefill and queue delay. |
| Ambiguous incident or failed call | Start with the original bounded evidence. Evaluate Looped Qwen4 on read-only synthetic reproductions of difficult cases when the port is ready. | Correct diagnosis or justified escalation. Count incorrect required actions, extra rounds, and time spent recovering. |
| Reboot and interrupted maintenance | Start collection as soon as its dependencies are available. Observe model readiness independently and reconcile job state before pending actions resume. | One verified action outcome per trigger with no duplicate side effect. Observe target state and record unresolved outcomes. |

Keep one resident inference slot and run trials one at a time. Measure startup or profile-switching overhead in the queue path whenever it occurs. For predictable short duties, compare prewarming and MTP both independently and together before attributing the combined gain. Start with the existing routine prompt target of around 2K tokens, and use the 256K allocation when the job needs it. [Maintenance pilot](beelink-maintenance-plan.md) · [Duty startup and recovery][duty]

## Validation and promotion

| Order | First decisive comparison | What remains |
|---|---|---|
| 1. Native MTP | 64K off vs. depth 1 completed. Repeat the passing 254,645-token workload in a scheduled window, with the same Q8_0 profile and tool output room. | Observe the full near-capacity continuation with MTP and compare cold cost, cache reuse and memory. |
| 2. DFlash2 | Pin Qwen4 target, draft and engine separately. Confirm the correct vocabulary and target taps, then require nonzero accepted drafts, greedy verification and a strict V5 pair. Compare against off and MTP on the same build. | Prove Vulkan compatibility on 890M, then test fresh and cached long inputs. |
| 3. Looped Qwen4 | Start with stock and adapter-loaded `T=1` parity on the same engine. Compare `T=1/2/3` on fixed synthetic cases with missing evidence, conflicting observations and tool recovery. | A runnable 890M HIP build and an agent quality gain at proportionate wall time. |
| 4. HiDraft | First obtain working DFlash2. Toggle far pages with all other settings fixed and compare greedy parity, accepted length and verified task time. | An AMD-compatible path and evidence that SSD page traffic and host memory fit desktop duty. |

Use the V5 exact-output check as a regression gate and separately measure actual maintenance work units. For routine duty, run a fixed set of synthetic health and defensive-security events through rules, then use the model on cases that need an evidence-based report. For complex diagnosis, count correct conclusions, unsupported actions, false escalations and retries. Measure p50/p95 intake-to-first-verified-result latency and valid results per elapsed hour. For reboot work, verify service recovery, deduplication and target state before replay. One candidate can help a specific workload even if the general-purpose resident setting remains the best fit. [Maintenance pilot](beelink-maintenance-plan.md) · [Duty evaluation and recovery][duty]

## Reproduce the evidence

Run the existing [V5 evaluation](../README.md#run) against an OpenAI-compatible llama.cpp endpoint. Use the [256K launch profile](../scripts/serve-qwen4-256k.sh) and set the evaluator's context capacity to 262,144. Record the build, model files, speculation depth, sampling settings and cache state. Synthetic archive generation and the exact V5 checks are described in the [baseline report][baseline].

The result JSON files retain actual outcomes and timings, with native engine counters and sampled memory summaries where available. The [64K report][mtp64] gives the archive input and flags for the most recent replay. Use [the 32K and shorter results][mtp32-json] and [the 64K results][mtp64-json] to recompute the cached and fresh deltas.

[baseline]: ../results/2026-12-04-qwen4-256k-beelink.md
[duty]: beelink-agent-duty.md
[mtp32]: ../results/2026-12-05-qwen4-mtp-beelink.md
[mtp32-json]: ../results/2026-12-05-qwen4-mtp-beelink.json
[mtp64]: ../results/2026-12-06-qwen4-mtp-64k-beelink.md
[mtp64-json]: ../results/2026-12-06-qwen4-mtp-64k-beelink.json
[loop-scores]: https://github.com/jasontitus/loopedqwen/blob/main/runs/qwen4_35b_v41/SCORECARD_QWEN4_35B.md
[hidraft]: https://sharar-project.github.io/blog/hidraft/
