# Running pi-durable on one Beelink

Keep llama-server resident with one inference slot. A single pi-durable worker handles defined tasks triggered by a local schedule or event. Code validates the acceptance criteria for recurring work. The model handles the parts that require judgment. The engine has a 256K context window, and each routine prompt includes the data its task needs.

## TTFT and warm-up

| Same 32,439-token task | First run | Second run |
|---|---:|---:|
| New prompt tokens | 31,899 | 132 |
| Server prefill throughput | 195.56 tokens/s | 126.20 tokens/s |
| First generated delta | 163.19 s | 1.06 s |
| Decode throughput | 14.39 tokens/s | 15.16 tokens/s |
| Total task time | 182.48 s | 19.23 s |

The first generated delta arrives after the model processes the input outside the cached prefix. In the first run, 31,899 tokens at 195.56 tokens/s account for about 163.1 seconds. The second run processed only 132 new tokens. Queueing, process or model loading, HTTP, and chat template processing can also affect TTFT. The first generated delta can contain reasoning, a tool argument, or text. For interactive use, also measure when the first tool has valid arguments and finishes successfully. [32K benchmark](../results/2026-12-04-qwen4-256k-beelink.md)

1. Load the model at startup and check `/health` for readiness. A dummy request can start GPU work and warms only the prefix it sends.
2. For a recurring job, start with a real read-only task using the same pi-durable conversation, model, tools, tool order, standing instructions, and thinking mode. If every run needs the same large reference, put it in the fixed prefix and append fresh input and tool results. Preloading moves the prefill cost earlier.
3. Process one inference job at a time on this machine. Put dates, fresh file lists, and variable tool data after the fixed prefix. The tested server reused its slot with `-np 1 --cache-ram 0 --ctx-checkpoints 4`. Policy changes, summaries, unrelated jobs, and restarts can cause new prefill. Inspect cached and new prompt token counts to see how much the server reused. [llama.cpp server documentation](https://github.com/ggml-org/llama.cpp/blob/72a780e6a6b5e64aee96379f67765760003d7948/tools/server/README.md)

The Omarchy maintenance worker can register `read`, `write`, and `bash` at startup and use the same names, descriptions, and order on each request. OpenAI-compatible chat requests still carry the tool definitions. llama-server compares the rendered token prefix and can reuse the previously computed state when it matches. Keep commonly used capabilities and standing instructions in the prefix. Load longer maintenance references and skills when the task needs them. Check prefix reuse after changing the tools, their order, or the thinking mode. The model still generates the complete name and arguments before pi-durable executes a tool.

## Local scheduling and recovery

| Component | Operating setup |
|---|---|
| Inference | Use the Radeon 890M 256K Vulkan baseline with one slot and NVMe-backed, on-demand Engram reads. Measured memory usage supports keeping the model resident. Measure idle power and desktop impact when evaluating a permanent service. |
| Scheduling | Use a systemd timer for scheduled jobs and a file event with a periodic rescan for arrivals. Check for new work before calling the model. One worker processes the queue. For scheduled work, use `OnCalendar=` with `Persistent=true` and the local work ledger to pick up missed batches. |
| Persistent state | Use pi-durable SQLite to save the conversation, tool results, and pending work. Reopen the same database on restart. Use a stable `requestId`, such as the job name plus the input hash. Store outputs and validation state and check existing files before retrying. A model restart can require another prefill. |
| Tools | Assign each task a working directory. Write to a temporary location and validate the format and task results before publishing. Mark operations replayable only when they are safe to rerun. Give actions with external side effects their own deduplication records and confirmation points. |
| Context | Keep the 256K engine capacity. Start routine work with a short prompt, read excerpts on demand, and initially keep recent work data within about 32K. At batch boundaries, retain summaries, source paths, and open items. Summaries can change the reusable prefix. For long jobs, leave Pi AI's 4,096-token safety margin, space for the output limit, and room for tool results. Check `request_max_tokens` and `stop_reason`, especially on the turn after the first tool. |
| Monitoring | Record queue time, prefill, first successful tool, total time, cached tokens, tool failures, and validation. Use HTTP or local counters for routine health checks. Report server readiness, whether a job is running, and the last successful run. |

A systemd timer can wake a single service. The local ledger records outstanding work. pi-durable can reopen an accepted job with the same `requestId` and resume unfinished work after a restart. For interrupted Bash work, check the target state before retrying. [systemd.timer manual](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html) · [Pi Durable persistence and tools](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md#persist-and-resume)

OpenClaw also distinguishes scheduled work with its own trigger, input, and state from a heartbeat for general status checks. This machine can run recurring work using a local service and timer. [OpenClaw Automation documentation](https://docs.openclaw.ai/cli/tasks)

The two-run model evaluation uses MemoryStorage. The separate `npm run test:duty` exercises SQLite recovery with a local mock endpoint and real tools. The test terminates the worker after its write is persisted, reopens the same database, and submits the same `requestId`. It confirms that the same submission resumes with read, Bash, and read, that the completed write runs only once, and that the final file matches byte for byte.

Before unattended use, run the intended workload across several cycles. Restart the worker once and restart the model service once, then check that the work resumes and publishes one result. Measure idle power and long-run reliability during the pilot.

## How much to prefill

Keep the model resident. Start with a ceiling of 2,048 tokens and prefill content the next task is likely to share. When the task is unknown, the stable tools and instructions are the predictable prefix. The tested template produced 543 shared tokens across two different CSV tasks. The V5 chat request contained one user message and three tool schemas. The full rendered request was 674 tokens, and the same request with the tools omitted was 147 tokens. The 527-token difference includes template-added tool instructions. If the first few seconds are acceptable, let the first real task warm this small prefix. Check usage on the first agent request to measure how much it reused.

When a scheduled task will use additional shared material, try a 4,096-token ceiling during an idle period before the next batch. Append the new task, date, and state after that prefix. For an unfamiliar large file, have the agent consult an index or read relevant sections first. Cold prefill for a shared 32K prompt took about three minutes in the earlier trial. Near-capacity prefill occupies the single slot for longer and needs more lead time.

Use `warm-llama-prefix.py` to render two likely text requests through the same chat template, find their common token prefix, and prefill it via `/completion`. The pinned engine reported one sampled token even with `n_predict: 0`. The script sets a one-token cap, discards the text, and retains the token count and timings. Both requests should share the real model, tool order, fixed messages, and thinking mode, with different variable task text. Capture the first synthetic request with `CAPTURE_FIRST_REQUEST=artifacts/first-request.json`, duplicate it, and replace the variable text in the copy. Keep these files local because they contain complete prompts. Use `--dry-run` to count shared tokens and reserve the idle slot before prefilling. The script checks that the slot is idle. [Warm-prefix script](../scripts/warm-llama-prefix.py) · [llama.cpp API documentation](https://github.com/ggml-org/llama.cpp/blob/72a780e6a6b5e64aee96379f67765760003d7948/tools/server/README.md#post-completion-given-a-prompt-it-returns-the-predicted-completion)

Compare the first request after clearing the slot with the first request after prefill. Record the prefill cost, new and cached tokens, TTFT, and elapsed time to the first successful tool. Include the prefill cost in interactive latency if the user has to wait for it. Scheduled tasks can prefill after startup, ahead of a planned job, or when their shared reference changes. Use `/health` for idle health checks. [Warm-up benchmark](../scripts/benchmark-qwen4-warm-prefix.sh)

On this Beelink, explicitly prefilling the 543-token tool prefix reduced the first successful write from 7.55 to 4.96 seconds with 2.51 seconds of prefill done in advance. For a recurring job with the tested 8K archive pattern, partial 4K prefill benefits from a tighter checkpoint spacing. Using four checkpoints and a 1,024-token minimum spacing preserved 8,758 tokens on the second task, compared with 3,964 at the default spacing. Its second task finished in 17.47 seconds instead of 37.50 seconds. Use `--checkpoint-min-step 1024` for that workload when the same reuse pattern is measured. Keep the default 8,192 spacing for the validated near-capacity profile. [Measured warm-up results](../results/2026-12-04-qwen4-256k-beelink.md#explicit-prefix-prefill-on-a-resident-server)
