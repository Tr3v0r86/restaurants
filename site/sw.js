// The app shell, so the page opens with no connection. It holds this folder's own files only:
// never GitHub, never the old page's js/.
//
// One version is one complete set of files. VERSION is the fingerprint of SHELL; the test in
// test/sw.test.mjs fails, and prints the new value, whenever a shell file has changed.
const VERSION = '2c95fbebd613';
const PREFIX = 'restaurants-shell-';
const CACHE = PREFIX + VERSION;
const WAIT_MS = 4000;
// Where something shared into the app waits for the page. Not under PREFIX: it outlives a version.
const SHARE = 'restaurants-share';
// A private link, however it was encoded. It is never stored and never sent on. app/store.js has the same.
const SECRET = /github_pat_|(#|%23)repo(=|%3D)|(#|&|%23|%26)token(=|%3D)/i;

const SHELL = [
  './',
  'manifest.webmanifest',
  'restaurants.json',
  'app/act.js',
  'app/area.js',
  'app/backends/github.js',
  'app/backends/local.js',
  'app/core.js',
  'app/dates.js',
  'app/dom.js',
  'app/filters.js',
  'app/fonts/bricolage-ext.woff2',
  'app/fonts/bricolage.woff2',
  'app/fonts/hanken-ext.woff2',
  'app/fonts/hanken.woff2',
  'app/history.js',
  'app/icon-180.png',
  'app/icon-192.png',
  'app/icon-512.png',
  'app/icon.svg',
  'app/icons.js',
  'app/main.js',
  'app/maps.js',
  'app/mark.js',
  'app/parts.js',
  'app/pick.js',
  'app/prefs.js',
  'app/screens/add.js',
  'app/screens/been.js',
  'app/screens/connect.js',
  'app/screens/filter-sheet.js',
  'app/screens/form-kit.js',
  'app/screens/names.js',
  'app/screens/place-edit.js',
  'app/screens/place.js',
  'app/screens/places.js',
  'app/screens/plan-form.js',
  'app/screens/plans.js',
  'app/screens/refused.js',
  'app/screens/review.js',
  'app/screens/settings.js',
  'app/screens/shortlist.js',
  'app/screens/tab-top.js',
  'app/screens/tonight.js',
  'app/screens/visit-card.js',
  'app/screens/went.js',
  'app/screens/wheel-sheet.js',
  'app/screens/winner.js',
  'app/screens/wording.js',
  'app/sheet.js',
  'app/stats.js',
  'app/store.js',
  'app/styles.css',
  'app/toast.js',
  'app/wheel.js',
];

const scope = new URL('./', self.location.href);
const PAGE = scope.href;
const INDEX = new URL('index.html', scope).href;
const files = new Set(SHELL.map((path) => new URL(path, scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      // Past the browser's own cache, so one version is never made of two.
      const got = await Promise.all(
        [...SHELL].sort().map(async (path) => {
          const url = new URL(path, scope).href;
          const answer = await fetch(new Request(url, { cache: 'reload' }));
          if (!answer.ok) throw new Error(`no ${path}`);
          return { path, url, answer, bytes: await answer.clone().arrayBuffer() };
        }),
      );
      // The host may still be handing out some files of the last version: keep only the set VERSION names.
      const whole = await new Blob(got.flatMap((f) => [f.path, f.bytes])).arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', whole));
      const print = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 12);
      if (print !== VERSION) throw new Error('files of two versions');
      const cache = await caches.open(CACHE);
      await Promise.all(got.map((f) => cache.put(f.url, f.answer)));
      // No skipWaiting: an open page keeps the version it started with until it says it is idle.
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        // The origin is shared with the main site: only our own old versions go.
        if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data !== 'activate') return;
  event.waitUntil(
    (async () => {
      // A second window may be in the middle of something: then the next launch brings the version.
      // A waiting worker controls none of them, and the origin's other pages are not the app's.
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (windows.filter((client) => client.url.startsWith(PAGE)).length <= 1) await self.skipWaiting();
    })(),
  );
});

// The Android share target posts here. The text stays on this phone, and the page is sent to a clean address.
async function receive(request) {
  try {
    const form = await request.formData();
    const [title, text, url] = ['title', 'text', 'url'].map((key) => String(form.get(key) ?? '').trim());
    // Maps sends the name and the link in either field; the link must come once.
    const whole = [title, text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n');
    if (whole) {
      const cache = await caches.open(SHARE);
      await cache.put(new URL('shared', scope).href, new Response(JSON.stringify(SECRET.test(whole) ? { refused: true } : { text: whole })));
    }
  } catch {
    // Unreadable: the page just opens.
  }
  return Response.redirect(PAGE, 303);
}

async function fresh(url) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), WAIT_MS);
  try {
    return await fetch(url, { cache: 'no-cache', signal: abort.signal, credentials: 'same-origin' });
  } finally {
    clearTimeout(timer);
  }
}

// The page comes from the network, unless it has moved on from the files held here: then the held
// page is served with them, and the next version is fetched for next time.
async function page(url) {
  const cache = await caches.open(CACHE);
  const held = await cache.match(PAGE);
  try {
    const answer = await fresh(url);
    if (!answer.ok) return held ?? answer;
    if (!held) return answer;
    if ((await answer.clone().text()) === (await held.clone().text())) return answer;
    self.registration.update().catch(() => {});
    return held;
  } catch (error) {
    if (held) return held;
    throw error;
  }
}

async function file(request, url) {
  const cache = await caches.open(CACHE);
  return (await cache.match(url)) ?? fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  url.hash = '';
  if (request.mode === 'navigate') {
    url.search = '';
    if (url.href !== PAGE && url.href !== INDEX) return;
    // The query never goes to the host: it may hold what was shared.
    if (request.method === 'GET') event.respondWith(page(url.href));
    else if (request.method === 'POST') event.respondWith(receive(request));
    return;
  }
  if (request.method !== 'GET') return;
  if (files.has(url.href)) event.respondWith(file(request, url.href));
});
