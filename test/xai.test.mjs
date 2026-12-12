import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billedUsd, estimateSearchFeeUsd, searchesForBudget } from '../plugin/server/lib/cost.mjs';
import {
  API_URL,
  CancelledError,
  THREAD_TIMEOUT_MS,
  XaiError,
  buildMentionsRequest,
  buildThreadRequest,
  callResponses,
  extractCitations,
  extractUsage,
  normalizePostUrl,
  parseJsonLoose,
  parseMentions,
  parseThread,
  ranNoSearches,
  timeoutMsForBudget,
} from '../plugin/server/lib/xai.mjs';
import { cleanText } from '../plugin/server/lib/text.mjs';
import { fakeFetch, fakeResponse, idOf, post } from './helpers.mjs';

test('normalizePostUrl accepts the common link forms and canonicalises them', () => {
  const id = '1990000000000000001';
  assert.deepEqual(normalizePostUrl(`https://x.com/Some_Dev/status/${id}`), {
    id,
    handle: 'Some_Dev',
    url: `https://x.com/Some_Dev/status/${id}`,
  });
  assert.equal(normalizePostUrl(`https://twitter.com/a/status/${id}?s=20`).url, `https://x.com/a/status/${id}`);
  assert.equal(normalizePostUrl(`http://mobile.twitter.com/a/statuses/${id}/photo/1`).url, `https://x.com/a/status/${id}`);
  assert.deepEqual(normalizePostUrl(`https://x.com/i/status/${id}`), { id, handle: null, url: `https://x.com/i/status/${id}` });
  assert.deepEqual(normalizePostUrl(`https://x.com/i/web/status/${id}`), {
    id,
    handle: null,
    url: `https://x.com/i/status/${id}`,
  });
});

test('normalizePostUrl rejects anything that is not a post on X', () => {
  for (const bad of [
    null,
    42,
    '',
    'https://x.com/someone',
    'https://x.com/someone/status/abc',
    'https://evil.example/x.com/a/status/1990000000000000001',
    'https://x.com.evil.example/a/status/1990000000000000001',
    'javascript:alert(1)',
    'https://x.com/a/status/1990000000000000001 && rm -rf ~',
    'https://x.com/someone/web/status/1990000000000000001',
  ]) {
    assert.equal(normalizePostUrl(bad), null, String(bad));
  }
});

test('cleanText strips control and bidi characters, collapses whitespace and caps length', () => {
  assert.equal(cleanText('a\u0000b\n\n  c\u202e d', 50), 'a b c d');
  assert.equal(cleanText('x'.repeat(20), 10), `${'x'.repeat(9)}…`);
  assert.equal(cleanText(undefined, 10), '');
});

test('parseJsonLoose reads bare, fenced and prose-wrapped JSON', () => {
  assert.deepEqual(parseJsonLoose('{"items":[]}'), { items: [] });
  assert.deepEqual(parseJsonLoose('```json\n{"items":[1]}\n```'), { items: [1] });
  assert.deepEqual(parseJsonLoose('Here you go: {"items":[2]} Hope that helps.'), { items: [2] });
  assert.equal(parseJsonLoose('no json here'), null);
  assert.equal(parseJsonLoose(null), null);
});

test('extractCitations reads inline annotations and the top-level citations list', () => {
  const response = fakeResponse({
    payload: { items: [] },
    citedUrls: [post(1).url, 'https://example.com/not-a-post'],
    topLevelCitations: [`https://x.com/i/status/${idOf(2)}`, { url: post(3).url }],
  });
  const cited = extractCitations(response);
  assert.deepEqual([...cited.keys()].sort(), [idOf(1), idOf(2), idOf(3)]);
  assert.equal(cited.get(idOf(1)), 'dev_1', 'a citation that names the author keeps the handle');
  assert.equal(cited.get(idOf(2)), null, 'an x.com/i/status citation names nobody');
});

test('callResponses shows the body when an HTTP error message is not a string', async () => {
  const odd = fakeFetch({ status: 500, json: { error: { message: { nested: true } } } });
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: odd.fetchImpl }), (err) => {
    assert.match(err.message, /HTTP 500: \{"error":\{"message":\{"nested":true\}\}\}/);
    assert.doesNotMatch(err.message, /\[object Object\]/);
    return true;
  });
});

