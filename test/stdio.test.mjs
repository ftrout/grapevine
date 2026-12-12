import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHandler } from '../plugin/server/lib/handler.mjs';
import { saveState } from '../plugin/server/lib/state.mjs';
import { serve } from '../plugin/server/lib/stdio.mjs';
import { fakeFetch, fakeResponse, idOf, pauseSaveUntilAbort, post, tempDir } from './helpers.mjs';

const SERVER = fileURLToPath(new URL('../plugin/server/grapevine-mcp.mjs', import.meta.url));

/** Start the real server, feed it lines, close stdin, and collect what it printed. */
function runServer(lines, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      // No XAI_API_KEY: these tests must never reach the network.
      env: { PATH: process.env.PATH, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr, messages: stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }));
    child.stdin.end(`${lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')}\n`);
  });
}

test('the server speaks newline-delimited JSON-RPC over stdio and exits when stdin closes', async () => {
  const { code, stderr, messages } = await runServer([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    'this is not json',
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'x_thread', arguments: { url: 'https://x.com/a/status/1990000000000000001' } } },
  ]);

  assert.equal(code, 0);
  assert.equal(stderr, '');
  const byId = new Map(messages.map((message) => [message.id, message]));
  assert.equal(messages.length, 4, 'one reply per request, none for the notification');
  assert.equal(byId.get(1).result.serverInfo.name, 'grapevine');
  assert.deepEqual(byId.get(2).result.tools.map((tool) => tool.name), ['x_mentions', 'x_thread']);
  assert.equal(byId.get(null).error.code, -32700);
  assert.equal(byId.get(3).result.isError, true);
  assert.match(byId.get(3).result.content[0].text, /XAI_API_KEY is not set/);
});

/** An output stream that keeps what was written, and can take its time over each write. */
function collector(delayMs = 0) {
  const flushed = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      const finish = () => {
        flushed.push(chunk.toString());
        done();
      };
      if (delayMs > 0) setTimeout(finish, delayMs);
      else finish();
    },
  });
  return { stream, flushed };
}

test('when the input closes, a search still running is stopped, gets no reply and records nothing', async (t) => {
  const dir = await tempDir(t);
  let aborted = false;
  let started;
  const underway = new Promise((resolve) => (started = resolve));
  const hanging = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        aborted = true;
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      });
      started();
    });
  const handle = createHandler({ env: { XAI_API_KEY: 'test-key' }, fetchImpl: hanging });
  const input = new PassThrough();
  const output = collector();
  const errors = collector();
  const exited = new Promise((resolve) => {
    serve({ input, output: output.stream, errorOutput: errors.stream, handle, exit: resolve });
  });

  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x_mentions', arguments: { project_dir: dir, terms: ['a'] } } })}\n`);
  await underway;
  input.end();

  assert.equal(await exited, 0);
  assert.equal(aborted, true, 'the request to the API is stopped');
  assert.equal(output.flushed.join(''), '', 'nothing is written for a client that has gone');
  assert.equal(errors.flushed.join(''), '');
  await assert.rejects(readFile(path.join(dir, '.grapevine', 'seen.json')), { code: 'ENOENT' });
});

test('when the input closes while the seen list is saved, the call records nothing', async (t) => {
  const dir = await tempDir(t);
  await mkdir(path.join(dir, '.grapevine'));
  const prior = `${JSON.stringify({ version: 1, last_run: '2026-11-20', seen: { [idOf(9)]: '2026-11-20' } }, null, 2)}\n`;
  await writeFile(path.join(dir, '.grapevine', 'seen.json'), prior);
  const { fetchImpl } = fakeFetch(fakeResponse({ payload: { items: [post(1)] } }));
  const pausing = pauseSaveUntilAbort(saveState);
  const handle = createHandler({
    env: { XAI_API_KEY: 'test-key' },
    fetchImpl,
    now: () => new Date('2026-12-05T15:00:00Z'),
    saveState: pausing.saveState,
  });
  const input = new PassThrough();
  const output = collector();
  const errors = collector();
  const exited = new Promise((resolve) => {
    serve({ input, output: output.stream, errorOutput: errors.stream, handle, exit: resolve });
  });

  input.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x_mentions', arguments: { project_dir: dir, terms: ['a'] } } })}\n`,
  );
  await pausing.started;
  input.end();

  assert.equal(await exited, 0);
  assert.equal(output.flushed.join(''), '', 'nothing is written for a client that has gone');
  assert.equal(errors.flushed.join(''), '');
  assert.equal(await readFile(path.join(dir, '.grapevine', 'seen.json'), 'utf8'), prior);
});

test('the server exits only after a reply has been written out in full', async () => {
  const items = Array.from({ length: 60 }, (_, n) => post(n + 1, { excerpt: 'word '.repeat(48), summary: 'word '.repeat(40) }));
  const { fetchImpl } = fakeFetch(fakeResponse({ payload: { items } }));
  const handle = createHandler({ env: { XAI_API_KEY: 'test-key' }, fetchImpl });
  const input = new PassThrough();
  const output = collector(30);
  const errors = collector();
  let flushedAtExit;
  const exited = new Promise((resolve) => {
    serve({
      input,
      output: output.stream,
      errorOutput: errors.stream,
      handle,
      exit: (code) => {
        flushedAtExit = output.flushed.join('');
        resolve(code);
      },
    });
  });

  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x_mentions', arguments: { terms: ['a'], max_posts: 60 } } })}\n`);
  // The reply is ready within a few turns of the event loop; the slow output is still writing it.
  await new Promise((resolve) => setTimeout(resolve, 10));
  input.end();

  assert.equal(await exited, 0);
  const reply = JSON.parse(flushedAtExit);
  assert.equal(reply.id, 1);
  assert.equal(JSON.parse(reply.result.content[0].text).items.length, 60, 'the whole reply was out before exit');
});

test('a request answered without waiting still gets its reply when the input closes straight after it', async () => {
  const handle = createHandler({ env: {}, fetchImpl: () => assert.fail('the network must not be used') });
  const input = new PassThrough();
  const output = collector();
  const errors = collector();
  const exited = new Promise((resolve) => {
    serve({ input, output: output.stream, errorOutput: errors.stream, handle, exit: resolve });
  });
  input.end(
    `${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'x_thread', arguments: { url: 'https://x.com/a/status/1990000000000000001' } } })}\n`,
  );

  assert.equal(await exited, 0);
  const replies = output.flushed.join('').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(replies.length, 1);
  assert.equal(replies[0].id, 7);
  assert.match(replies[0].result.content[0].text, /XAI_API_KEY is not set/);
});
