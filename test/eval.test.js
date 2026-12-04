import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';

test('real pi-durable tools execute twice against a deterministic mock', async () => {
  const server=spawn(process.execPath,['test/mock-server.js'],{stdio:'ignore'});
  try {
    await delay(250);
    const child=spawn(process.execPath,['src/eval.js'],{env:{...process.env,MODEL:'mock',BASE_URL:'http://127.0.0.1:18080/v1'},stdio:['ignore','pipe','pipe']});
    let output=''; child.stdout.on('data',x=>output+=x); child.stderr.on('data',x=>output+=x);
    const status=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});
    assert.equal(status, 0, output);
    assert.equal((output.match(/"pass": true/g) ?? []).length, 2, output);
    const firstToolTimes = Array.from(output.matchAll(/"first_successful_tool_ms": ([\d.]+)/g), match => Number(match[1]));
    assert.equal(firstToolTimes.length, 2, output);
    assert.ok(firstToolTimes.every(ms => ms > 0), output);
    const filename = output.match(/^Saved (.+)$/m)?.[1];
    assert.ok(filename, output);
    const report = JSON.parse(await readFile(filename, 'utf8'));
    assert.equal(report.endpoint_kind, 'loopback');
    assert.equal(report.endpoint, undefined);
    assert.equal(report.machine.hostname, undefined);
  } finally {server.kill();}
});