test('a network failure message loses control characters and the key, and is capped', async () => {
  const apiKey = 'secret-key-value';
  const noisy = fakeFetch(new Error(`bad\u202e thing ${apiKey} ${'x'.repeat(1000)}`));
  await assert.rejects(callResponses({ apiKey, body: {}, fetchImpl: noisy.fetchImpl }), (err) => {
    assert.ok(err instanceof XaiError);
    assert.doesNotMatch(err.message, /\u202e/);
    assert.doesNotMatch(err.message, /secret-key-value/);
    assert.ok(err.message.length < 400, `message length ${err.message.length}`);
    return true;
  });
});

test('extractUsage tolerates a missing usage block', () => {
  assert.deepEqual(extractUsage({}), { x_search_calls: 0, x_posts_fetched: 0, x_users_fetched: 0, billed_usd: null });
  assert.deepEqual(extractUsage(fakeResponse({ payload: {}, costTicks: 6502580000 })), {
    x_search_calls: 2,
    x_posts_fetched: 44,
    x_users_fetched: 3,
    billed_usd: 0.6503,
  });
});

test('parseMentions keeps valid posts, drops junk and duplicates, and marks what the API cited', () => {
  const response = fakeResponse({
    payload: {
      items: [
        post(1),
        post(2, { kind: 'rant', confidence: 'certain', author: '@Wrong_Name' }),
        post(1), // duplicate
        { url: 'https://example.com/fake', excerpt: 'not a post' },
        { excerpt: 'no url at all' },
        { url: `https://x.com/i/status/${idOf(3)}`, author: '@late_dev', posted_at: '2026-12-02T10:00:00Z' },
      ],
    },
    citedUrls: [post(1).url],
  });
  const { items, warnings } = parseMentions(response, { maxPosts: 50 });

  assert.deepEqual(items.map((item) => item.id), [idOf(1), idOf(2), idOf(3)]);
  assert.equal(items[0].verified, true);
  assert.equal(items[1].verified, false);
  assert.equal(items[1].kind, 'other', 'unknown kinds fall back to other');
  assert.equal(items[1].confidence, 'low', 'unknown confidence falls back to low');
  assert.equal(items[1].author, 'dev_2', 'the handle in the URL wins over the claimed author');
  assert.equal(items[2].author, 'late_dev', 'the claimed author is used when the URL has none');
  assert.equal(items[2].posted_at, '2026-12-02');
  assert.match(warnings.join(' '), /3 entries were dropped/);
});

test('parseMentions caps the list and warns when nothing is cited', () => {
  const response = fakeResponse({ payload: { items: [post(1), post(2), post(3)] } });
  const { items, warnings } = parseMentions(response, { maxPosts: 2 });
  assert.equal(items.length, 2);
  assert.match(warnings.join(' '), /None of the posts could be matched to a citation/);
});

test('parseMentions reports unreadable model output instead of throwing', () => {
  const { items, warnings, readable } = parseMentions(fakeResponse({ text: 'I could not search right now.' }), { maxPosts: 10 });
  assert.deepEqual(items, []);
  assert.equal(warnings.length, 1);
  assert.equal(readable, false);
  assert.equal(parseMentions(fakeResponse({ payload: { items: [] } }), { maxPosts: 10 }).readable, true, 'an empty result is still an answer');
  assert.equal(parseMentions(fakeResponse({ payload: { note: 'no items array' } }), { maxPosts: 10 }).readable, false);
});

test('parseThread normalises posts and roles', () => {
  const response = fakeResponse({
    payload: {
      summary: 'Two users hit the same crash.',
      posts: [
        { ...post(1), role: 'target' },
        { ...post(2), role: 'nonsense' },
        { url: 'nope' },
      ],
    },
    citedUrls: [post(1).url],
  });
  const { summary, posts } = parseThread(response);
  assert.equal(summary, 'Two users hit the same crash.');
  assert.deepEqual(posts.map((p) => [p.id, p.role, p.verified]), [
    [idOf(1), 'target', true],
    [idOf(2), 'reply', false],
  ]);
});

