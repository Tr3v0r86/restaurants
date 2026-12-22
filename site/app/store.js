// The only thing the page talks to. See docs/DATA.md.
import { apply, parseDb, serialize, StoreError } from './core.js';
import { CACHE_KEY, createGitHubBackend, validRepo } from './backends/github.js';
import { createLocalBackend, LOCAL_KEY } from './backends/local.js';

export { StoreError };

// The same content gives the same text, whatever order its fields were written in.
const canonical = (value) => JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);

// The list holding the record an action is about.
const RECORD = {
  editPlace: 'places', removePlace: 'places', restorePlace: 'places', setKeen: 'places', savePlan: 'plans', editPlan: 'plans',
  editVisit: 'visits', removeVisit: 'visits', restoreVisit: 'visits', saveReview: 'visits', removeReview: 'visits',
};
function subject(action) {
  if (RECORD[action.type]) return `${RECORD[action.type]} ${action.id ?? action.visitId}`;
  if (action.type === 'setPeople') return 'people';
  return action.type.endsWith('Shortlist') ? `shortlist ${action.date}` : null;
}

/** The records whose revision a change moved. */
function touched(before, after) {
  const out = new Set();
  for (const list of ['places', 'plans', 'visits']) {
    const revs = new Map(before[list].map((record) => [record.id, record.rev]));
    for (const { id, rev } of after[list]) if (revs.get(id) !== rev) out.add(`${list} ${id}`);
  }
  return out;
}

