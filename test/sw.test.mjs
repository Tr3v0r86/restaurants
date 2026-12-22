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

/** The deployed bytes of a shell file. Line endings differ between checkouts; the deployed files are LF. */
function deployed(path) {
  const bytes = readFileSync(new URL(path === './' ? 'index.html' : path, SITE));
  return /\.(woff2|png)$/.test(path) ? bytes : Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'));
}

const fingerprint = (() => {
  const hash = createHash('sha256');
  for (const path of [...listed].sort()) hash.update(path).update(deployed(path));
  return hash.digest('hex').slice(0, 12);
})();

test('the version is the fingerprint of the shell', () => {
  assert.equal(VERSION, fingerprint, `a shell file changed: set VERSION in site/sw.js to '${fingerprint}'`);
});

/** Runs sw.js against a fake browser. net maps URL -> body, or throws when offline. */
function worker({ net = new Map(), online = () => true } = {}) {
  const stores = new Map();
  const handlers = {};
  const log = { fetched: [], updates: 0, claimed: 0, skipped: 0 };
  const response = (body, ok = true) => ({ ok, body: String(body), clone: () => response(body, ok), text: async () => String(body), arrayBuffer: async () => new Uint8Array(Buffer.from(body)).buffer });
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
      put: async (key, answer) => void map.set(key, answer),
    };
  };
  const self = {
    location: { href: `${BASE}sw.js` },
    addEventListener: (type, fn) => (handlers[type] = fn),
    skipWaiting: async () => log.skipped++,
    clients: { claim: async () => log.claimed++ },
    registration: { update: async () => log.updates++ },
  };
  const caches = { open: async (name) => open(name), keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name) };
  class Request {
    constructor(url, init) {
      Object.assign(this, { url, ...init });
    }
  }
  // The fingerprint of these files, so that these tests do not turn on VERSION being up to date.
  const code = source.replace(`const VERSION = '${VERSION}'`, `const VERSION = '${fingerprint}'`);
  vm.runInNewContext(code, { self, caches, fetch, Request, URL, AbortController, setTimeout, clearTimeout, crypto, Blob, Uint8Array });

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

const whole = () => new Map(listed.map((path) => [new URL(path, BASE).href, deployed(path)]));
const held = (path) => String(deployed(path));

test('install holds the whole shell, or nothing is taken over', async () => {
  const sw = worker({ net: whole() });
  await sw.install();
  const [name] = sw.stores.keys();
  assert.equal(name, `restaurants-shell-${fingerprint}`);
  assert.equal(sw.log.skipped, 0, 'an open page keeps its version');
  assert.equal(sw.stores.get(name).size, listed.length);

  const short = whole();
  short.delete(`${BASE}app/main.js`);
  await assert.rejects(worker({ net: short }).install());
});

test('a host still handing out an old file installs nothing', async () => {
  for (const path of ['./', 'app/main.js']) {
    const net = whole();
    net.set(new URL(path, BASE).href, 'the last release');
    const sw = worker({ net });
    await assert.rejects(sw.install(), /two versions/);
    assert.equal(sw.stores.size, 0);
  }
});

test('activating drops only its own old versions', async () => {
  const sw = worker({ net: whole() });
  sw.stores.set('restaurants-shell-old', new Map());
  sw.stores.set('main-site-cache', new Map());
  await sw.install();
  await sw.activate();
  assert.deepEqual([...sw.stores.keys()].sort(), ['main-site-cache', `restaurants-shell-${fingerprint}`].sort());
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
  assert.equal(answer.body, held('./'));
  assert.equal(sw.log.fetched.length, 1);

  up = false;
  assert.equal((await sw.request(BASE, { mode: 'navigate' })).body, held('./'));
  assert.equal((await sw.request(`${BASE}index.html`, { mode: 'navigate' })).body, held('./'));
  assert.equal((await sw.request(`${BASE}app/main.js`)).body, held('app/main.js'));
  assert.equal((await sw.request(`${BASE}restaurants.json`)).body, held('restaurants.json'));
});

test('a newer page is not mixed with older files', async () => {
  const net = whole();
  const sw = worker({ net });
  await sw.install();
  net.set(BASE, 'page two');
  net.set(`${BASE}app/main.js`, 'new main');
  assert.equal((await sw.request(BASE, { mode: 'navigate' })).body, held('./'));
  assert.equal((await sw.request(`${BASE}app/main.js`)).body, held('app/main.js'));
  assert.equal(sw.log.updates, 1);
});