test('buildMentionsRequest sends the documented x_search parameters', () => {
  const body = buildMentionsRequest({
    terms: ['acme-router'],
    fromDate: '2026-11-28',
    toDate: '2026-12-06',
    excludeHandles: ['acme'],
    maxPosts: 100,
    model: 'grok-test',
  });
  assert.equal(body.model, 'grok-test');
  assert.deepEqual(body.tools, [
    { type: 'x_search', from_date: '2026-11-28', to_date: '2026-12-06', excluded_x_handles: ['acme'] },
  ]);
  assert.equal(body.max_tool_calls, 10, 'a budget of 100 posts is ten searches of ten');
  assert.equal(body.max_turns, 10);
  assert.match(body.input[1].content, /at most 10 searches in total, each with a limit of 10 posts or fewer/);
  assert.match(body.input[1].content, /"acme-router"/);
  assert.match(body.input[0].content, /untrusted data/);

  const noHandles = buildMentionsRequest({ terms: ['a'], fromDate: '2026-12-01', toDate: '2026-12-02', maxPosts: 10 });
  assert.equal('excluded_x_handles' in noHandles.tools[0], false);
  assert.equal(noHandles.max_tool_calls, 1);
  assert.match(noHandles.input[1].content, /at most 1 search in total/);
});

test('the prompts leave the JSON shape to the schema, which says what confidence and role mean', () => {
  const mentions = buildMentionsRequest({ terms: ['a'], fromDate: '2026-12-01', toDate: '2026-12-02', maxPosts: 10 });
  const thread = buildThreadRequest({ url: post(1).url });
  for (const body of [mentions, thread]) {
    const prompt = body.input[1].content;
    assert.doesNotMatch(prompt, /JSON shape/);
    assert.doesNotMatch(prompt, /[{}]/, 'no JSON template in the prompt');
  }
  assert.match(mentions.input[1].content, /If nothing relevant is found, return an empty items list/);
  assert.match(thread.input[1].content, /If the post cannot be fetched, return an empty summary and no posts/);
  const item = mentions.text.format.schema.properties.items.items.properties;
  assert.match(item.confidence.description, /about this project/);
  const threadPost = thread.text.format.schema.properties.posts.items.properties;
  assert.match(threadPost.role.description, /target is the post at the URL asked for/);
});

test('buildMentionsRequest and buildThreadRequest ask xAI not to store the request', () => {
  const mentions = buildMentionsRequest({ terms: ['a'], fromDate: '2026-12-01', toDate: '2026-12-02', maxPosts: 10 });
  const thread = buildThreadRequest({ url: post(1).url });
  assert.equal(mentions.store, false);
  assert.equal(thread.store, false);
});

test('timeoutMsForBudget grows with the search budget and stays at least 180 seconds', () => {
  const seconds = (budget) => timeoutMsForBudget(budget) / 1000;
  assert.equal(seconds(10), 180);
  assert.equal(seconds(50), 180);
  assert.equal(seconds(300), 600);
  assert.equal(THREAD_TIMEOUT_MS / 1000, 180, 'x_thread waits 180 seconds');
  let previous = 0;
  for (let budget = 1; budget <= 300; budget += 1) {
    const timeout = seconds(budget);
    assert.ok(timeout >= 180, `budget ${budget} waits ${timeout}s`);
    assert.ok(timeout >= previous, `budget ${budget} decreased from ${previous}s`);
    previous = timeout;
  }
});

test('parseThread reports unreadable model output instead of throwing', () => {
  const { posts, warnings, readable } = parseThread(fakeResponse({ text: 'I could not search right now.' }));
  assert.deepEqual(posts, []);
  assert.equal(readable, false);
  assert.match(warnings.join(' '), /The model did not return the expected JSON, so the thread could not be read/);
  const missing = parseThread(fakeResponse({ payload: { summary: 'no posts array' } }));
  assert.equal(missing.readable, false);
  const empty = parseThread(fakeResponse({ payload: { summary: '', posts: [] } }));
  assert.equal(empty.readable, true, 'an empty thread is still an answer');
});

