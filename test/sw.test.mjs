import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const SITE = new URL('../site/', import.meta.url);
const BASE = 'https://example.test/restaurants/';
const source = readFileSync(new URL('sw.js', SITE), 'utf8');
const listed = [...source.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const VERSION = source.match(/const VERSION = '([^']*)'/)[1];

/** Every file the page loads: the page, what it names, and what those import. */
function needed() {
  const out = new Set(['./', 'manifest.webmanifest', 'restaurants.json']);
  const add = (path) => {
    if (out.has(path)) return;
    out.add(path);
    const url = new URL(path, SITE);
    if (path.endsWith('.js')) {
      for (const [, spec] of readFileSync(url, 'utf8').matchAll(/^(?:import|export)\b[^'"]*?from\s*'([^']+)'|^import\s*'([^']+)'/gm)) {
        if (spec) add(new URL(spec, url).href.slice(SITE.href.length));
      }
    } else if (path.endsWith('.css')) {
      for (const [, spec] of readFileSync(url, 'utf8').matchAll(/url\(["']?([^)"']+)["']?\)/g)) add(new URL(spec, url).href.slice(SITE.href.length));
    }
  };
  const html = readFileSync(new URL('index.html', SITE), 'utf8');
  for (const [, path] of html.matchAll(/(?:href|src)="\.\/([^"]+)"/g)) add(path);
  for (const icon of JSON.parse(readFileSync(new URL('manifest.webmanifest', SITE), 'utf8')).icons) add(icon.src);
  return out;
}

test('the shell lists every file the page loads, and nothing missing', () => {
  assert.deepEqual([...listed].sort(), [...needed()].sort());
  for (const path of listed) assert.ok(path === './' || existsSync(new URL(path, SITE)), path);
  assert.ok(!listed.some((p) => p.startsWith('js/') || p === 'styles.css'), 'the old page is left to itself');
});

test('the version is the fingerprint of the shell', () => {
  const hash = createHash('sha256');
  for (const path of [...listed].sort()) {
    const bytes = readFileSync(new URL(path === './' ? 'index.html' : path, SITE));
    hash.update(path);
    // Line endings differ between checkouts; the deployed files are LF.
    hash.update(/\.(woff2|png)$/.test(path) ? bytes : bytes.toString('utf8').replaceAll('\r\n', '\n'));
  }
  const expected = hash.digest('hex').slice(0, 12);
  assert.equal(VERSION, expected, `a shell file changed: set VERSION in site/sw.js to '${expected}'`);
});

/** Runs sw.js against a fake browser. net maps URL -> body, or throws when offline. */
function worker({ net = new Map(), online = () => true } = {}) {
  const stores = new Map();
  const handlers = {};
  const log = { fetched: [], updates: 0, claimed: 0 };
  const response = (body, ok = true) => ({ ok, body, clone: () => response(body, ok), text: async () => body });
  const fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    log.fetched.push(url);
    if (!online()) throw new TypeError('offline');
    return net.has(url) ? response(net.get(url)) : response('missing', false);
  };
  const open = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      match: async (key) => map.get(typeof key === 'string' ? key : key.url)?.clone(),
      addAll: async (requests) => {
        const answers = await Promise.all(requests.map((r) => fetch(r)));
        if (answers.some((a) => !a.ok)) throw new TypeError('not all there');
        requests.forEach((r, i) => map.set(r.url, answers[i]));
      },
    };
  };
  const self = {
    location: { href: `${BASE}sw.js` },
    addEventListener: (type, fn) => (handlers[type] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => log.claimed++ },
    registration: { update: async () => log.updates++ },
  };
  const caches = { open: async (name) => open(name), keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name) };
  class Request {
    constructor(url, init) {
      Object.assign(this, { url, ...init });
    }
  }
  vm.runInNewContext(source, { self, caches, fetch, Request, URL, AbortController, setTimeout, clearTimeout });

  const extend = async (type) => {
    let waited;
    handlers[type]({ waitUntil: (p) => (waited = p) });
    await waited;
  };
  const request = async (url, { method = 'GET', mode = 'cors' } = {}) => {
    let answer = null;
    handlers.fetch({ request: { url, method, mode }, respondWith: (p) => (answer = p) });
    return answer && (await answer);
  };
  return { log, stores, install: () => extend('install'), activate: () => extend('activate'), request };
}

const whole = () => new Map(listed.map((path) => [new URL(path, BASE).href, path === './' ? 'page one' : `file ${path}`]));

test('install holds the whole shell, or nothing is taken over', async () => {
  const sw = worker({ net: whole() });
  await sw.install();
  const [name] = sw.stores.keys();
  assert.equal(name, `restaurants-shell-${VERSION}`);
  assert.equal(sw.stores.get(name).size, listed.length);

  const short = whole();
  short.delete(`${BASE}app/main.js`);
  await assert.rejects(worker({ net: short }).install());
});

test('activating drops only its own old versions', async () => {
  const sw = worker({ net: whole() });
  sw.stores.set('restaurants-shell-old', new Map());
  sw.stores.set('main-site-cache', new Map());
  await sw.install();
  await sw.activate();
  assert.deepEqual([...sw.stores.keys()].sort(), ['main-site-cache', `restaurants-shell-${VERSION}`].sort());
  assert.equal(sw.log.claimed, 1);
});

test('GitHub, the old page, other folders and writes are left to the browser', async () => {
  const sw = worker({ net: whole() });
  await sw.install();
  for (const url of [
    'https://api.github.com/repos/o/r/contents/db.json',
    `${BASE}js/app.js`,
    `${BASE}styles.css`,
    `${BASE}app/gallery.html`,
    'https://example.test/',
    'https://example.test/about/',
    'https://other.test/restaurants/app/main.js',
  ]) {
    assert.equal(await sw.request(url), null, url);
  }
  assert.equal(await sw.request('https://example.test/', { mode: 'navigate' }), null);
  assert.equal(await sw.request(`${BASE}app/gallery.html`, { mode: 'navigate' }), null);
  assert.equal(await sw.request(`${BASE}app/main.js`, { method: 'PUT' }), null);
});

test('the page is from the network first, and from the shell when offline', async () => {
  let up = true;
  const net = whole();
  const sw = worker({ net, online: () => up });
  await sw.install();
  sw.log.fetched.length = 0;

  // A share target's query and the private link's hash do not stop it being the page.
  const answer = await sw.request(`${BASE}?text=Sam#repo=o/r`, { mode: 'navigate' });
  assert.equal(answer.body, 'page one');
  assert.equal(sw.log.fetched.length, 1);

  up = false;
  assert.equal((await sw.request(BASE, { mode: 'navigate' })).body, 'page one');
  assert.equal((await sw.request(`${BASE}index.html`, { mode: 'navigate' })).body, 'page one');
  assert.equal((await sw.request(`${BASE}app/main.js`)).body, 'file app/main.js');
  assert.equal((await sw.request(`${BASE}restaurants.json`)).body, 'file restaurants.json');
});

test('a newer page is not mixed with older files', async () => {
  const net = whole();
  const sw = worker({ net });
  await sw.install();
  net.set(BASE, 'page two');
  net.set(`${BASE}app/main.js`, 'new main');
  assert.equal((await sw.request(BASE, { mode: 'navigate' })).body, 'page one');
  assert.equal((await sw.request(`${BASE}app/main.js`)).body, 'file app/main.js');
  assert.equal(sw.log.updates, 1);
});
