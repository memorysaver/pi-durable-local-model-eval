import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir, totalmem, cpus, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels, createProvider } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { Harness, MemoryStorage, createRegistry, defineExtension, hook, GenerationTask, ToolTask, AssistantEntry } from '@earendil-works/pi-durable';
import { createReadTool, createWriteTool, createBashTool } from '@earendil-works/pi-durable/tools';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';

const modelId = process.env.MODEL;
const baseUrl = process.env.BASE_URL ?? 'http://127.0.0.1:8080/v1';
if (!modelId) { console.error('Set MODEL to the model ID served by the local OpenAI-compatible endpoint.'); process.exit(2); }
const u = new URL(baseUrl);
const isLoopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname);
if (!isLoopback && process.env.ALLOW_REMOTE !== '1') throw Error('Non-local endpoint: set ALLOW_REMOTE=1 explicitly.');
const originalTask = `Work in the current directory. Use the write tool to create input.txt containing exactly these lines:\napple,3\npear,2\napple,4\npear,5\nThen use the read tool to read input.txt. Use the bash tool to process input.txt and create totals.txt with one line per fruit, alphabetically sorted, as fruit,total. Finally read totals.txt with the read tool and briefly report the result. Use all three tools as instructed.`;
const taskVersion = process.env.TASK_VERSION ?? 'v1';
if (!['v1', 'v2', 'v3', 'v4', 'v5'].includes(taskVersion)) throw Error('TASK_VERSION must be v1, v2, v3, v4 or v5.');
const fixture = process.env.PREFIX_FILE ? await readFile(process.env.PREFIX_FILE, 'utf8') : null;
const archiveCode = fixture?.match(/^Archive verification code: ([A-Z0-9-]+)\n/)?.[1];
if (fixture && !archiveCode) throw Error('PREFIX_FILE must begin with an archive verification code.');
const exactInput = 'apple,3\npear,2\napple,4\npear,5\n';
const instructions = {
  v1: originalTask,
  v2: originalTask + ' End every line in both files, including the final line, with a newline (LF).',
  v3: 'Work in the current directory. First invoke the write tool with these exact JSON arguments: '
    + JSON.stringify({ path: 'input.txt', content: exactInput })
    + ' Then invoke read on input.txt. Invoke bash to sum by fruit from input.txt and write totals.txt'
    + ' as sorted fruit,total rows, each ending with LF. Finally invoke read on totals.txt and report the totals.'
    + ' The write, read, bash and final read are four separate calls, in that order.',
};
const qwenWriteFormat = [
  'For XML tool syntax, put one completely empty line between pear,5 and the closing parameter tag.',
  'The first LF ends the CSV row. The second LF separates the content from the closing tag.',
  '<parameter=content>',
  'apple,3',
  'pear,2',
  'apple,4',
  'pear,5',
  '',
  '</parameter>',
].join('\n');
instructions.v5 = instructions.v3.replace(
  'Invoke bash to sum by fruit from input.txt and write totals.txt',
  'Invoke bash once to ensure input.txt ends in one LF, adding an LF only if it is missing,'
    + ' then sum by fruit from input.txt and write totals.txt in the same call'
);
const instruction = taskVersion === 'v4'
  ? instructions.v3 + '\n' + qwenWriteFormat
  : instructions[taskVersion];
const task = fixture
  ? fixture + '\n\nEnd of archive. Execute this task now:\n' + instruction
    + '\nIn your final reply include the exact archive verification code from the first line.'
  : instruction;
const seed = process.env.SEED === undefined ? null : Number(process.env.SEED);
const qwenSampling = process.env.QWEN_SAMPLING;
const qwenSamplingProfiles = {
  'thinking-high': { reasoning_effort: 'high' },
  'thinking-low': { reasoning_effort: 'low' },
  'non-thinking': { chat_template_kwargs: { enable_thinking: false, preserve_thinking: true } },
};
if (qwenSampling && !Object.hasOwn(qwenSamplingProfiles, qwenSampling)) {
  throw Error('QWEN_SAMPLING must be thinking-high, thinking-low or non-thinking.');
}
const profile = qwenSampling ? {
  temperature: qwenSampling === 'non-thinking' ? 0.7 : 1,
  top_p: qwenSampling === 'non-thinking' ? 0.80 : 0.95,
  top_k: 20,
  min_p: 0,
  presence_penalty: qwenSampling === 'non-thinking' ? 1.5 : 0,
  repeat_penalty: 1,
  ...qwenSamplingProfiles[qwenSampling],
} : null;
const temperature = process.env.TEMPERATURE === undefined
  ? profile?.temperature ?? null
  : Number(process.env.TEMPERATURE);
