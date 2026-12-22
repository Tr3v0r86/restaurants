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
  let closed = false;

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
    if (closed) return;
    try {
      storage.setItem(CACHE_KEY, JSON.stringify({ repo, text: serialize(db), sha, etag, at: state.at }));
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
    if (res.status === 401 || res.status === 404) throw new StoreError('denied', 'This link no longer works.');
    if (res.status === 403) {
      throw new StoreError('denied', method === 'GET' ? 'This link no longer works.' : 'This link can read but not save.');
    }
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
    const base = state;
    const res = await call('/contents/db.json', { headers: base?.etag ? { 'if-none-match': base.etag } : {} });
    if (res.status === 304 && base) {
      if (writes === before) keep(base.db, base.sha, base.etag);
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
    // A save finished while we were reading: this answer may be older than it.
    if (writes === before) keep(db, file.sha, res.headers.get('etag'));
    return state;
  }

  const load = async () => (await fetchState()).db;

  async function put(db, sha, message) {
    const body = JSON.stringify({ message, sha, content: toBase64(serialize(db)) });
    const res = await call('/contents/db.json', { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
    if (res.status === 409 || res.status === 422) return false;
    if (res.status !== 200 && res.status !== 201) throw new StoreError('failed', 'GitHub gave an unexpected answer.');
    const saved = await json(res);
    writes++;
    keep(db, saved.content.sha, null);
    return true;
  }

  async function commit(change, message) {
    const stillOpen = () => {
      if (closed) throw new StoreError('failed', 'The connection changed. Nothing was saved.');
    };
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (attempt) await sleep(100 * attempt + Math.floor(random() * 300));
      stillOpen();
      const base = await fetchState();
      const { db, result } = change(base.db);
      if (db === base.db) return { db, result };
      stillOpen();
      if (await put(db, base.sha, message(result))) return { db, result };
    }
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
      for (let attempt = 0; attempt < 3; attempt++) {
        state = null;
        const db = await load();
        if (await put(db, state.sha, 'Check access')) return db;
      }
      throw new StoreError('conflict', 'The shared list is busy. Try again.');
    },
    close() {
      closed = true;
    },
  };
}