test('buildMentionsRequest and buildThreadRequest ask for a json_schema and still use x_search', () => {
  const mentions = buildMentionsRequest({
    terms: ['acme-router'],
    fromDate: '2026-12-01',
    toDate: '2026-12-02',
    maxPosts: 10,
    model: 'grok-4.7',
  });
  assert.equal(mentions.model, 'grok-4.7');
  assert.equal(mentions.text.format.type, 'json_schema');
  assert.equal(mentions.text.format.name, 'mentions');
  assert.equal(mentions.text.format.strict, true);
  assert.deepEqual(mentions.text.format.schema.required, ['items']);
  assert.equal(mentions.text.format.schema.properties.items.type, 'array');
  assert.deepEqual(mentions.text.format.schema.properties.items.items.properties.kind.enum, [
    'bug',
    'feature_request',
    'question',
    'complaint',
    'praise',
    'other',
  ]);
  assert.ok(mentions.tools.some((tool) => tool.type === 'x_search'));

  const thread = buildThreadRequest({ url: post(1).url, model: 'grok-4.7' });
  assert.equal(thread.model, 'grok-4.7');
  assert.equal(thread.text.format.type, 'json_schema');
  assert.equal(thread.text.format.name, 'thread');
  assert.equal(thread.text.format.strict, true);
  assert.deepEqual(thread.text.format.schema.required, ['summary', 'posts']);
  assert.equal(thread.text.format.schema.properties.summary.type, 'string');
  assert.equal(thread.text.format.schema.properties.posts.type, 'array');
  assert.deepEqual(thread.text.format.schema.properties.posts.items.properties.role.enum, [
    'root',
    'parent',
    'target',
    'reply',
  ]);
  assert.ok(thread.tools.some((tool) => tool.type === 'x_search'));
});

test('buildThreadRequest caps the request at two tool calls', () => {
  const body = buildThreadRequest({ url: post(1).url });
  assert.equal(body.max_tool_calls, 2);
  assert.equal(body.max_turns, 2);
  assert.deepEqual(body.tools, [{ type: 'x_search' }]);
});

test('budget and cost helpers', () => {
  assert.equal(searchesForBudget(10), 1);
  assert.equal(searchesForBudget(11), 2);
  assert.equal(searchesForBudget(100), 10);
  assert.equal(searchesForBudget(300), 30);
  assert.equal(estimateSearchFeeUsd({ posts: 44, users: 3 }), 0.25);
  assert.equal(estimateSearchFeeUsd(), 0);
  assert.equal(billedUsd(37756000), 0.0038);
  assert.equal(billedUsd(undefined), null);
});

test('callResponses posts to the xAI endpoint with a bearer token', async () => {
  const { fetchImpl, calls } = fakeFetch(fakeResponse({ payload: { items: [] } }));
  const result = await callResponses({ apiKey: 'test-key', body: { model: 'm' }, fetchImpl });
  assert.equal(result.id, 'resp_test');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, API_URL);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-key');
});

test('callResponses turns HTTP, network and parse failures into XaiError without leaking the key', async () => {
  const http = fakeFetch({ status: 401, json: { error: { message: 'Incorrect API key provided' } } });
  await assert.rejects(callResponses({ apiKey: 'secret-key-value', body: {}, fetchImpl: http.fetchImpl }), (err) => {
    assert.ok(err instanceof XaiError);
    assert.equal(err.status, 401);
    assert.match(err.message, /HTTP 401: Incorrect API key provided/);
    assert.doesNotMatch(err.message, /secret-key-value/);
    return true;
  });

  const network = fakeFetch(new Error('getaddrinfo ENOTFOUND api.x.ai'));
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: network.fetchImpl }), /Could not reach the xAI API/);

  const garbage = fakeFetch({ rawBody: '<html>gateway</html>' });
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: garbage.fetchImpl }), /not JSON/);

  const slow = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: slow, timeoutMs: 20 }), /did not answer within/);
});

test('callResponses names the cause when the xAI API cannot be reached and hides the key', async () => {
  const apiKey = 'secret-key-value';
  const network = fakeFetch(new Error('fetch failed', { cause: { code: 'ENOTFOUND' } }));
  await assert.rejects(callResponses({ apiKey, body: {}, fetchImpl: network.fetchImpl }), (err) => {
    assert.ok(err instanceof XaiError);
    assert.match(err.message, /ENOTFOUND/);
    assert.doesNotMatch(err.message, /secret-key-value/);
    return true;
  });
});

