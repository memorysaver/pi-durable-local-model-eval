import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('SQLite resumes once after the committed write survives a worker crash', {timeout: 20_000}, async ({signal}) => {
  const files = await mkdtemp(join(tmpdir(), 'pi-durable-restart-'));
  const mock = spawn(process.execPath, ['test/mock-server.js'], {env: {...process.env, MOCK_PORT: '0'}});
  let first, second;
  let firstId;
  const tools = [];
  try {
    const [listening] = await once(mock.stdout, 'data', {signal});
    const env = {...process.env, DUTY_MOCK_PORT: listening.toString().trim()};
    first = fork('test/duty-worker.mjs', [files, 'interrupt'], {env});
    const firstExit = once(first, 'exit', {signal});
    first.on('message', message => {
      if (message.id) firstId = message.id;
      if (message.tool) tools.push(message.tool);
      if (message.written) first.kill('SIGKILL');
    });
    assert.deepEqual(await firstExit, [null, 'SIGKILL']);
    assert.deepEqual(tools, ['write']);
    assert.equal(await readFile(join(files, 'input.txt'), 'utf8'), 'apple,3\npear,2\napple,4\npear,5\n');
    const resumed = [];
    let resumedId, status;
    second = fork('test/duty-worker.mjs', [files, 'resume'], {env});
    const secondExit = once(second, 'exit', {signal});
    second.on('message', message => {
      if (message.id) resumedId = message.id;
      if (message.tool) resumed.push(message.tool);
      if (message.status) status = message.status;
    });
    assert.deepEqual(await secondExit, [0, null]);
    assert.equal(resumedId, firstId);
    assert.equal(status, 'done');
    assert.deepEqual(resumed, ['read', 'bash', 'read']);
    assert.equal(await readFile(join(files, 'totals.txt'), 'utf8'), 'apple,7\npear,7\n');
    console.log(JSON.stringify({submissionId: firstId, beforeCrash: tools, afterResume: resumed, status, totalsVerified: true}));
  } finally {
    first?.kill();
    second?.kill();
    mock.kill();
    await rm(files, {recursive: true, force: true});
  }
});
