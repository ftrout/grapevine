import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { addDays, isIsoDate } from './config.mjs';

// The only thing grapevine writes to disk: which post ids a project has already been shown,
// so the next digest lists only new ones. It lives at <project>/.grapevine/seen.json.
export const STATE_DIR = '.grapevine';
export const STATE_FILE = 'seen.json';

const MAX_ENTRIES = 5000;
const MAX_AGE_DAYS = 180;
const POST_ID_RE = /^\d{1,25}$/;
// A full file of MAX_ENTRIES entries is about 250 KB. The cap keeps a large file that somebody
// committed from being read whole and parsed on every call.
export const MAX_STATE_BYTES = 1024 * 1024;

function emptyState() {
  return { version: 1, last_run: null, seen: {} };
}

async function isSymlink(target) {
  try {
    return (await lstat(target)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Read the state. The file may have been written by somebody else (a repository can commit
 * one), so only what has the right shape is kept: `last_run` as a real date, and `seen` entries
 * whose key is a post id and whose value is a real date. Everything else is left behind.
 */
export async function loadState(projectDir) {
  const dir = path.join(projectDir, STATE_DIR);
  const file = path.join(dir, STATE_FILE);
  let parsed;
  try {
    // State that is a link lives somewhere else and is not this project's. Anything that is not
    // a regular file of a sensible size is not state this server wrote.
    if (await isSymlink(dir)) return emptyState();
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_STATE_BYTES) return emptyState();
    parsed = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    // Missing or corrupt state only costs a repeated digest, so start clean.
    return emptyState();
  }
  // An array is an object, so a `seen` list stored as [] would otherwise pass this check.
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof parsed.seen !== 'object' ||
    parsed.seen === null ||
    Array.isArray(parsed.seen)
  ) {
    return emptyState();
  }
  const seen = {};
  for (const [id, firstSeen] of Object.entries(parsed.seen)) {
    if (POST_ID_RE.test(id) && isIsoDate(firstSeen)) seen[id] = firstSeen;
  }
  return {
    version: 1,
    last_run: isIsoDate(parsed.last_run) ? parsed.last_run : null,
    seen,
  };
}

/** Drop the oldest entries so the file stays small. `today` is YYYY-MM-DD. */
export function prune(state, today) {
  const cutoff = addDays(today, -MAX_AGE_DAYS);
  // Entries are stamped with the day they were recorded, so none is later than today. One day
  // of slack covers a clock that was set back.
  const latest = addDays(today, 1);
  let entries = Object.entries(state.seen).filter(
    ([, firstSeen]) => isIsoDate(firstSeen) && firstSeen >= cutoff && firstSeen <= latest,
  );
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    entries = entries.slice(0, MAX_ENTRIES);
  }
  return { ...state, seen: Object.fromEntries(entries) };
}

export async function saveState(projectDir, state) {
  const dir = path.join(projectDir, STATE_DIR);
  // Writing through a link would put the file outside the project.
  if (await isSymlink(dir)) throw new Error(`${STATE_DIR} is a symbolic link`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, STATE_FILE);
  // A name of its own for every write: two writers that shared one would rename each other's file away.
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    // 'wx' creates the file and fails if anything, a link included, already has the name.
    await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

const locks = new Map();

/**
 * Run `fn` with the project's state to itself: calls for the same directory in this process wait
 * their turn, so a read-change-write of seen.json cannot interleave with another one.
 */
export function withStateLock(projectDir, fn) {
  const previous = locks.get(projectDir) ?? Promise.resolve();
  const run = previous.then(fn);
  // The queue must keep moving after a failure, so what waits on this turn never sees it reject.
  const tail = run.catch(() => {});
  locks.set(projectDir, tail);
  tail.then(() => {
    if (locks.get(projectDir) === tail) locks.delete(projectDir);
  });
  return run;
}
