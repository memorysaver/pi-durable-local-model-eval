# Radeon 890M GPU verification

Repeated the same model and server configuration as the first Qwen4 benchmark on 2026-12-04, with llama.cpp verbose logging and one separate 180-token maximum chat request. This was a GPU-use probe, not a new agent benchmark.

- Vulkan selected `Vulkan0: AMD Radeon 890M Graphics (RADV STRIX1)`.
- llama.cpp reports **8/42 layers offloaded**: 7 repeating layers and the output layer.
- llama.cpp allocated Vulkan model buffers of **2795.12 MiB**, KV buffers of **32 + 8 MiB**, recurrent-state buffer of **8.38 MiB**, and compute buffer of **244.80 MiB**. CPU allocations and mapped model files are additional. The 10986 MiB PLE tensor was logged with lazy read enabled; a mapping is not evidence that all pages are resident.
- Linux amdgpu `mem_info_vram_used` increased from **1,644,523,520 bytes** before startup to **4,884,815,872 bytes** with the server loaded (difference **3,240,292,352 bytes**, about 3.02 GiB). This is device-wide usage, not per-process accounting.
- During the separate probe, `gpu_busy_percent`, sampled once per second ten times, was **19, 18, 19, 19, 20, 17, 19, 19, 18, 19%**. Other desktop activity can contribute; the offload and buffer logs independently confirm use.
- 890M is integrated graphics and uses system memory; the Beelink separately reserves 32 GiB at boot for VRAM within its installed 64 GiB, while Linux exposes 30.98 GiB as system RAM. GTT can also borrow system RAM. See the [256K experiment](2026-12-04-qwen4-256k-beelink.md) for the hardware check.
- The server was stopped after verification. GPU allocation numbers can change with context size, layer count and other settings.