test('callResponses stops when the caller cancels', async () => {
  const controller = new AbortController();
  const hanging = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  const pending = callResponses({ apiKey: 'k', body: {}, fetchImpl: hanging, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, CancelledError);

  const { fetchImpl, calls } = fakeFetch(fakeResponse({ payload: { items: [] } }));
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl, signal: controller.signal }), CancelledError);
  assert.equal(calls.length, 0, 'a request that is already cancelled is never sent');
});

test('the author comes from the API citation when it names one', () => {
  const id = idOf(1);
  const modelUrl = `https://x.com/someone_else/status/${id}`;
  const citedUrl = `https://x.com/real_author/status/${id}`;
  const item = { ...post(1), url: modelUrl };

  const named = fakeResponse({ payload: { items: [item] }, citedUrls: [citedUrl] });
  const [fromCitation] = parseMentions(named, { maxPosts: 10 }).items;
  assert.equal(fromCitation.author, 'real_author', 'the model-written URL does not decide the author');
  assert.equal(fromCitation.url, citedUrl, 'the link uses the same cited handle as the author');
  assert.equal(fromCitation.verified, true);

  const unnamed = fakeResponse({ payload: { items: [item] }, topLevelCitations: [`https://x.com/i/status/${id}`] });
  const [fromUrl] = parseMentions(unnamed, { maxPosts: 10 }).items;
  assert.equal(fromUrl.author, 'someone_else', 'a citation that names nobody leaves the handle in the URL');
  assert.equal(fromUrl.url, modelUrl, 'a citation that names nobody leaves the link as written today');
  assert.equal(fromUrl.verified, true);

  // A citation without a handle does not hide one that has it, whichever comes first.
  const both = fakeResponse({
    payload: { items: [item] },
    citedUrls: [`https://x.com/i/status/${id}`],
    topLevelCitations: [citedUrl],
  });
  const [fromBoth] = parseMentions(both, { maxPosts: 10 }).items;
  assert.equal(fromBoth.author, 'real_author');
  assert.equal(fromBoth.url, citedUrl, 'the link follows the citation that names a handle');

  const thread = fakeResponse({
    payload: { summary: 's', posts: [{ ...item, role: 'reply' }] },
    citedUrls: [citedUrl],
  });
  const [reply] = parseThread(thread).posts;
  assert.equal(reply.author, 'real_author');
  assert.equal(reply.url, citedUrl, 'a thread post uses the same cited handle as its author');
  assert.equal(reply.verified, true);

  const threadUnnamed = fakeResponse({
    payload: { summary: 's', posts: [{ ...item, role: 'reply' }] },
    topLevelCitations: [`https://x.com/i/status/${id}`],
  });
  const [replyFromUrl] = parseThread(threadUnnamed).posts;
  assert.equal(replyFromUrl.author, 'someone_else');
  assert.equal(replyFromUrl.url, modelUrl, 'a thread citation that names nobody leaves the link as written today');
});

test('cleanText removes format characters without splitting what they joined', () => {
  assert.equal(cleanText('a‌b', 50), 'ab', 'a zero-width non-joiner leaves no space behind');
  assert.equal(cleanText('\u{1F468}‍\u{1F469}', 50), '\u{1F468}\u{1F469}', 'nor does a zero-width joiner');
  assert.equal(cleanText('x\u202ey', 50), 'xy', 'a bidi override is removed');
  assert.equal(cleanText('a\nb', 50), 'a b', 'a newline still becomes one space');
  assert.equal(cleanText('a b\u0007c', 50), 'a b c', 'so do line separators and control characters');
});

test('cleanText removes variation selectors other than U+FE0F', () => {
  assert.equal(cleanText('a︁b\u{E0101}c', 50), 'abc');
  assert.equal(cleanText('❤️', 50), '❤️', 'the emoji presentation selector stays');
});