export const KEYS = {
  link: 'restaurants:link:v2', me: 'restaurants:me:v2', drafts: 'restaurants:drafts:v2', db: LOCAL_KEY, cache: CACHE_KEY,
};
const SLOW_MS = 30_000;
const FAST_MS = 5_000;
const FAST_FOR_MS = 120_000;
const STATUS_CODES = ['offline', 'denied', 'busy', 'failed'];
/** Text holding a private link, however it was encoded. It is never written to a draft. sw.js has the same. */
export const SECRET = /github_pat_|(#|%23)repo(=|%3D)|(#|&|%23|%26)token(=|%3D)/i;

/** '#repo=owner/name&token=…&me=a' -> {repo, token, me}, or null. */
export function parseLink(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const [repo, token, me] = ['repo', 'token', 'me'].map((key) => params.get(key));
  return repo && token ? { repo, token, me: me === 'b' ? 'b' : 'a' } : null;
}

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const defaultVisibility = () => {
  const listen = (target, type, fn) => {
    target?.addEventListener?.(type, fn);
    return () => target?.removeEventListener?.(type, fn);
  };
  return {
    isVisible: () => globalThis.document?.visibilityState !== 'hidden',
    onChange: (fn) => listen(globalThis.document, 'visibilitychange', fn),
    onOnline: (fn) => listen(globalThis.window, 'online', fn),
  };
};

// Storage that throws on every call when there is none, so each user handles one failure path.
const noStorage = {
  getItem: () => { throw new Error('no storage'); },
  setItem: () => { throw new Error('no storage'); },
  removeItem: () => { throw new Error('no storage'); },
};

export function createStore({
  backend: givenBackend,
  me: givenMe,
  storage = defaultStorage(),
  fetch = (...args) => globalThis.fetch(...args),
  clock = () => Date.now(),
  timers = {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id),
  },
  uuid = () => globalThis.crypto.randomUUID(),
  visibility = defaultVisibility(),
  random = Math.random,
  seedUrl,
  baseUrl = globalThis.location ? `${globalThis.location.origin}${globalThis.location.pathname}` : '',
} = {}) {
  storage ??= noStorage;
  const sleep = (ms) => new Promise((done) => timers.setTimeout(done, ms));
  const read = (key) => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };
  const write = (key, value) => {
    try {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    } catch {
      // Kept in memory by the caller.
    }
  };
  const readJson = (key) => {
    try {
      return JSON.parse(read(key));
    } catch {
      return null;
    }
  };

  const local = () => createLocalBackend({ storage, fetch, seedUrl });
  const github = ({ repo, token }) => createGitHubBackend({ repo, token, fetch, storage, clock, sleep, random });

  let creds = readJson(KEYS.link);
  if (!validRepo(creds?.repo) || !creds.token) creds = null;
  let me = givenMe ?? creds?.me ?? (read(KEYS.me) === 'b' ? 'b' : 'a');
  let drafts = readJson(KEYS.drafts) ?? {};

  let backend;
  let generation = 0; // rises when the backend is swapped; late answers from the old one are dropped
  let confirmed = null; // what is saved
  let status = 'loading';
  let problem = null;
  let lastSync = null;
  let busyUntil = 0;
  let pending = []; // actions shown but not yet saved
  let queue = Promise.resolve();
  let epoch = 0; // rises with each save
  let refreshes = 0;
  let applied = 0;
  let holds = 0;
  let held = null;
  let firstLoad;
  let attempts = 0; // rises with each connect, cancelConnect and forget; an older connect gives up
  const unsure = new Map(); // who, where and what -> the action sent, while its save is unconfirmed
  const listeners = new Set();
  const lookupSince = new Map(); // when each pending lookup was first seen
  const lookupKey = (place) => `${place.id} ${place.url}`;
  let snapshot;
  let shown = null;

  function build() {
    let db = confirmed;
    for (const item of db ? pending : []) {
      if (item.needs.some((other) => other.failed)) continue;
      try {
        db = apply(db, item.action, item.ctx).db;
      } catch {
        // It will report its error when its turn to save comes.
      }
    }
    // Keep the same object while the content is the same, so the page can compare by identity.
    if (db && shown && db !== shown && serialize(db) === serialize(shown)) db = shown;
    shown = db;
    return {
      db, me, mode: backend.mode, status, lastSync, saving: pending.length > 0,
      error: problem, repo: backend.repo ?? null,
    };
  }

  function emit() {
    const next = build();
    const same = snapshot && ['db', 'me', 'mode', 'status', 'saving', 'repo'].every((k) => snapshot[k] === next[k]) &&
      snapshot.error?.message === next.error?.message;
    snapshot = next;
    if (same) return;
    for (const fn of [...listeners]) {
      try {
        fn(snapshot);
      } catch (error) {
        timers.setTimeout(() => { throw error; }, 0);
      }
    }
  }

  function succeeded(db) {
    confirmed = db;
    status = 'ready';
    problem = null;
    busyUntil = 0;
    lastSync = new Date(clock()).toISOString();
    // A lookup that is over starts a new fast-polling window if it is retried.
    const waiting = new Set((db?.places ?? []).filter((p) => p.lookup === 'pending' && !p.removedAt).map(lookupKey));
    for (const key of lookupSince.keys()) if (!waiting.has(key)) lookupSince.delete(key);
  }

  function troubled(error) {
    if (!STATUS_CODES.includes(error.code)) return;
    status = error.code;
    problem = { code: error.code, message: error.code === 'offline' ? 'You are offline.' : error.message };
    if (error.until) busyUntil = error.until;
  }

  function settle({ db, error }) {
    if (error) troubled(error);
    else succeeded(db);
    emit();
    schedule(); // the answer may hold a lookup to watch, or say to back off
  }

  async function refresh() {
    const gen = generation;
    const seq = ++refreshes;
    const before = epoch;
    let outcome;
    try {
      outcome = { db: await backend.load() };
    } catch (error) {
      outcome = { error: error instanceof StoreError ? error : new StoreError('failed', 'Could not load the list.') };
    }
    // Older than the last save, or than an answer already taken: throw it away.
    if (gen !== generation || before !== epoch || seq < applied) return;
    applied = seq;
    // The first load is never held back: there is nothing on screen to protect yet.
    if (!holds || !confirmed) return settle(outcome);
    held = { outcome, epoch, gen };
    // The list waits for the form to close; whether it can be saved does not.
    if (outcome.error) troubled(outcome.error);
    else {
      status = 'ready';
      problem = null;
      busyUntil = 0;
    }
    emit();
  }

  function use(next) {
    backend?.close?.();
    backend = next;
    generation++;
    pending = [];
    held = null;
    busyUntil = 0;
    problem = null;
    shown = null;
    const cache = backend.cached();
    confirmed = cache?.db ?? null;
    lastSync = cache?.at ?? null;
    status = 'loading';
    emit();
  }

  function hold() {
    holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--holds || !held) return;
      const { outcome, epoch: at, gen } = held;
      held = null;
      if (at === epoch && gen === generation) settle(outcome);
    };
  }

  const COMMIT_MESSAGES = {
    setPeople: 'Set names', editPlace: 'Edit a place', removePlace: 'Remove a place', restorePlace: 'Restore a place',
    setKeen: 'Change a keen mark', savePlan: 'Save a plan', editPlan: 'Edit a plan', saveVisit: 'Record a visit',
    editVisit: 'Edit a visit', removeVisit: 'Remove a visit', restoreVisit: 'Restore a visit',
    saveReview: 'Save a review', removeReview: 'Remove a review', saveShortlist: 'Save a shortlist',
    clearShortlist: 'Clear a shortlist', importDb: 'Bring in a phone’s list',
  };
  const commitMessage = (type) => (result) =>
    type === 'addPlaces' ? `Add ${result.added.length} ${result.added.length === 1 ? 'place' : 'places'}` : COMMIT_MESSAGES[type] ?? 'Update the list';

  // Ids, and the op its receipt is kept under, are fixed before the first attempt: a retry changes nothing twice.
  const complete = (action) => ({ ...fill(action), op: action.op ?? uuid() });

  function fill(action) {
    if (action.type === 'addPlaces') return { ...action, ids: action.ids ?? Array.from({ length: 20 }, () => uuid()) };
    if (action.type === 'savePlan' || action.type === 'saveVisit') return { ...action, id: action.id ?? uuid() };
    if (action.type === 'importLocal') {
      const text = read(KEYS.db);
      if (backend.mode !== 'github' || !text) throw new StoreError('bad_input', 'There is nothing to bring in.');
      return { type: 'importDb', db: parseDb(text) };
    }
    return action;
  }

  async function dispatch(input) {
    const gen = generation;
    if (!confirmed) await firstLoad;
    if (gen !== generation) throw new StoreError('failed', 'The connection changed. Try again.');
    if (!confirmed) throw new StoreError(problem?.code ?? 'failed', problem?.message ?? 'The list has not loaded yet.');
    // The same thing submitted again after an unconfirmed save goes with the same ids.
    const key = canonical([me, backend.repo ?? null, input]);
    const action = structuredClone(unsure.get(key) ?? complete(input));
    const ctx = { me, now: new Date(clock()).toISOString(), newId: uuid };
    // Refuse bad input at once, before anything is shown or sent.
    const base = snapshot.db ?? confirmed;
    const item = { action, ctx, touched: touched(base, apply(base, action, ctx).db), needs: [], failed: false };
    // An edit made on top of a change still being saved stands or falls with it.
    if (action.rev !== undefined) item.needs = pending.filter((other) => other.touched.has(subject(action)));

    // Its place in the queue is taken before subscribers hear of it: they may dispatch too.
    const run = queue.then(async () => {
      if (gen !== generation) throw new StoreError('failed', 'The connection changed. Nothing was saved.');
      try {
        if (item.needs.some((other) => other.failed)) {
          const current = confirmed[RECORD[action.type]]?.find((record) => record.id === action.id);
          const error = new StoreError('conflict', 'The change before this one was not saved, so this one was not either.',
            structuredClone(current));
          error.dependent = true;
          throw error;
        }
        const { db, result } = await backend.commit((base) => apply(base, action, ctx), commitMessage(action.type));
        if (gen === generation) {
          epoch++;
          succeeded(db);
          unsure.delete(key);
          // After a later change to the same record, sending the older one again would be a new intention.
          const about = subject(action);
          for (const [other, sent] of about ? unsure : []) {
            if (subject(sent) === about || sent.ids?.includes(action.id)) unsure.delete(other);
          }
        }
        return result;
      } catch (error) {
        item.failed = true;
        if (error.unconfirmed) {
          unsure.set(key, action);
          error.action = structuredClone(action);
        }
        // Nothing was sent for a dependent edit, so it says nothing about the connection.
        if (gen === generation && !error.dependent) {
          epoch++;
          confirmed = backend.current() ?? confirmed;
          if (STATUS_CODES.includes(error.code)) troubled(error);
          // A rule said no after a good read, so the connection works (and the discarded refresh is not missed).
          else if (error instanceof StoreError && backend.current()) succeeded(backend.current());
        }
        throw error;
      } finally {
        if (gen === generation) {
          pending = pending.filter((p) => p !== item);
          emit();
          schedule();
        }
      }
    });
    queue = run.catch(() => {});
    pending.push(item);
    emit();
    return run;
  }

  async function connect({ repo, token, me: who } = {}) {
    const person = who === 'b' ? 'b' : who === 'a' ? 'a' : me;
    // Only switching who holds this phone.
    if (repo === undefined && token === undefined) {
      me = person;
      write(KEYS.me, me);
      if (creds) write(KEYS.link, JSON.stringify((creds = { ...creds, me })));
      emit();
      return { canImport: false };
    }
    const name = typeof repo === 'string' ? repo.trim() : '';
    const key = typeof token === 'string' ? token.trim() : '';
    if (!validRepo(name)) throw new StoreError('bad_input', 'The repo looks like owner/name.');
    if (!/^[\x21-\x7e]{1,300}$/.test(key)) throw new StoreError('bad_input', 'Paste the whole token.');
    const attempt = ++attempts;
    if (creds && creds.repo === name && creds.token === key) {
      await connect({ me: person });
      await refresh();
      return { canImport: false };
    }
    const next = github({ repo: name, token: key });
    const db = await next.check();
    if (attempt !== attempts) {
      next.close();
      throw new StoreError('failed', 'The connection changed. Try again.');
    }
    creds = { repo: name, token: key, me: person };
    me = person;
    write(KEYS.link, JSON.stringify(creds));
    write(KEYS.me, me);
    use(next);
    next.activate();
    succeeded(db);
    firstLoad = Promise.resolve();
    emit();
    schedule();
    let mine = null;
    try {
      mine = parseDb(read(KEYS.db));
    } catch {
      // Nothing usable on this phone.
    }
    return { canImport: db.seeded && mine !== null && !mine.seeded };
  }

  async function forget() {
    attempts++;
    const wasShared = backend.mode === 'github';
    creds = null;
    drafts = {};
    let damaged = false;
    const text = read(KEYS.db);
    if (text !== null) {
      try {
        parseDb(text);
      } catch {
        damaged = true;
      }
    }
    backend.close?.();
    for (const key of [KEYS.link, KEYS.cache, KEYS.drafts, KEYS.me]) write(key, null);
    // The phone-only list is the user's data, so it stays; a damaged one is cleared to get unstuck.
    if (damaged && !wasShared) write(KEYS.db, null);
    me = 'a';
    use(local());
    firstLoad = refresh();
    await firstLoad;
    schedule();
  }

  function privateLink(person) {
    if (!creds) return null;
    const who = person === 'a' ? 'a' : 'b';
    return `${baseUrl}#repo=${creds.repo}&token=${encodeURIComponent(creds.token)}&me=${who}`;
  }

  // ---- automatic refresh ----
  let auto = null;
  let timer = null;

  function delay() {
    const now = clock();
    let fast = false;
    for (const place of backend.mode === 'github' ? confirmed?.places ?? [] : []) {
      if (place.lookup !== 'pending' || place.removedAt) continue;
      const key = lookupKey(place);
      if (!lookupSince.has(key)) lookupSince.set(key, now);
      if (now - lookupSince.get(key) < FAST_FOR_MS) fast = true;
    }
    return Math.max(fast ? FAST_MS : SLOW_MS, busyUntil - now);
  }

  function cancel() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  }

  function schedule() {
    cancel();
    // A dead link is not polled; coming back to the page tries once more.
    if (!auto || !visibility.isVisible() || status === 'denied') return;
    timer = timers.setTimeout(async () => {
      timer = null;
      await refresh();
      schedule();
    }, delay());
  }

  function startAuto() {
    if (auto) return auto;
    const wake = async () => {
      if (!visibility.isVisible()) return cancel();
      await refresh();
      schedule();
    };
    const offs = [visibility.onChange(wake), visibility.onOnline(wake)];
    auto = () => {
      cancel();
      for (const off of offs) off?.();
      auto = null;
    };
    schedule();
    return auto;
  }

  use(givenBackend ?? (creds ? github(creds) : local()));
  firstLoad = refresh();

  return {
    getState: () => snapshot,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispatch,
    refresh,
    connect,
    cancelConnect: () => void attempts++,
    forget,
    privateLink,
    startAuto,
    hold,
    getDraft: (key) => structuredClone(drafts[key] ?? null),
    setDraft(key, value) {
      if (SECRET.test(JSON.stringify(value))) return; // what was there before stays
      drafts = { ...drafts, [key]: structuredClone(value) };
      write(KEYS.drafts, JSON.stringify(drafts));
    },
    clearDraft(key) {
      const { [key]: _, ...rest } = drafts;
      drafts = rest;
      write(KEYS.drafts, JSON.stringify(drafts));
    },
  };
}
