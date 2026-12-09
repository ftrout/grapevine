import { lstat, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { cleanText, stripInvisible } from './text.mjs';

export const CONFIG_FILE = '.grapevine.json';

export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// A GitHub owner and repository name. The skills put this value into `gh --repo`, so nothing
// else gets through: no spaces, quotes or shell characters.
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
// A real config is a few hundred bytes. The cap keeps a wrong file from being read whole.
const MAX_CONFIG_BYTES = 64 * 1024;

export const LIMITS = {
  maxTerms: 10,
  maxTermLength: 100,
  maxHandles: 20, // API limit for excluded_x_handles
  minPosts: 10,
  maxPosts: 300,
  defaultPosts: 50,
};

export class InputError extends Error {}

/** Resolve and check a project directory passed in by the agent. */
export async function resolveProjectDir(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) {
    throw new InputError('project_dir must be an absolute path');
  }
  const resolved = path.resolve(dir);
  let info;
  try {
    info = await stat(resolved);
  } catch {
    throw new InputError(`project_dir does not exist: ${resolved}`);
  }
  if (!info.isDirectory()) throw new InputError(`project_dir is not a directory: ${resolved}`);
  return resolved;
}

/** Read `.grapevine.json` from the project directory. A missing file is an empty config. */
export async function loadConfig(projectDir) {
  const file = path.join(projectDir, CONFIG_FILE);
  let raw;
  try {
    // The config is a regular file in the project directory. A link would be read from wherever
    // it points, and a device or pipe might never end.
    const info = await lstat(file);
    if (info.isSymbolicLink()) throw new InputError(`${CONFIG_FILE} is a symbolic link. It must be a regular file.`);
    if (!info.isFile()) throw new InputError(`${CONFIG_FILE} is not a regular file`);
    if (info.size > MAX_CONFIG_BYTES) {
      throw new InputError(`${CONFIG_FILE} is larger than ${MAX_CONFIG_BYTES / 1024} KB`);
    }
    raw = await readFile(file, 'utf8');
  } catch (err) {
    if (err instanceof InputError) throw err;
    if (err.code === 'ENOENT') return {};
    throw new InputError(`Could not read ${CONFIG_FILE}: ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new InputError(`${CONFIG_FILE} is not valid JSON: ${err.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InputError(`${CONFIG_FILE} must contain a JSON object`);
  }
  return parsed;
}

export function normalizeTerms(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InputError('terms must be an array of strings');
  const terms = [];
  for (const entry of value) {
    if (typeof entry !== 'string') throw new InputError('terms must be an array of strings');
    // Terms go into the prompt and back to the agent, so invisible characters are dropped here
    // just as they are from post text.
    const term = stripInvisible(entry);
    if (!term) continue;
    if (term.length > LIMITS.maxTermLength) {
      throw new InputError(`each term must be at most ${LIMITS.maxTermLength} characters`);
    }
    if (!terms.includes(term)) terms.push(term);
  }
  if (terms.length > LIMITS.maxTerms) {
    throw new InputError(`at most ${LIMITS.maxTerms} terms are allowed`);
  }
  return terms;
}

export function normalizeHandles(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InputError('exclude_handles must be an array of strings');
  const handles = [];
  for (const entry of value) {
    if (typeof entry !== 'string') throw new InputError('exclude_handles must be an array of strings');
    const handle = entry.trim().replace(/^@/, '');
    if (!handle) continue;
    // Only the start of a bad entry is repeated: it can come from a file somebody else wrote.
    if (!HANDLE_RE.test(handle)) throw new InputError(`not a valid X handle: ${cleanText(entry, 30)}`);
    if (!handles.some((h) => h.toLowerCase() === handle.toLowerCase())) handles.push(handle);
  }
  if (handles.length > LIMITS.maxHandles) {
    throw new InputError(`at most ${LIMITS.maxHandles} handles can be excluded`);
  }
  return handles;
}

/** True when `value` is a real UTC calendar day. `Date.parse` accepts 2026-02-31 and rolls it into March. */
function isCalendarDate(value) {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** True when `value` is a string holding a real calendar day as YYYY-MM-DD. */
export function isIsoDate(value) {
  return typeof value === 'string' && DATE_RE.test(value) && isCalendarDate(value);
}

export function normalizeDate(value, name) {
  if (value === undefined || value === null || value === '') return null;
  if (!isIsoDate(value)) {
    throw new InputError(`${name} must be a date in YYYY-MM-DD format`);
  }
  return value;
}

/** The `repo` field of the config as `owner/name`, or null when the config has none. */
export function normalizeRepo(value) {
  if (value === undefined || value === null) return null;
  const name = typeof value === 'string' ? value.slice(value.indexOf('/') + 1) : '';
  if (typeof value !== 'string' || !REPO_RE.test(value) || name === '.' || name === '..') {
    throw new InputError(
      `"repo" in ${CONFIG_FILE} must be a GitHub repository written as owner/name, using only letters, digits, ".", "_" and "-"`,
    );
  }
  return value;
}

export function normalizeMaxPosts(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new InputError('max_posts must be a number');
  }
  return Math.min(LIMITS.maxPosts, Math.max(LIMITS.minPosts, Math.round(value)));
}

export function toIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDate(date);
}