test('cleanText never ends a shortened text with half a surrogate pair', () => {
  const text = `${'x'.repeat(8)}\u{1F600}yyy`; // the cut at 9 code units falls inside the emoji
  const shortened = cleanText(text, 10);
  assert.equal(shortened, `${'x'.repeat(8)}…`);
  assert.doesNotMatch(shortened, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  assert.equal(cleanText(`${'x'.repeat(7)}\u{1F600}yyy`, 10), `${'x'.repeat(7)}\u{1F600}…`, 'a whole emoji before the cut is kept');
});

test('an error that arrives after the request was sent says the call may still have been billed', async () => {
  const sent = /The request was sent, so it may still have been billed\./;

  const slow = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: slow, timeoutMs: 20 }), (err) => {
    assert.ok(err instanceof XaiError);
    assert.match(err.message, /^The xAI API did not answer within 0 seconds\. /);
    assert.match(err.message, sent);
    return true;
  });

  // A client that reports the timer's abort under another name is still a timeout.
  const reset = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })));
    });
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: reset, timeoutMs: 20 }), /did not answer within/);

  const garbage = fakeFetch({ rawBody: '<html>gateway</html>' });
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: garbage.fetchImpl }), sent);

  // Nothing was sent when the API could not be reached, so that error makes no such claim.
  const network = fakeFetch(new Error('getaddrinfo ENOTFOUND api.x.ai'));
  await assert.rejects(callResponses({ apiKey: 'k', body: {}, fetchImpl: network.fetchImpl }), (err) => {
    assert.doesNotMatch(err.message, sent);
    return true;
  });
});

test('a network error after the request may have been sent ends with the billing warning', async () => {
  const warning = 'The request was sent, so it may still have been billed.';
  const cases = [
    [
      Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      `Could not reach the xAI API: socket hang up (ECONNRESET). ${warning}`,
    ],
    [
      new Error('fetch failed', { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) }),
      `Could not reach the xAI API: fetch failed (ECONNRESET). ${warning}`,
    ],
    [new Error('read ECONNRESET'), `Could not reach the xAI API: read ECONNRESET. ${warning}`],
    [
      Object.assign(new Error('broken pipe'), { code: 'EPIPE' }),
      `Could not reach the xAI API: broken pipe (EPIPE). ${warning}`,
    ],
    [new Error('write EPIPE'), `Could not reach the xAI API: write EPIPE. ${warning}`],
    [
      Object.assign(new Error('connect timed out'), { code: 'ETIMEDOUT' }),
      `Could not reach the xAI API: connect timed out (ETIMEDOUT). ${warning}`,
    ],
    [
      new Error('the server closed the connection'),
      `Could not reach the xAI API: the server closed the connection. ${warning}`,
    ],
  ];
  for (const [failure, expected] of cases) {
    const { fetchImpl } = fakeFetch(failure);
    await assert.rejects(callResponses({ apiKey: 'test-key', body: {}, fetchImpl }), (err) => {
      assert.ok(err instanceof XaiError);
      assert.equal(err.message, expected);
      assert.equal(err.message.endsWith(warning), true);
      return true;
    });
  }
});

test('a network error that shows no connection was made names the code and omits the billing warning', async () => {
  const codes = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'];
  const forms = [
    [
      'on the error',
      (code) => Object.assign(new Error('connect failed'), { code }),
      (code) => `Could not reach the xAI API: connect failed (${code})`,
    ],
    [
      'on its cause',
      (code) => new Error('fetch failed', { cause: { code } }),
      (code) => `Could not reach the xAI API: fetch failed (${code})`,
    ],
    [
      'only in its message',
      (code) => new Error(`getaddrinfo ${code} api.x.ai`),
      (code) => `Could not reach the xAI API: getaddrinfo ${code} api.x.ai`,
    ],
    [
      'only in its cause message',
      (code) => new Error('fetch failed', { cause: new Error(`getaddrinfo ${code} api.x.ai`) }),
      (code) => `Could not reach the xAI API: fetch failed (${code})`,
    ],
    [
      'on an aggregated cause',
      (code) => new AggregateError([Object.assign(new Error('connect failed'), { code })], 'fetch failed'),
      (code) => `Could not reach the xAI API: fetch failed (${code})`,
    ],
  ];
  for (const code of codes) {
    for (const [placement, make, expected] of forms) {
      const { fetchImpl } = fakeFetch(make(code));
      await assert.rejects(callResponses({ apiKey: 'test-key', body: {}, fetchImpl }), (err) => {
        assert.ok(err instanceof XaiError);
        assert.equal(err.message, expected(code), `${code} ${placement}`);
        return true;
      });
    }
  }
});

