# Qwen4 on Beelink, 2026-12-04

- Model: Unsloth Qwen4-35B-A3B UD-IQ3_XXS, IQ4_NL PLE, verified SHA-256.
- Machine with Ryzen AI 9 HX 470, Radeon 890M, NVMe, and Omarchy Linux. Of the 64 GiB installed, firmware reserves 32 GiB for the GPU and Linux sees 30.98 GiB as system RAM.
- llama.cpp commit `72a780e6a6b5e64aee96379f67765760003d7948`, Vulkan device detected; configured 8 GPU layers, 8192 context, one slot, mmap and lazy PLE. Model server logs did not record device placement; requested GPU offload must be independently verified in a later run.
- The server was freshly started, but OS cache was not cleared. Second run reused a server prompt cache. No claim of controlled cold start.
- Both runs performed write, read, bash, read and produced correct sorted totals. Both failed the exact input bytes check: the final newline was missing. No tests or outputs were changed after the runs.
- Run 1: 58.34 s wall; first request TTFT 32.51 s; server reports first prompt 642 tokens / 31.76 s (20.21 t/s); first output 53 tokens / 4.11 s (12.65 t/s).
- Run 2: 21.33 s wall; first request TTFT 0.15 s; server reports 4 prompt tokens / 0.15 s (26.75 t/s), with 638 cached tokens. Its first output was 64 tokens / 4.06 s (15.53 t/s). Cached and uncached prefill are not equivalent workloads.
- Full per-request client measurements, tool calls and exact checks are in the adjacent JSON file. Server-side speeds above are from llama-server's timing log, and differ from client-side estimates.
