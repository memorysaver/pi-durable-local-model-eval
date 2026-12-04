# Beelink maintenance agent pilot

The first daily task answers one question. What needs attention on this computer? pi-durable reads the local checks, compares them with the previous sample, and writes a short report. If it finds a problem, it proposes the smallest diagnostic or repair step and includes source values, service names, or timestamps. The local work record should show which checks ran and where the report was saved.

## First-week tasks

| Task | Schedule | Inputs and outputs |
|---|---|---|
| Storage | Sample hourly and report at 08:30 | Read root filesystem usage and free space. Flag the first sample at or above 85% usage or a drop of 10 GiB in free space over 24 hours. Report the change. Adjust these initial thresholds based on normal usage. |
| Service health | Sample hourly and report at 08:30 | Read failed system and user units. Report new failures, known failures, and recoveries. Check the local model via `/health` and record expected benchmark exits separately from resident-service failures. |
| Updates and backups | Weekly | Report the Omarchy version and the last successful run of the existing backup. If backup evidence is unavailable, mark it unverified. If an update is warranted, provide the normal update and snapshot steps. |

Capture a local baseline before starting the pilot so reports can distinguish new changes from existing conditions. User-file backups and system snapshots serve separate recovery needs. Omarchy system snapshots support rolling back system changes. [Omarchy updates](https://omarchy.org/manual/updates/) · [Omarchy system snapshots](https://omarchy.org/manual/system-snapshots/)

## Local execution

1. Collect timestamped, structured JSON with read-only calls to `df`, `systemctl`, and the allowed service health endpoints. Keep raw logs local and retrieve relevant excerpts when something changes. Use deterministic rules to compare the previous sample and record routine healthy results directly.
2. Send the first daily report and new anomalies to one pi-durable worker. In SQLite, store the jobs, their previous results, and stable request IDs keyed by task type and sample period. Use one inference slot and handle jobs in order. If an existing problem is unchanged, use a single status line in the next report.
3. Use the Qwen4 256K Vulkan baseline. Design ordinary reports for around 2K input tokens and test a 512-token output limit. The first real task can warm the few hundred shared prefix tokens when the model stays resident. Prefill explicitly when the next task will reuse the material and the slot is idle. Start the pilot with thinking high for short file tasks. It was the only official sampling profile that passed both runs in the first comparison. Test report quality with the actual maintenance input. [Warm-up and operations guide](beelink-agent-duty.md) · [Local sampling comparison](../results/2026-12-04-qwen4-256k-beelink.md#qwens-published-sampling-settings)
4. Let the pilot read approved sample data and past reports and write to its report directory. Keep logs, inputs, and reports local. Validate source references, report dates, and deduplication keys before publishing a report. Handle system updates, restarts, file deletions, and configuration edits manually. Follow Omarchy's documented update procedure. [Omarchy update manual](https://omarchy.org/manual/updates/)

## Pilot validation

- Run two normal samples manually and verify source timestamps, values, files, and request IDs.
- Use synthetic input to simulate a disk threshold crossing, a new failed service, a recovered service, and unavailable collector data. The report should identify the evidence and produce one published report when the input is resubmitted.
- Run a read-only pilot for one week. Record initial TTFT, elapsed time to each first successful tool, total task time, and inference or validation failures. Restart the worker and the model service once each to verify pending work resumes.
- Use the short benchmark as the baseline for routine work. Read long logs or large datasets on demand and track the new input tokens. Preserve benchmark results to compare future model or sampling changes.

A synthetic daily report can be three lines. Disk usage is 74% with 260 GiB free. System services are healthy and one known user service needs review. The next step is to check its last failure reason. Start with inspection and reporting. Use recurring evidence from the pilot to decide which verified maintenance operations to delegate later.