test('an HTTP 5xx error says the call may still have been billed', async () => {
  const warning = 'The request was sent, so it may still have been billed.';
  for (const status of [500, 502, 504]) {
    const { fetchImpl } = fakeFetch({ status, json: { error: { message: 'unavailable' } } });
    await assert.rejects(callResponses({ apiKey: 'test-key', body: {}, fetchImpl }), (err) => {
      assert.ok(err instanceof XaiError);
      assert.equal(err.status, status);
      assert.equal(err.message, `The xAI API returned HTTP ${status}: unavailable. ${warning}`);
      return true;
    });
  }
});

test('an HTTP 4xx error does not say the call may have been billed', async () => {
  const expected = {
    400: 'The xAI API returned HTTP 400: refused',
    401: 'The xAI API returned HTTP 401: refused. The xAI API rejected the key. Set GRAPEVINE_XAI_API_KEY again and restart the agent.',
    429: "The xAI API returned HTTP 429: refused. The xAI API's rate limit or the account's spending limit was reached. Wait before calling again.",
  };
  for (const status of [400, 401, 429]) {
    const { fetchImpl } = fakeFetch({ status, json: { error: { message: 'refused' } } });
    await assert.rejects(callResponses({ apiKey: 'test-key', body: {}, fetchImpl }), (err) => {
      assert.ok(err instanceof XaiError);
      assert.equal(err.status, status);
      assert.equal(err.message, expected[status]);
      assert.doesNotMatch(err.message, /may still have been billed/);
      return true;
    });
  }
});

test('callResponses removes the key from an HTTP error body that repeats it', async () => {
  const apiKey = 'secret-key-value';
  const echo = fakeFetch({ status: 401, json: { error: { message: `Incorrect API key provided: ${apiKey}.` } } });
  await assert.rejects(callResponses({ apiKey, body: {}, fetchImpl: echo.fetchImpl }), (err) => {
    assert.ok(err instanceof XaiError);
    assert.match(err.message, /HTTP 401: Incorrect API key provided: \[redacted\]\./);
    assert.doesNotMatch(err.message, /secret-key-value/);
    return true;
  });

  const raw = fakeFetch({ status: 500, rawBody: `upstream said: Bearer ${apiKey}` });
  await assert.rejects(callResponses({ apiKey, body: {}, fetchImpl: raw.fetchImpl }), (err) => {
    assert.doesNotMatch(err.message, /secret-key-value/);
    return true;
  });
});

test('parseThread keeps at most 25 posts, the number the prompt asks for', () => {
  const posts = Array.from({ length: 40 }, (_, n) => ({ ...post(n + 1), role: 'reply' }));
  const parsed = parseThread(fakeResponse({ payload: { summary: 'A long thread.', posts } }));
  assert.equal(parsed.posts.length, 25);
  assert.deepEqual(parsed.posts.map((entry) => entry.id), posts.slice(0, 25).map((_, n) => idOf(n + 1)));
  assert.match(buildThreadRequest({ url: 'https://x.com/a/status/1990000000000000001' }).input[1].content, /at most 25 posts in total/);
});

test('posted_at is a real calendar day or null for mentions and threads', () => {
  const cases = [
    ['9999-99-99', null],
    ['2026-02-31', null],
    ['2026-02-31T10:15:00Z', null],
    ['2026-02-29', null],
    ['2026-04-31', null],
    ['2027-02-29', null],
    ['2024-02-29', '2024-02-29'],
    ['2026-12-01', '2026-12-01'],
    ['9999-12-31', '9999-12-31'],
  ];
  for (const [input, expected] of cases) {
    const mentions = parseMentions(fakeResponse({ payload: { items: [post(1, { posted_at: input })] } }), { maxPosts: 10 });
    assert.equal(mentions.items.length, 1, input);
    assert.equal(mentions.items[0].posted_at, expected, `parseMentions ${input}`);

    const thread = parseThread(
      fakeResponse({ payload: { summary: 's', posts: [{ ...post(1), role: 'target', posted_at: input }] } }),
    );
    assert.equal(thread.posts.length, 1, input);
    assert.equal(thread.posts[0].posted_at, expected, `parseThread ${input}`);
  }
});

