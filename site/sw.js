// The app shell, so the page opens with no connection. It holds this folder's own files only:
// never GitHub, never the old page's js/.
//
// One version is one complete set of files. VERSION is the fingerprint of SHELL; the test in
// test/sw.test.mjs fails, and prints the new value, whenever a shell file has changed.
const VERSION = 'b1e3daed0a65';
const PREFIX = 'restaurants-shell-';
const CACHE = PREFIX + VERSION;
const WAIT_MS = 4000;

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
      const cache = await caches.open(CACHE);
      // Past the browser's own cache, so one version is never made of two.
      await cache.addAll([...files].map((url) => new Request(url, { cache: 'reload' })));
      await self.skipWaiting();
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

async function fresh(request) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), WAIT_MS);
  try {
    return await fetch(request.url, { cache: 'no-cache', signal: abort.signal, credentials: 'same-origin' });
  } finally {
    clearTimeout(timer);
  }
}

// The page comes from the network, unless it has moved on from the files held here: then the held
// page is served with them, and the next version is fetched for next time.
async function page(request) {
  const cache = await caches.open(CACHE);
  const held = await cache.match(PAGE);
  try {
    const answer = await fresh(request);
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
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  if (request.mode === 'navigate') {
    url.search = '';
    if (url.href === PAGE || url.href === INDEX) event.respondWith(page(request));
    return;
  }
  if (files.has(url.href)) event.respondWith(file(request, url.href));
});