const timeoutMs = Number(process.env.REQUEST_TIMEOUT_MS ?? 600_000);
if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw Error('Invalid REQUEST_TIMEOUT_MS.');
if (seed !== null && !Number.isSafeInteger(seed)) throw Error('Invalid SEED.');
if (temperature !== null && (!Number.isFinite(temperature) || temperature < 0)) throw Error('Invalid TEMPERATURE.');
const model = { id:modelId, name:modelId, api:'openai-completions', provider:'local', baseUrl, reasoning:false, input:['text'], cost:{input:0,output:0,cacheRead:0,cacheWrite:0}, contextWindow:Number(process.env.CONTEXT_WINDOW ?? 8192), maxTokens:Number(process.env.MAX_TOKENS ?? 2048) };
let active;
let runStartedAt;
const provider = createProvider({id:'local',name:'local',baseUrl,auth:{apiKey:{name:'local',resolve:async()=>({auth:{apiKey:process.env.LOCAL_API_KEY ?? 'local'}})}},models:[model],api:openAICompletionsApi()});
const orig = provider.streamSimple.bind(provider);
const instrumented = {...provider, streamSimple(model, context, options) {
  const start = performance.now(); const stream = orig(model, context, options); const rec = {ttft_ms:null, duration_ms:null, output_tokens:null, tps:null, stop_reason:null}; active.requests.push(rec);
  return { async *[Symbol.asyncIterator]() { try { for await (const event of stream) { if (rec.ttft_ms === null && ['text_delta','thinking_delta','toolcall_delta'].includes(event.type)) rec.ttft_ms = performance.now()-start; if (event.type === 'done' || event.type === 'error') { const m=event.message ?? event.error; rec.duration_ms=performance.now()-start; rec.output_tokens=m?.usage?.output ?? null; rec.input_tokens=m?.usage?.input ?? null; rec.cache_read_tokens=m?.usage?.cacheRead ?? null; rec.stop_reason=m?.stopReason ?? null; if(rec.output_tokens>0 && rec.ttft_ms!==null && rec.duration_ms>rec.ttft_ms) rec.tps=rec.output_tokens/((rec.duration_ms-rec.ttft_ms)/1000); } yield event; } } finally { if(rec.duration_ms===null) rec.duration_ms=performance.now()-start; } }, result:()=>stream.result() };
}};
const models=createModels(); models.setProvider(instrumented);
const registry=createRegistry(); const read=createReadTool(), write=createWriteTool(), bash=createBashTool();
registry.install(defineExtension({
  name: 'eval-tools',
  tools: [read, write, bash],
  hooks: [
    hook(ToolTask, {
      beforeTool(call) {
        active.tools.push({ name: call.name, args: call.arguments, id: call.id });
      },
    }),
    hook(GenerationTask, {
      async afterTools(_assistant, ids, api, context) {
        for (const id of ids) {
          const entry = await api.entry(id, context);
          const message = entry?.model?.[0];
          if (message?.role === 'toolResult') {
            if (!message.isError) {
              active.first_successful_tool_ms ??= performance.now() - runStartedAt;
            }
            active.tool_results.push({
              id: message.toolCallId,
              name: message.toolName,
              is_error: Boolean(message.isError),
            });
          }
        }
      },
      async beforeProviderRequest({ payload }) {
        const request = {
          ...payload,
          ...profile,
          ...(seed === null ? {} : { seed }),
          ...(temperature === null ? {} : { temperature }),
        };
        active.requests.at(-1).request_max_tokens = request.max_tokens ?? request.max_completion_tokens ?? null;
        if (process.env.CAPTURE_FIRST_REQUEST && active.run === 1 && active.requests.length === 1) {
          await writeFile(process.env.CAPTURE_FIRST_REQUEST, JSON.stringify(request, null, 2) + '\n', {
            mode: 0o600,
            flag: 'wx',
          });
        }
        return { payload: request };
      },
    }),
  ],
}));
const result = {
  schema: 'pi-durable-local-model-eval/v1',
  task: 'file-tools-' + taskVersion,
  timestamp: new Date().toISOString(),
  prompt_sha256: createHash('sha256').update(task).digest('hex'),
  archive_bytes: fixture ? Buffer.byteLength(fixture) : 0,
  model: modelId,
  endpoint_kind: isLoopback ? 'loopback' : 'remote',
  machine: { os: platform(), cpu: cpus()[0]?.model, ram_bytes: totalmem() },
  settings: {
    context_window: model.contextWindow,
    max_tokens: model.maxTokens,
    seed,
    temperature,
    ...(qwenSampling ? { qwen_sampling: qwenSampling, qwen_request_parameters: { ...profile, temperature } } : {}),
    server: process.env.SERVER_CONFIG ?? 'unspecified',
    quantization: process.env.QUANTIZATION ?? 'unspecified',
    cache_state_before_first: process.env.CACHE_STATE ?? 'unknown',
  },
  runs: [],
};
for (let n = 1; n <= 2; n++) {
  const dir = await mkdtemp(join(tmpdir(), 'pi-durable-eval-'));
  active = { run: n, requests: [], tools: [], tool_results: [], first_successful_tool_ms: null, status: 'error' };
  result.runs.push(active);
  const harness = await Harness.open(new MemoryStorage(), {
    models,
    registry,
    env: ({ cwd }) => new NodeExecutionEnv({ cwd }),
    settings: { stream: { transport: 'sse', timeoutMs }, retry: { maxRetries: 0 } },
  }, ctx);
  try {
    const root = await harness.root(ctx, {
      agent: { model: { provider: 'local', modelId }, cwd: dir, tools: [read, write, bash], maxTurns: 12 },
    });
    runStartedAt = performance.now();
    const settled = await (await root.submit({ type: 'input', content: task }, ctx)).wait(ctx);
    active.wall_ms = performance.now() - runStartedAt;
    active.status = settled.status;
    active.reason = settled.reason ?? null;
    const input = await readFile(join(dir, 'input.txt'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const totals = await readFile(join(dir, 'totals.txt'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    active.checks = {
      input: input === exactInput,
      totals: totals === 'apple,7\npear,7\n',
      write: active.tools.some(t => t.name === 'write' && t.args?.path === 'input.txt'),
      read_input: active.tools.some(t => t.name === 'read' && t.args?.path === 'input.txt'),
      bash: active.tools.some(t => t.name === 'bash'),
      read_output: active.tools.some(t => t.name === 'read' && t.args?.path === 'totals.txt'),
    };
    if (taskVersion !== 'v1') {
      active.checks.successful_tools = active.tool_results.map(x => x.name).join(',') === 'write,read,bash,read'
        && active.tool_results.every(x => !x.is_error);
    }
    if (taskVersion === 'v3' || taskVersion === 'v4') {
      active.checks.exact_write = active.tools[0]?.args?.content === exactInput;
    }
    if (archiveCode) {
      const answer = settled.status === 'done'
        ? await root.commit(tx => tx.entry(AssistantEntry, settled.answer), ctx)
        : null;
      active.checks.archive_recall = Boolean(answer?.model?.[0]?.content?.some(
        part => part.type === 'text' && part.text.includes(archiveCode)
      ));
    }
    active.pass = settled.status === 'done' && Object.values(active.checks).every(Boolean);
    console.log(JSON.stringify(active, null, 2));
  } catch (error) {
    active.error = String(error);
    console.error(active.error);
  } finally {
    await harness.close(ctx);
    await rm(dir, { recursive: true, force: true });
  }
}
await mkdir('results', { recursive: true });
const file = resolve('results', `${new Date().toISOString().replaceAll(':', '-')}-${modelId.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);
await writeFile(file, JSON.stringify(result, null, 2) + '\n');
console.log(`Saved ${file}`);
if (!result.runs.every(run => run.pass)) process.exitCode = 1;
