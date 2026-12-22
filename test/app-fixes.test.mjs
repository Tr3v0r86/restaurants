// The app shell: a tick counts for a shortlisted place, a new worker waits, and a share stays on the phone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { seedDb } from '../site/app/core.js';
import { wheelSet } from '../site/app/filters.js';
import { createPrefs } from '../site/app/prefs.js';
import { createStore, KEYS } from '../site/app/store.js';
import { LIST, memory, seedFetch } from './helpers.mjs';

test('select none empties a wheel made from the shortlist', () => {
  const db = seedDb(LIST);
  const picks = db.places.slice(0, 2).map((p) => p.id);
  const prefs = createPrefs({ storage: { getItem: () => null, setItem: () => {} } });
  prefs.fromShortlist = picks;
  assert.equal(wheelSet(db, prefs).on.length, 2);
  prefs.setTicked(picks, false);
  assert.equal(wheelSet(db, prefs).on.length, 0);
});

test('text holding a private link is never written to a draft', () => {
  const storage = memory();
  const store = createStore({ storage, fetch: seedFetch });
  store.setDraft('add', 'Somsak');
  const link = 'https://example.test/restaurants/#repo=owner/data&token=github_pat_SECRET&me=b';
  for (const text of [link, `Somsak\n${link}`, `look ${encodeURIComponent(link)}`, { note: '#token=abc&repo=o/r' }]) {
    store.setDraft('add', text);
    store.setDraft('other', text);
    assert.ok(!/SECRET|token/.test(storage.getItem(KEYS.drafts)), 'written to storage');
    assert.equal(store.getDraft('add'), 'Somsak');
    assert.equal(store.getDraft('other'), null);
  }
});

const BASE = 'https://example.test/restaurants/';

function worker({ windows = [BASE] } = {}) {
  const handlers = {};
  const log = { fetched: [], skipped: 0, kept: [] };
  const cache = {
    match: async () => undefined,
    put: async (key, response) => log.kept.push([key, response.body]),
  };
  const self = {
    location: { href: `${BASE}sw.js` },
    addEventListener: (type, fn) => (handlers[type] = fn),
    skipWaiting: async () => log.skipped++,
    // A waiting worker controls no window: it is told of one only when it asks for uncontrolled ones too.
    clients: { matchAll: async (options) => (options?.includeUncontrolled ? windows.map((url) => ({ url })) : []), claim: async () => {} },
    registration: { update: async () => {} },
  };
  class Request {
    constructor(url, init) {
      Object.assign(this, { url, ...init });
    }
  }
  class Response {
    constructor(body) {
      this.body = body;
    }
    static redirect(url, status) {
      return { url, status };
    }
  }
  const fetch = async (url) => {
    log.fetched.push(url);
    return { ok: true, clone: () => ({ text: async () => '' }) };
  };
  const caches = { open: async () => cache, keys: async () => [], delete: async () => {} };
  vm.runInNewContext(readFileSync(new URL('../site/sw.js', import.meta.url), 'utf8'), { self, caches, fetch, Request, Response, URL, AbortController, setTimeout, clearTimeout });
  const extend = async (type, event = {}) => {
    let waited;
    handlers[type]({ ...event, waitUntil: (p) => (waited = p) });
    await waited;
  };
  const navigate = async (url, method = 'GET', fields = {}) => {
    let answer;
    handlers.fetch({
      request: { url, method, mode: 'navigate', formData: async () => new Map(Object.entries(fields)) },
      respondWith: (p) => (answer = p),
    });
    return answer;
  };
  return { log, extend, navigate };
}

test('a new worker waits until the only window asks', async () => {
  const one = worker();
  await one.extend('message', { data: 'activate' });
  assert.equal(one.log.skipped, 1);
  const two = worker({ windows: [BASE, `${BASE}#repo=o/r`] });
  await two.extend('message', { data: 'activate' });
  assert.equal(two.log.skipped, 0, 'another window may be busy');
  // The origin is shared with the main site: its windows are not the app's.
  const other = worker({ windows: [BASE, 'https://example.test/about/'] });
  await other.extend('message', { data: 'activate' });
  assert.equal(other.log.skipped, 1);
});

test('a share is kept on the phone and answered with a clean address', async () => {
  const sw = worker();
  const answer = await sw.navigate(BASE, 'POST', { title: 'Green Table', text: 'https://maps.app.goo.gl/x', url: 'https://maps.app.goo.gl/x' });
  assert.deepEqual({ ...answer }, { url: BASE, status: 303 });
  assert.deepEqual(sw.log.kept, [[`${BASE}shared`, JSON.stringify({ text: 'Green Table\nhttps://maps.app.goo.gl/x' })]]);
  assert.deepEqual(sw.log.fetched, []);
});

test('a private link is neither kept nor sent', async () => {
  const link = `${BASE}#repo=owner/data&token=github_pat_abc&me=b`;
  for (const fields of [{ text: link }, { url: link }, { title: encodeURIComponent(link) }]) {
    const sw = worker();
    await sw.navigate(BASE, 'POST', fields);
    assert.deepEqual(sw.log.kept.map(([, body]) => body), ['{"refused":true}']);
    assert.deepEqual(sw.log.fetched, []);
  }
});

test('a query never goes to the host', async () => {
  const sw = worker();
  await sw.navigate(`${BASE}?text=secret`);
  assert.deepEqual(sw.log.fetched, [BASE]);
});
