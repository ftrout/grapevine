import assert from 'node:assert/strict';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import {
  InputError,
  addDays,
  isIsoDate,
  loadConfig,
  normalizeHandles,
  normalizeMaxPosts,
  normalizeRepo,
  normalizeTerms,
} from '../plugin/server/lib/config.mjs';
import { MAX_STATE_BYTES, loadState, prune, saveState, withStateLock } from '../plugin/server/lib/state.mjs';
import { tempDir } from './helpers.mjs';

test('loadConfig: missing file is empty, bad JSON is an input error', async (t) => {
  const dir = await tempDir(t);
  assert.deepEqual(await loadConfig(dir), {});
  await writeFile(path.join(dir, '.grapevine.json'), '{ nope');
  await assert.rejects(loadConfig(dir), InputError);
  await writeFile(path.join(dir, '.grapevine.json'), '[]');
  await assert.rejects(loadConfig(dir), /must contain a JSON object/);
});

test('normalizers trim, de-duplicate and enforce limits', () => {
  assert.deepEqual(normalizeTerms(['  a   b ', 'a b', '', 'c']), ['a b', 'c']);
  assert.throws(() => normalizeTerms(Array.from({ length: 11 }, (_, i) => `t${i}`)), /at most 10 terms/);
  assert.throws(() => normalizeTerms(['x'.repeat(101)]), /at most 100 characters/);
  assert.deepEqual(normalizeHandles(['@Acme', 'acme', ' other_1 ']), ['Acme', 'other_1']);
  assert.throws(() => normalizeHandles(Array.from({ length: 21 }, (_, i) => `h${i}`)), /at most 20 handles/);
  assert.equal(normalizeMaxPosts(1), 10);
  assert.equal(normalizeMaxPosts(10_000), 300);
  assert.equal(normalizeMaxPosts(undefined), null);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('state round-trips, survives corruption and prunes old entries', async (t) => {
  const dir = await tempDir(t);
  assert.deepEqual(await loadState(dir), { version: 1, last_run: null, seen: {} });

  await saveState(dir, { version: 1, last_run: '2026-12-05', seen: { 111: '2026-12-05' } });
  assert.deepEqual(await loadState(dir), { version: 1, last_run: '2026-12-05', seen: { 111: '2026-12-05' } });

  await writeFile(path.join(dir, '.grapevine', 'seen.json'), 'not json');
  assert.deepEqual(await loadState(dir), { version: 1, last_run: null, seen: {} });

  const pruned = prune({ version: 1, last_run: null, seen: { old: '2026-01-01', recent: '2026-11-30', broken: 5 } }, '2026-12-05');
  assert.deepEqual(pruned.seen, { recent: '2026-11-30' });
});

test('loadState treats a seen array as empty state', async (t) => {
  const dir = await tempDir(t);
  await mkdir(path.join(dir, '.grapevine'));
  await writeFile(path.join(dir, '.grapevine', 'seen.json'), '{"version":1,"last_run":null,"seen":[]}');
  assert.deepEqual(await loadState(dir), { version: 1, last_run: null, seen: {} });
});

test('saveState leaves nothing but seen.json behind', async (t) => {
  const dir = await tempDir(t);
  await saveState(dir, { version: 1, last_run: null, seen: { 111: '2026-12-05' } });
  await saveState(dir, { version: 1, last_run: null, seen: { 222: '2026-12-05' } });
  assert.deepEqual(await readdir(path.join(dir, '.grapevine')), ['seen.json']);
});

test('withStateLock runs one call at a time per project and keeps going after a failure', async () => {
  const order = [];
  const first = withStateLock('/project', async () => {
    order.push('first starts');
    await new Promise((resolve) => setTimeout(resolve, 20));
    order.push('first ends');
  });
  const failing = withStateLock('/project', async () => {
    order.push('second');
    throw new Error('boom');
  });
  const last = withStateLock('/project', async () => {
    order.push('third');
    return 'done';
  });
  const elsewhere = withStateLock('/other-project', async () => order.push('other project'));

  await elsewhere;
  await first;
  await assert.rejects(failing, /boom/);
  assert.equal(await last, 'done');
  assert.deepEqual(order, ['first starts', 'other project', 'first ends', 'second', 'third']);
});

test('isIsoDate accepts only strings that are real calendar days', () => {
  for (const good of ['2026-12-07', '2028-02-29', '2026-01-01']) assert.equal(isIsoDate(good), true, good);
  for (const bad of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-12-7', '2026-12-07T00:00:00Z', ' 2026-12-07', '', 'yesterday', 20261207, null, undefined]) {
    assert.equal(isIsoDate(bad), false, String(bad));
  }
});

test('normalizeRepo accepts owner/name and rejects everything else', () => {
  assert.equal(normalizeRepo(undefined), null);
  assert.equal(normalizeRepo(null), null);
  for (const good of ['acme/router', 'a/b', 'Acme-Org/router.js', 'acme/_private-repo.v2']) assert.equal(normalizeRepo(good), good);
  for (const bad of ['', 'acme', 'acme/', '/router', 'a/b/c', 'acme/router ', 'acme/ro uter', 'acme/router;id', 'acme/$(id)', 'acme/`id`', '--repo/x', 'acme/.', 'acme/..', 'https://github.com/acme/router', 7, {}]) {
    assert.throws(() => normalizeRepo(bad), InputError, JSON.stringify(bad));
  }
});

test('terms lose invisible characters, and a bad handle is not repeated in full', () => {
  assert.deepEqual(normalizeTerms(['ac​me', 'acme‮', '\u{E0041}‍']), ['acme']);
  assert.throws(() => normalizeTerms([`${'x'.repeat(100)}​y`]), /at most 100 characters/, 'the length is checked on what is left');

  const long = `not a handle ${'z'.repeat(500)}`;
  assert.throws(
    () => normalizeHandles([long]),
    (err) => {
      assert.ok(err instanceof InputError);
      assert.match(err.message, /^not a valid X handle: not a handle z/);
      assert.ok(err.message.length < 60, `the message is short (${err.message.length} characters)`);
      return true;
    },
  );
});

test('loadConfig refuses a link, a folder and a file that is too large', async (t) => {
  const outside = await tempDir(t);
  await writeFile(path.join(outside, 'real.json'), '{"terms":["from-outside"]}');
  const linked = await tempDir(t);
  await symlink(path.join(outside, 'real.json'), path.join(linked, '.grapevine.json'));
  await assert.rejects(loadConfig(linked), (err) => err instanceof InputError && /is a symbolic link/.test(err.message));

  const folder = await tempDir(t);
  await mkdir(path.join(folder, '.grapevine.json'));
  await assert.rejects(loadConfig(folder), (err) => err instanceof InputError && /is not a regular file/.test(err.message));

  const large = await tempDir(t);
  await writeFile(path.join(large, '.grapevine.json'), JSON.stringify({ terms: ['a'], padding: 'x'.repeat(70_000) }));
  await assert.rejects(loadConfig(large), (err) => err instanceof InputError && /is larger than 64 KB/.test(err.message));
});

test('loadState keeps only a real last_run date and seen entries that are a post id with a real date', async (t) => {
  const dir = await tempDir(t);
  await mkdir(path.join(dir, '.grapevine'));
  const write = (state) => writeFile(path.join(dir, '.grapevine', 'seen.json'), JSON.stringify(state));

  await write({
    version: 1,
    last_run: '2026-12-01',
    seen: { '1990000000000000001': '2026-12-01', 'not-an-id': '2026-12-01', '1990000000000000002': 'zzzz', '1990000000000000003': 5, '1990000000000000004': '2026-02-30' },
  });
  assert.deepEqual(await loadState(dir), { version: 1, last_run: '2026-12-01', seen: { '1990000000000000001': '2026-12-01' } });

  for (const lastRun of ['1. text that sorts before any date', '2026-02-30', '2026-12-01 and more', 20261201, ['2026-12-01']]) {
    await write({ version: 1, last_run: lastRun, seen: {} });
    assert.equal((await loadState(dir)).last_run, null, JSON.stringify(lastRun));
  }
});

test('state behind a link is not read and not written', async (t) => {
  const outside = await tempDir(t);
  await writeFile(path.join(outside, 'seen.json'), JSON.stringify({ version: 1, last_run: '2026-12-01', seen: { 111: '2026-12-01' } }));
  const before = await readdir(outside);

  // The whole folder is a link. 'junction' lets Windows make it without special rights.
  const linkedDir = await tempDir(t);
  await symlink(outside, path.join(linkedDir, '.grapevine'), 'junction');
  assert.deepEqual(await loadState(linkedDir), { version: 1, last_run: null, seen: {} });
  await assert.rejects(saveState(linkedDir, { version: 1, last_run: null, seen: { 222: '2026-12-05' } }), /\.grapevine is a symbolic link/);
  assert.deepEqual(await readdir(outside), before, 'nothing was written through the link');

  // Only the file is a link.
  const linkedFile = await tempDir(t);
  await mkdir(path.join(linkedFile, '.grapevine'));
  await symlink(path.join(outside, 'seen.json'), path.join(linkedFile, '.grapevine', 'seen.json'));
  assert.deepEqual(await loadState(linkedFile), { version: 1, last_run: null, seen: {} });
});

test('state that is too large or not a regular file is not read, and a save replaces it', async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, '.grapevine', 'seen.json');
  await mkdir(path.dirname(file));
  const big = { version: 1, last_run: '2026-12-01', seen: { 111: '2026-12-01' }, padding: 'x'.repeat(MAX_STATE_BYTES) };
  await writeFile(file, JSON.stringify(big));
  assert.deepEqual(await loadState(dir), { version: 1, last_run: null, seen: {} });

  await saveState(dir, { version: 1, last_run: '2026-12-05', seen: { 222: '2026-12-05' } });
  assert.deepEqual(await loadState(dir), { version: 1, last_run: '2026-12-05', seen: { 222: '2026-12-05' } });
  assert.deepEqual(await readdir(path.dirname(file)), ['seen.json'], 'no temporary file is left behind');

  const folder = await tempDir(t);
  await mkdir(path.join(folder, '.grapevine', 'seen.json'), { recursive: true });
  assert.deepEqual(await loadState(folder), { version: 1, last_run: null, seen: {} });
});

test('prune drops dates in the future and keeps the newest entries when there are too many', () => {
  const dated = prune({ version: 1, last_run: null, seen: { today: '2026-12-05', tomorrow: '2026-12-06', later: '2026-12-07', never: '9999-12-31' } }, '2026-12-05');
  assert.deepEqual(Object.keys(dated.seen).sort(), ['today', 'tomorrow']);

  const seen = { oldest: '2026-11-01' };
  for (let n = 0; n < 5000; n += 1) seen[`id${n}`] = '2026-12-01';
  const capped = prune({ version: 1, last_run: null, seen }, '2026-12-05');
  assert.equal(Object.keys(capped.seen).length, 5000);
  assert.equal('oldest' in capped.seen, false, 'the oldest entry is the one that goes');
});
