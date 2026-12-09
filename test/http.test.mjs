import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { RESPONSE_TOO_LARGE, httpsFetch } from '../plugin/server/lib/http.mjs';
import { API_URL, XaiError, callResponses } from '../plugin/server/lib/xai.mjs';

/**
 * A stand-in for `https.request` that opens no socket. It records what it was asked to send and
 * then answers, fails or hangs until the signal is aborted, the way the real one does.
 */
function fakeRequest({ status = 200, chunks = ['{}'], fail, hang = false } = {}) {
  const calls = [];
  const request = (url, options, onResponse) => {
    const req = new EventEmitter();
    const call = { url, options, body: undefined };
    calls.push(call);
    req.end = (body) => {
      call.body = body;
      if (hang) {
        options.signal?.addEventListener('abort', () => {
          req.emit('error', Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' }));
        });
        return;
      }
      queueMicrotask(() => {
        if (fail) {
          req.emit('error', fail);
          return;
        }
        const res = new EventEmitter();
        res.statusCode = status;
        onResponse(res);
        for (const chunk of chunks) res.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        res.emit('end');
      });
    };
    return req;
  };
  return { request, calls };
}

test('httpsFetch sends the request and returns the status and the whole body', async () => {
  const { request, calls } = fakeRequest({ status: 200, chunks: ['{"ok":', 'true}'] });
  const res = await httpsFetch(
    'https://api.example/v1',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' },
    { request },
  );
  assert.equal(res.ok, true);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"ok":true}');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example/v1');
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(calls[0].options.headers, { 'content-type': 'application/json', 'content-length': 7 });
  assert.equal(calls[0].body, '{"a":1}');
});

test('httpsFetch gives Content-Length in bytes, not characters', async () => {
  const { request, calls } = fakeRequest();
  await httpsFetch('https://api.example/v1', { method: 'POST', body: '"é"' }, { request });
  assert.equal(calls[0].options.headers['content-length'], 4);
});

test('httpsFetch rejects a body larger than its cap and drops the request', async () => {
  const { request, calls } = fakeRequest({ chunks: ['12345', '67890', 'abc'] });
  let destroyed = null;
  const tracked = (...args) => {
    const req = request(...args);
    req.destroy = (err) => {
      destroyed = err;
    };
    return req;
  };
  await assert.rejects(
    httpsFetch('https://api.example/v1', { method: 'POST', body: '{}' }, { request: tracked, maxBytes: 8 }),
    { code: RESPONSE_TOO_LARGE },
  );
  assert.equal(calls.length, 1);
  assert.equal(destroyed?.code, RESPONSE_TOO_LARGE);

  const fits = fakeRequest({ chunks: ['1234', '5678'] });
  const res = await httpsFetch('https://api.example/v1', { method: 'POST', body: '{}' }, { request: fits.request, maxBytes: 8 });
  assert.equal(await res.text(), '12345678', 'a body exactly at the cap is read');
});

test('callResponses reports a response that is too large as an XaiError that may have been billed', async () => {
  const huge = fakeRequest({ chunks: ['x'.repeat(10)] });
  const capped = (url, init) => httpsFetch(url, init, { request: huge.request, maxBytes: 5 });
  await assert.rejects(
    callResponses({ apiKey: 'k', body: {}, fetchImpl: capped }),
    (err) => err instanceof XaiError && /too large to read/.test(err.message) && /may still have been billed/.test(err.message),
  );
});

test('httpsFetch reports a status outside 200-299 as not ok and still returns the body', async () => {
  for (const status of [301, 401, 429, 503]) {
    const { request } = fakeRequest({ status, chunks: ['{"error":"no"}'] });
    const res = await httpsFetch('https://api.example/v1', { method: 'POST', body: '{}' }, { request });
    assert.equal(res.ok, false, String(status));
    assert.equal(res.status, status);
    assert.equal(await res.text(), '{"error":"no"}');
  }
});

test('httpsFetch joins a character that arrives split across two chunks', async () => {
  const bytes = Buffer.from('"é…"');
  const { request } = fakeRequest({ chunks: [bytes.subarray(0, 2), bytes.subarray(2, 4), bytes.subarray(4)] });
  const res = await httpsFetch('https://api.example/v1', { method: 'POST', body: '{}' }, { request });
  assert.equal(await res.text(), '"é…"');
});

test('httpsFetch rejects with the error of a request that fails, or of one that cannot be made', async () => {
  const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  const { request } = fakeRequest({ fail: refused });
  await assert.rejects(httpsFetch('https://api.example/v1', { method: 'POST', body: '{}' }, { request }), refused);

  const invalid = new TypeError('Invalid URL');
  const throwing = () => {
    throw invalid;
  };
  await assert.rejects(httpsFetch('not a url', { method: 'POST', body: '{}' }, { request: throwing }), invalid);
});

test('httpsFetch passes the signal on, and an abort rejects with an AbortError', async () => {
  const { request, calls } = fakeRequest({ hang: true });
  const controller = new AbortController();
  const pending = httpsFetch('https://api.example/v1', { method: 'POST', body: '{}', signal: controller.signal }, { request });
  assert.equal(calls[0].options.signal, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('callResponses works through httpsFetch: a reply is parsed and a slow one ends at the caller\'s timer', async () => {
  const answered = fakeRequest({ chunks: ['{"output":[]}'] });
  const viaHttps = (request) => (url, init) => httpsFetch(url, init, { request });
  assert.deepEqual(await callResponses({ apiKey: 'k', body: { model: 'm' }, fetchImpl: viaHttps(answered.request) }), { output: [] });
  assert.equal(answered.calls[0].url, API_URL);
  assert.equal(answered.calls[0].options.headers.authorization, 'Bearer k');
  assert.equal(answered.calls[0].body, '{"model":"m"}');

  const silent = fakeRequest({ hang: true });
  await assert.rejects(
    callResponses({ apiKey: 'k', body: {}, fetchImpl: viaHttps(silent.request), timeoutMs: 20 }),
    (err) => err instanceof XaiError && /did not answer within/.test(err.message),
  );
});
