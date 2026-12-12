import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// These responses are hand-built from the shape documented at
// https://docs.grok.com/developers/tools/x-search and the Responses API reference.
// They are not recordings of real API traffic, and the posts in them do not exist.

export function post(n, overrides = {}) {
  const id = `19900000000000000${String(n).padStart(2, '0')}`;
  return {
    url: `https://x.com/dev_${n}/status/${id}`,
    author: `dev_${n}`,
    posted_at: '2026-12-01',
    excerpt: `example post number ${n}`,
    kind: 'bug',
    summary: `Summary of post ${n}.`,
    confidence: 'high',
    ...overrides,
  };
}

export function idOf(n) {
  return `19900000000000000${String(n).padStart(2, '0')}`;
}

export function fakeResponse({ payload, text, citedUrls = [], topLevelCitations = [], usage, costTicks } = {}) {
  return {
    id: 'resp_test',
    object: 'response',
    output: [
      { type: 'custom_tool_call', name: 'x_keyword_search', input: '{"query":"example"}' },
      {
        type: 'message',
        role: 'assistant',
        content: [
          {
            type: 'output_text',
            text: text ?? JSON.stringify(payload),
            annotations: citedUrls.map((url) => ({ type: 'url_citation', url })),
          },
        ],
      },
    ],
    citations: topLevelCitations,
    usage: {
      input_tokens: 1200,
      output_tokens: 300,
      ...(costTicks === undefined ? {} : { cost_in_usd_ticks: costTicks }),
      server_side_tool_usage_details: usage ?? { x_search_calls: 2, x_posts_fetched: 44, x_users_fetched: 3 },
    },
  };
}

/** A fetch stand-in that records calls and answers each one from a queue (the last entry repeats). */
export function fakeFetch(...responses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const next = responses.length > 1 ? responses.shift() : responses[0];
    if (next instanceof Error) throw next;
    const status = next?.status ?? 200;
    const body = next?.rawBody ?? JSON.stringify(next?.json ?? next);
    return { ok: status >= 200 && status < 300, status, text: async () => body };
  };
  return { fetchImpl, calls };
}

export async function tempDir(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'grapevine-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * A saveState stand-in. The first save for which `pauseWhen` is true waits until `signal`
 * aborts, then writes through `realSave`. That is a cancel arriving while the seen list is saved.
 */
export function pauseSaveUntilAbort(realSave, pauseWhen = () => true) {
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  let used = false;
  const saveState = async (dir, state, signal) => {
    if (!used && pauseWhen(state)) {
      used = true;
      markStarted();
      if (!signal?.aborted) {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      }
    }
    return realSave(dir, state);
  };
  return { saveState, started };
}
