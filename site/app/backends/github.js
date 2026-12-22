// db.json in a private GitHub repo, through the contents API. Errors carry fixed sentences only,
// so the token can never end up in one.
import { parseDb, serialize, StoreError } from '../core.js';

export const CACHE_KEY = 'restaurants:cache:v2';
const API = 'https://api.github.com';
const RETRIES = 5;
const TIMEOUT_MS = 15_000;

export function toBase64(text) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(base64) {
  const binary = atob(base64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export const validRepo = (repo) => typeof repo === 'string' && /^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(repo);

export function createGitHubBackend({ repo, token, fetch, storage, clock, sleep, random = Math.random }) {
  const url = `${API}/repos/${repo}`;
  let state = readCache(); // {db, sha, etag, at}
  let writes = 0;
  let reads = 0;
  let kept = 0; // the newest read whose answer has been taken
  let closed = false;
  let trial = false; // during check(): nothing goes to storage until the store takes this backend

  function readCache() {
    try {
      const cache = JSON.parse(storage.getItem(CACHE_KEY));
      if (cache?.repo !== repo) return null;
      return { db: parseDb(cache.text), sha: cache.sha, etag: cache.etag, at: cache.at };
    } catch {
      return null;
    }
  }

  function keep(db, sha, etag) {
    state = { db, sha, etag, at: new Date(clock()).toISOString() };
    persist();
  }

  function persist() {
    if (closed || trial || !state) return;
    const { db, sha, etag, at } = state;
    try {
      storage.setItem(CACHE_KEY, JSON.stringify({ repo, text: serialize(db), sha, etag, at }));
    } catch {
      // No offline copy, nothing else lost.
    }
  }

  async function call(path, { method = 'GET', headers = {}, body } = {}) {
    let res;
    try {
      res = await fetch(`${url}${path}`, {
        method,
        body,
        cache: 'no-store',
        headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new StoreError('offline', 'You are offline. Nothing was saved.');
    }
    const limited = res.status === 429 ||
      (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')));
    if (limited) {
      const after = Number(res.headers.get('retry-after'));
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      const until = after ? clock() + after * 1000 : reset ? reset * 1000 : clock() + 60_000;
      const minutes = Math.max(1, Math.ceil((until - clock()) / 60_000));
      const error = new StoreError('busy', `GitHub is busy, try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
      error.until = until;
      throw error;
    }
    // The status lets Connect say whether it was the token or the repo.
    const denied = (message) => Object.assign(new StoreError('denied', message), { status: res.status });
    if (res.status === 401 || res.status === 404) throw denied('This link no longer works.');
    if (res.status === 403) throw denied(method === 'GET' ? 'This link no longer works.' : 'This link can read but not save.');
    if (res.status >= 500) throw new StoreError('failed', 'GitHub had a problem. Try again.');
    return res;
  }

  async function json(res) {
    try {
      return await res.json();
    } catch {
      throw new StoreError('offline', 'The connection dropped. Try again.');
    }
  }

  // Resolves to the state object, so a caller holds a db together with the sha it came with.
  async function fetchState() {
    const before = writes;
    const seq = ++reads;
    const base = state;
    // A save that finished, or a later read that answered, while we waited makes this answer old.
    const newest = () => writes === before && seq > kept && Boolean((kept = seq));
    const res = await call('/contents/db.json', { headers: base?.etag ? { 'if-none-match': base.etag } : {} });
    if (res.status === 304 && base) {
      if (newest()) keep(base.db, base.sha, base.etag);
      return state;
    }
    if (res.status !== 200) throw new StoreError('failed', 'GitHub gave an unexpected answer.');
    const file = await json(res);
    // Files over 1 MB come without content.
    const content = file.encoding === 'base64' ? file.content : (await json(await call(`/git/blobs/${file.sha}`))).content;
    let db;
    try {
      db = parseDb(fromBase64(content));
    } catch {
      throw new StoreError('failed', 'The shared list is damaged. It has been left as it is.');
    }
    if (newest()) keep(db, file.sha, res.headers.get('etag'));
    return state;
  }

  const load = async () => (await fetchState()).db;

  async function put(db, sha, message) {
    const body = JSON.stringify({ message, sha, content: toBase64(serialize(db)) });
    let saved;
    try {
      const res = await call('/contents/db.json', { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
      if (res.status === 409 || res.status === 422) return false;
      if (res.status !== 200 && res.status !== 201) {
        throw new StoreError('failed', 'GitHub gave an unexpected answer.');
      }
      saved = await json(res);
    } catch (error) {
      // No answer, or a server error: GitHub may have saved it all the same. A refusal did not.
      if (error.code !== 'denied' && error.code !== 'busy') error.unknown = true;
      throw error;
    }
    writes++;
    keep(db, saved.content?.sha, null);
    return true;
  }

  const unconfirmed = ({ code, until }) => {
    const error = new StoreError(code, 'Could not confirm it was saved. Check before trying again.');
    error.unconfirmed = true;
    if (until) error.until = until;
    return error;
  };

  // Actions carry their ids, so re-applying one that already landed changes nothing: that is how a save
  // whose answer was lost is recognised.
  async function commit(change, message) {
    let lost = null; // the error of a PUT that may or may not have been saved
    let lostPuts = 0;
    let lostReads = 0;
    const stillOpen = () => {
      if (!closed) return;
      throw lost ? unconfirmed(lost) : new StoreError('failed', 'The connection changed. Nothing was saved.');
    };
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (attempt) await sleep(100 * attempt + Math.floor(random() * 300));
      stillOpen();
      let base;
      try {
        base = await fetchState();
      } catch (error) {
        if (!lost) throw error;
        if (++lostReads < 3) continue;
        throw unconfirmed(error);
      }
      const { db, result } = change(base.db);
      if (db === base.db) return { db, result };
      stillOpen();
      try {
        if (await put(db, base.sha, message(result))) return { db, result };
      } catch (error) {
        if (!error.unknown) throw error;
        lost = error;
        if (++lostPuts > 2) break;
      }
    }
    if (lost) throw unconfirmed(lost);
    throw new StoreError('conflict', 'The other phone keeps saving. Try again.');
  }

  return {
    mode: 'github',
    repo,
    cached: () => state && { db: state.db, at: state.at },
    current: () => state?.db ?? null,
    load,
    commit,
    /** Proves the token can read and write, by saving the file back unchanged. */
    async check() {
      trial = true;
      for (let attempt = 0; attempt < 3; attempt++) {
        state = null;
        const db = await load();
        if (await put(db, state.sha, 'Check access')) return db;
      }
      throw new StoreError('conflict', 'The shared list is busy. Try again.');
    },
    /** The store has switched to this backend: keep its offline copy from now on. */
    activate() {
      trial = false;
      persist();
    },
    close() {
      closed = true;
    },
  };
}
