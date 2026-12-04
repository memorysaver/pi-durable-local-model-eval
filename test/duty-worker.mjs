import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { createModels, createProvider } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { Harness, createRegistry, defineExtension, hook, ToolTask, GenerationTask } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { createReadTool, createWriteTool, createBashTool } from '@earendil-works/pi-durable/tools';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';

const [directory, mode] = process.argv.slice(2);
const baseUrl = `http://127.0.0.1:${process.env.DUTY_MOCK_PORT}/v1`;
const model = {
  id: 'mock', name: 'mock', api: 'openai-completions', provider: 'local', baseUrl,
  reasoning: false, input: ['text'], cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
  contextWindow: 262144, maxTokens: 2048,
};
const models = createModels();
models.setProvider(createProvider({
  id: 'local', name: 'local', baseUrl, models: [model],
  auth: {apiKey: {name: 'local', resolve: async () => ({auth: {apiKey: 'local'}})}},
  api: openAICompletionsApi(),
}));
const registry = createRegistry();
const tools = [createReadTool(), createWriteTool(), createBashTool()];
registry.install(defineExtension({
  name: 'probe', tools,
  hooks: [
    hook(ToolTask, { beforeTool(call) { process.send?.({tool: call.name, arguments: call.arguments}); } }),
    hook(GenerationTask, {
      async afterTools(_answer, ids, api, ctx) {
        if (mode !== 'interrupt') return;
        const result = await api.entry(ids[0], ctx);
        if (result?.model?.[0]?.toolName === 'write' && !result.model[0].isError) {
          process.send?.({written: true});
          await new Promise(resolve => setTimeout(resolve, 60_000));
        }
      },
    }),
  ],
}));
const harness = await Harness.open(await openNodeSqliteStorage(directory + '/work.sqlite'), {
  models, registry, env: ({cwd}) => new NodeExecutionEnv({cwd}),
  settings: {retry: {maxRetries: 2}},
}, context);
const root = await harness.root(context, {
  agent: {model: {provider: 'local', modelId: 'mock'}, cwd: directory, tools, maxTurns: 12},
});
try {
  const submission = await root.submit({type: 'input', content: 'Run write, read, bash, and read to create and verify the fruit totals.', requestId: 'fruit-batch:1'}, context);
  process.send?.({id: submission.id});
  const settled = await submission.wait(context);
  process.send?.({status: settled.status});
} finally {
  await harness.close(context);
}