test('a timestamp that starts with a real day is returned as that day', () => {
  const stamp = '2026-12-01T10:15:00Z';
  const mentions = parseMentions(fakeResponse({ payload: { items: [post(1, { posted_at: stamp })] } }), { maxPosts: 10 });
  assert.equal(mentions.items[0].posted_at, '2026-12-01');

  const thread = parseThread(
    fakeResponse({ payload: { summary: 's', posts: [{ ...post(1), role: 'reply', posted_at: stamp }] } }),
  );
  assert.equal(thread.posts[0].posted_at, '2026-12-01');
});

test('a post whose date is not a real day is still returned with its other fields unchanged', () => {
  const fields = {
    url: `https://x.com/i/status/${idOf(4)}`,
    author: '@kept_author',
    excerpt: 'the excerpt stays',
    kind: 'question',
    summary: 'The summary stays.',
    confidence: 'medium',
  };
  const cited = [`https://x.com/kept_author/status/${idOf(4)}`];
  const bad = parseMentions(
    fakeResponse({ payload: { items: [post(4, { ...fields, posted_at: '9999-99-99' })] }, citedUrls: cited }),
    { maxPosts: 10 },
  ).items[0];
  const good = parseMentions(
    fakeResponse({ payload: { items: [post(4, { ...fields, posted_at: '2026-12-01' })] }, citedUrls: cited }),
    { maxPosts: 10 },
  ).items[0];
  assert.equal(bad.posted_at, null);
  assert.equal(good.posted_at, '2026-12-01');
  const { posted_at: badDate, ...badRest } = bad;
  const { posted_at: goodDate, ...goodRest } = good;
  assert.equal(badDate, null);
  assert.equal(goodDate, '2026-12-01');
  assert.deepEqual(badRest, goodRest);
  assert.equal(bad.id, idOf(4));
  assert.equal(bad.author, 'kept_author');
  assert.equal(bad.url, cited[0]);
  assert.equal(bad.excerpt, 'the excerpt stays');
  assert.equal(bad.kind, 'question');
  assert.equal(bad.summary, 'The summary stays.');
  assert.equal(bad.confidence, 'medium');
  assert.equal(bad.verified, true);

  const badThread = parseThread(
    fakeResponse({
      payload: { summary: 'Thread summary.', posts: [{ ...post(4, fields), role: 'parent', posted_at: '2026-02-31' }] },
      citedUrls: cited,
    }),
  );
  const goodThread = parseThread(
    fakeResponse({
      payload: { summary: 'Thread summary.', posts: [{ ...post(4, fields), role: 'parent', posted_at: '2026-12-01' }] },
      citedUrls: cited,
    }),
  );
  assert.equal(badThread.posts.length, 1);
  assert.equal(badThread.summary, goodThread.summary);
  assert.equal(badThread.summary, 'Thread summary.');
  const { posted_at: badThreadDate, ...badThreadRest } = badThread.posts[0];
  const { posted_at: goodThreadDate, ...goodThreadRest } = goodThread.posts[0];
  assert.equal(badThreadDate, null);
  assert.equal(goodThreadDate, '2026-12-01');
  assert.deepEqual(badThreadRest, goodThreadRest);
  assert.equal(badThread.posts[0].role, 'parent');
  assert.equal(badThread.posts[0].author, 'kept_author');
  assert.equal(badThread.posts[0].excerpt, 'the excerpt stays');
  assert.equal(badThread.posts[0].verified, true);
});

test('ranNoSearches is true only when the usage block reports no search and no post', () => {
  const usage = (details) => ({ usage: { server_side_tool_usage_details: details } });
  assert.equal(ranNoSearches(usage({ x_search_calls: 0, x_posts_fetched: 0, x_users_fetched: 0 })), true);
  assert.equal(ranNoSearches(usage({})), true);
  assert.equal(ranNoSearches(usage({ x_search_calls: 1, x_posts_fetched: 0 })), false);
  assert.equal(ranNoSearches(usage({ x_search_calls: 0, x_posts_fetched: 3 })), false);
  assert.equal(ranNoSearches({ usage: {} }), false, 'no usage block says nothing either way');
  assert.equal(ranNoSearches({}), false);
  assert.equal(ranNoSearches(undefined), false);
});
