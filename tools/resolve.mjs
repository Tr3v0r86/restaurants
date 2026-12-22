// Run by the lookup Action in the data repo: `node tools/resolve.mjs path/to/db.json`.
// Prints counts only; nothing from the data ever reaches a log.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, serialize, validate } from '../site/app/core.js';
import { isAllowed, parseMapsUrl } from '../site/app/maps.js';

const MAX_HOPS = 5;
const TIMEOUT_MS = 8000;
const BATCH = 10; // links looked up in one run, all at once
const DEADLINE_MS = 60_000; // for the whole batch, well inside the workflow's limit

async function request(url, fetch, deadline) {
  for (let attempt = 0; ; attempt++) {
    try {
      const limit = AbortSignal.timeout(TIMEOUT_MS);
      const signal = deadline ? AbortSignal.any([limit, deadline]) : limit;
      const res = await fetch(url.href, { redirect: 'manual', signal });
      await res.body?.cancel();
      if (res.status < 500) return res;
      if (attempt) throw new Error(`server error ${res.status}`);
    } catch (error) {
      if (attempt) throw new Error(`network failure: ${error.message}`);
    }
  }
}

const NO_NAME = 'no name in this link; type the restaurant name on its own line instead';

export async function resolveLink(input, { fetch = globalThis.fetch, signal } = {}) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error('not a valid URL');
  }
  for (let hop = 0; ; hop++) {
    if (!isAllowed(url)) throw new Error('not an allowed Google Maps link');
    const parsed = parseMapsUrl(url);
    if (parsed.kind === 'place') return parsed;
    if (parsed.kind === 'list') throw new Error('this is a whole shared list; add the places one by one');
    if (parsed.kind === 'pin') throw new Error(NO_NAME);

    const res = await request(url, fetch, signal);
    if (![301, 302, 303, 307, 308].includes(res.status)) {
      throw new Error(res.status === 200 ? NO_NAME : `link returned status ${res.status}`);
    }
    if (hop === MAX_HOPS) throw new Error('too many redirects');
    const location = res.headers.get('location');
    if (!location) throw new Error('redirect with no destination');
    url = new URL(location, url);
  }
}

function sentence(message) {
  if (/no name/.test(message)) return 'This link has no name in it. Type the name instead.';
  if (/shared list/.test(message)) return 'This is a whole shared list. Add the places one by one.';
  if (/not an allowed|not a valid/.test(message)) return 'This is not a Google Maps link we can follow.';
  return 'The link could not be read. Type the name instead.';
}

/**
 * Looks up the first pending links in a db object. Every one tried ends as found or failed, so those
 * still pending (`left`) have not been tried. Returns the new db and counts.
 */
export async function resolveDb(db, { fetch, now = new Date(), rules = apply, deadline = DEADLINE_MS } = {}) {
  let next = validate(db);
  const counts = { found: 0, failed: 0 };
  const waiting = () => next.places.filter((p) => p.lookup === 'pending');
  const signal = AbortSignal.timeout(deadline);
  const tried = await Promise.all(waiting().slice(0, BATCH).map(async ({ id, url }) => {
    try {
      const { name, address, placeId } = await resolveLink(url, { fetch, signal });
      return { id, url, outcome: { ok: true, name, address, placeId } };
    } catch (error) {
      return { id, url, outcome: { ok: false, error: sentence(error.message) } };
    }
  }));
  for (let { id, url, outcome } of tried) {
    const settle = (result) => rules(next, { type: 'resolvePlace', id, url, outcome: result }, { me: null, now }).db;
    try {
      next = settle(outcome);
    } catch {
      // One bad answer fails that place only; the others are still saved.
      outcome = { ok: false, error: sentence('') };
      next = settle(outcome);
    }
    counts[outcome.ok ? 'found' : 'failed']++;
  }
  return { db: validate(next), ...counts, left: waiting().length };
}

export async function resolveFile(file, options) {
  const db = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const result = await resolveDb(db, options);
  if (result.found || result.failed) {
    await writeFile(`${file}.tmp`, serialize(result.db), 'utf8');
    await rename(`${file}.tmp`, file);
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) {
    console.error('usage: node tools/resolve.mjs <db.json>');
    process.exitCode = 1;
  } else {
    resolveFile(resolve(process.argv[2])).then(
      // The workflow runs again while the line ends in "left".
      ({ found, failed, left }) => console.log(`Looked up ${found}, ${failed} failed${left ? `, ${left} left` : ''}`),
      () => {
        console.error('db.json could not be read or is not valid; it was left untouched');
        process.exitCode = 1;
      },
    );
  }
}
