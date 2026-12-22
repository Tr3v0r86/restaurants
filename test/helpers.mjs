import { readFileSync } from 'node:fs';
import { apply, emptyDb, seedDb, serialize } from '../site/app/core.js';
import { createStore } from '../site/app/store.js';
import { createFakeGitHub } from './fake-github.mjs';

export const LIST = JSON.parse(readFileSync(new URL('../site/restaurants.json', import.meta.url), 'utf8'));
export const NOW = '2026-12-24T12:00:00.000Z'; // 19:00 in Bangkok
export const ids = (prefix = 'id') => {
  let n = 0;
  return () => `${prefix}-${++n}`;
};

/** A db with a tiny driver: run(action, me) mutates `.db` and returns the result. */
export function book(start = emptyDb()) {
  const newId = ids();
  const state = {
    db: start,
    now: NOW,
    run(action, me = 'a') {
      const { db, result } = apply(state.db, action, { me, now: state.now, newId });
      state.db = db;
      return result;
    },
    add(text, me = 'a') {
      return state.run({ type: 'addPlaces', text }, me);
    },
  };
  return state;
}

export function memory(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: (k) => values.delete(k),
  };
}

export function manualTimers() {
  const waiting = new Map();
  let n = 0;
  return {
    waiting,
    setTimeout: (fn, ms) => (waiting.set(++n, { fn, ms }), n),
    clearTimeout: (id) => waiting.delete(id),
    delays: () => [...waiting.values()].map((t) => t.ms),
    async fire() {
      const due = [...waiting.entries()];
      for (const [id, { fn }] of due) {
        waiting.delete(id);
        await fn();
      }
    },
  };
}

export function fakeVisibility() {
  const changes = new Set();
  const online = new Set();
  const v = {
    visible: true,
    isVisible: () => v.visible,
    onChange: (fn) => (changes.add(fn), () => changes.delete(fn)),
    onOnline: (fn) => (online.add(fn), () => online.delete(fn)),
    async set(visible) {
      v.visible = visible;
      for (const fn of changes) await fn();
    },
    async reconnect() {
      for (const fn of online) await fn();
    },
  };
  return v;
}

export const seeded = () => serialize(seedDb(LIST));
export const fakeHub = (options = {}) => createFakeGitHub({ content: seeded(), ...options });

const seedFetch = async () => ({ ok: true, json: async () => LIST });
const soon = { setTimeout: (fn) => setImmediate(fn), clearTimeout: () => {} };

/** A phone already holding a link to `hub`, or a phone-only one when hub is null. */
export function phone(hub, { me = 'a', storage = memory(), token = hub?.token, ...options } = {}) {
  if (hub && token) storage.setItem('restaurants:link:v2', JSON.stringify({ repo: hub.repo, token, me }));
  return createStore({
    storage, me, uuid: ids(`${me}-${Math.random().toString(36).slice(2, 7)}`), clock: () => Date.parse(NOW),
    timers: soon, visibility: fakeVisibility(), fetch: hub ? hub.fetch : seedFetch, baseUrl: 'https://example.test/restaurants/',
    random: () => 0, ...options,
  });
}

export const settled = async (store) => {
  await store.refresh();
  return store.getState();
};
export { seedFetch };
