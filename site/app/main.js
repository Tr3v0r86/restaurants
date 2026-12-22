// Boot, the ctx every screen is given, routing between tabs, and the private link.
import { createStore, KEYS, parseLink, SECRET } from './store.js';
import { createPrefs } from './prefs.js';
import { createAct } from './act.js';
import { createHistory } from './history.js';
import { didYouGo, formatDate, msUntilNextDay, clockTime, today } from './dates.js';
import { h, mount } from './dom.js';
import { onSheetsChange, sheetsOpen, ask } from './sheet.js';
import { toast } from './toast.js';
import { appShell, banner, button, deadKeyBanner, offlineBanner, peopleButton, setWorking, staleBanner, tabBar, topBar } from './parts.js';
import { createTonight } from './screens/tonight.js';
import { createPlaces } from './screens/places.js';
import { createPlans } from './screens/plans.js';
import { createBeen } from './screens/been.js';
import { openWheelSheet } from './screens/wheel-sheet.js';
import { openShortlist } from './screens/shortlist.js';
import { openFilters } from './screens/filter-sheet.js';
import { askNames } from './screens/names.js';
import { createRefused, WRONG_LINK } from './screens/refused.js';
import { openAdd } from './screens/add.js';
import { openPlace } from './screens/place.js';
import { openPlan } from './screens/plan-form.js';
import { wentTo } from './screens/went.js';
import { openReview } from './screens/review.js';
import { oldList, openSettings } from './screens/settings.js';
import { openConnect } from './screens/connect.js';
import { saveProblem } from './screens/form-kit.js';

const TITLES = { tonight: 'Tonight', places: 'Places', plans: 'Plans', been: 'Been' };
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
const stored = (key) => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

// Read before anything writes history: a new address has no state, one reached by Back or reload has.
const freshOpen = history.state === null;
// Set by Forget this phone, until a link is connected again: old history entries must not do that.
// With storage blocked it is held here and in history.state, which a reload keeps. An old entry loaded
// as a new page, with neither, cannot be told from a link just opened, and joins.
const FORGOTTEN = 'restaurants:forgotten:v1';
let forgotten = !!history.state?.forgotten;
const wasForgotten = () => forgotten || !!stored(FORGOTTEN);
// Every entry written from then on says so, whoever writes it.
for (const write of ['pushState', 'replaceState']) {
  const plain = history[write].bind(history);
  history[write] = (state, ...rest) => plain(forgotten || state?.forgotten ? { ...state, forgotten } : state, ...rest);
}
const SHARE_CACHE = 'restaurants-share';
const REFUSED_SHARE = 'That is a private link. It was not added.';

// Text in the query: an old install's share target, or a made address. Take it, then clean the
// address, keeping the private link after the #.
function takeShared() {
  const query = new URLSearchParams(location.search);
  const [title, text, url] = ['title', 'text', 'url'].map((key) => query.get(key)?.trim() ?? '');
  if (!query.has('title') && !query.has('text') && !query.has('url')) return '';
  history.replaceState(history.state, '', `${location.pathname}${location.hash}`);
  // Maps sends the name and the link in either field; the link must come once.
  return [title, text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n');
}

let shared = takeShared();
let joinLink = freshOpen || !wasForgotten() ? parseLink(location.hash) : null;
if (!joinLink && location.hash && wasForgotten()) history.replaceState(history.state, '', `${location.pathname}${location.search}`);
// A new phone opening a link shows nothing until the link has answered, not the list it would replace.
let joining = !!joinLink && !stored(KEYS.link);
const store = createStore();
const prefs = createPrefs({ storage });

let tab = 'tonight';
let screens = null;
let refused = null;
let closeWinner = null;
let addressLink = null;
let linkProblem = null; // why a phone with no list yet could not join, said in place of the list
let opening = null; // the link being checked
let retryTimer;
const watchers = new Set();

function rememberForgotten() {
  forgotten = true;
  history.replaceState(history.state, '');
  try {
    storage.setItem(FORGOTTEN, '1');
  } catch {
    // Storage is blocked: the history entries carry it.
  }
}

const db = () => store.getState().db;
const me = () => store.getState().me;
const name = (person) => db()?.people[person] || (person === 'b' ? 'Spoon' : 'Fork');
const offline = () => store.getState().mode === 'github' && (store.getState().status === 'offline' || navigator.onLine === false);

const route = createHistory({
  onTab: (next) => show(next),
  onWinnerBack: () => closeWinner?.(),
});

const ctx = {
  store,
  prefs,
  state: () => store.getState(),
  db,
  me,
  name,
  other: () => (me() === 'a' ? 'b' : 'a'),
  now: () => Date.now(),
  offline,
  /** Whether anyone has said whose phone this is. A private link says. */
  knowsMe: () => store.getState().mode === 'github' || !!stored(KEYS.me) || !!stored(KEYS.link),
  refresh: () => render(),
  /** fn() on every change to the list or to this phone's choices. Returns a function that stops it. */
  watch(fn) {
    watchers.add(fn);
    return () => watchers.delete(fn);
  },
  setWinner(close) {
    closeWinner = close;
    route.setWinner(!!close);
  },
  go(next) {
    if (!TITLES[next]) return;
    show(next);
    route.setTab(next);
  },
  openPlace: (id) => openPlace(ctx, id),
  openAdd: (args = {}) => (joining ? null : openAdd(ctx, args)),
  openPlan: (args) => openPlan(ctx, args),
  wentTo: (args) => wentTo(ctx, args),
  openReview: (visitId) => openReview(ctx, visitId),
  openSettings: (args = {}) => (joining ? null : openSettings(ctx, args)),
  openConnect: () => openConnect(ctx),
  forgetPhone() {
    cancelCheck();
    addressLink = null;
    const done = store.forget();
    rememberForgotten();
    return done;
  },
  openFilters: () => openFilters(ctx),
  openWheelSheet: () => openWheelSheet(ctx),
  openShortlist: () => openShortlist(ctx),
  askNames: () => askNames(ctx),
};
ctx.act = createAct({ store, show: toast, openPlace: ctx.openPlace, now: ctx.now });

// ---- frame ----

const railPeople = peopleButton({ onClick: () => ctx.openSettings({}) });
const tabs = tabBar({
  current: tab,
  people: railPeople,
  onAdd: () => ctx.openAdd({}),
  onSelect: (next) => {
    if (next === tab) window.scrollTo(0, 0);
    ctx.go(next);
  },
});
const shell = appShell({ tabs });
const waitingView = h('div', { class: 'view' });
const restNote = h('p', { class: 'empty-state quiet', text: 'Pick a place to see it here.' });
const strip = h('div');
shell.main.append(waitingView);
document.getElementById('app').replaceChildren(shell.el);

function makeScreens() {
  if (screens) return;
  screens = {
    tonight: createTonight(ctx),
    places: createPlaces(ctx),
    plans: createPlans(ctx),
    been: createBeen(ctx),
  };
  for (const [id, screen] of Object.entries(screens)) {
    screen.el.hidden = id !== tab;
    shell.main.append(screen.el);
  }
  screens[tab].enter?.();
}

function show(next) {
  if (next === tab) return;
  if (screens) {
    screens[tab].leave?.();
    screens[tab].el.hidden = true;
    screens[next].el.hidden = false;
    screens[next].enter?.();
  }
  tab = next;
  tabs.setCurrent(next);
  window.scrollTo(0, 0);
  render();
}

// ---- banners ----

function bannerNow() {
  const { mode, status, lastSync, error } = store.getState();
  if (mode !== 'github') return status === 'failed' && error ? ['failed', error.message] : null;
  if (status === 'denied') return ['denied', name(ctx.other())];
  if (offline()) return ['offline'];
  if (status === 'busy') return ['failed', error.message];
  if (status === 'failed' && lastSync) {
    const day = today(lastSync);
    return ['stale', day === today(ctx.now()) ? clockTime(lastSync) : formatDate(day, ctx.now())];
  }
  return null;
}

async function howToFixLink() {
  const answer = await ask({
    title: 'This link has stopped working',
    text: `Ask ${name(ctx.other())} to send the link again from Settings, then open it on this phone.`,
    primary: 'Paste a new link',
    other: 'Not now',
  });
  if (answer === 'primary') showRefused();
}

let bannerKey = '';
function drawBanner() {
  const now = bannerNow();
  const key = JSON.stringify(now);
  if (key !== bannerKey) {
    bannerKey = key;
    const [kind, detail] = now ?? [];
    const retry = { label: 'Try again', onClick: () => store.refresh() };
    mount(
      strip,
      kind === 'denied' ? deadKeyBanner({ other: detail, onHow: howToFixLink })
        : kind === 'offline' ? offlineBanner()
          : kind === 'stale' ? staleBanner({ when: detail, onRetry: retry.onClick })
            : kind === 'failed' ? banner({ text: detail, action: retry })
              : null,
    );
  }
  // Every screen has its own top bar; the banner goes under the one showing.
  const host = screens?.[tab].el;
  if (!host) return;
  const bar = host.querySelector('.top-bar');
  if (bar && bar.nextSibling !== strip) bar.after(strip);
  else if (!bar && host.firstChild !== strip) host.prepend(strip);
}

// ---- loading ----

let waitTimer = null;
let waitShown = '';
let againButton = null; // on the failed-join screen
function drawWaiting() {
  const { error, status } = store.getState();
  const failed = linkProblem ?? (!db() && !joining && error && status !== 'loading' ? error.message : null);
  const key = `${tab} ${failed ?? ''}`;
  waitingView.hidden = false;
  if (key !== waitShown) {
    waitShown = key;
    mountWaiting(failed);
  }
  if (againButton) setWorking(againButton, !!linkProblem && !!opening, 'Checking');
}

function mountWaiting(failed) {
  againButton = null;
  clearTimeout(waitTimer);
  const head = topBar({ title: TITLES[tab] });
  if (failed) {
    const again = button({ label: 'Try again', kind: 'primary', onClick: () => (linkProblem ? openLink(addressLink) : store.refresh()) });
    const alone = linkProblem ? button({ label: 'Use this phone only', kind: 'plain', onClick: stayLocal }) : null;
    mount(waitingView, head, h('div', { class: 'empty-state' }, h('p', { role: 'status', text: failed }), again, alone));
    againButton = again;
    return;
  }
  mount(waitingView, head);
  waitTimer = setTimeout(() => waitingView.append(h('p', { class: 'empty-state quiet', role: 'status', text: 'Getting your list' })), 400);
}

// ---- drawing ----

function dots() {
  const data = db();
  const live = new Set(data.places.filter((p) => !p.removedAt).map((p) => p.id));
  const answers = data.plans.filter((p) => live.has(p.placeId) && didYouGo(p, ctx.now())).length;
  const reviews = data.visits.filter((v) => !v.removedAt && !v.reviews[me()]).length;
  tabs.setDot('plans', answers > 0, `${answers} ${answers === 1 ? 'needs' : 'need'} an answer`);
  tabs.setDot('been', reviews > 0, `${reviews} ${reviews === 1 ? 'needs' : 'need'} your score`);
}

// An installed iPhone app keeps its own storage, and a manifest's start address would drop the
// private link. Without the manifest, Add to Home Screen keeps the page address, link and all.
function keepLinkOnHomeScreen() {
  if (IOS && store.getState().mode === 'github') document.querySelector('link[rel="manifest"]')?.remove();
}

let drawing = false;
function render() {
  if (refused || drawing) return;
  drawing = true;
  try {
    if (!db() || joining) {
      if (screens) screens[tab].el.hidden = true;
      drawWaiting();
      return;
    }
    makeScreens();
    waitingView.hidden = true;
    screens[tab].el.hidden = false;
    screens[tab].update();
    drawBanner();
    const rest = screens[tab].panel ?? screens[tab].rest ?? restNote;
    if (shell.panelRest.firstChild !== rest) mount(shell.panelRest, rest);
    railPeople.update({ a: name('a'), b: name('b'), me: me() });
    dots();
    keepLinkOnHomeScreen();
    for (const fn of [...watchers]) fn();
    openShared();
  } finally {
    drawing = false;
  }
}

// Shared text only fills the Add sheet; a tap there saves it.
function openShared() {
  if (!shared || joining || refused) return;
  const text = shared;
  shared = '';
  queueMicrotask(() => {
    if (SECRET.test(text)) toast(REFUSED_SHARE);
    else ctx.openAdd({ text, mode: 'share' });
  });
}

// What the service worker kept from a share. Read once.
async function takeKept() {
  try {
    const cache = await caches.open(SHARE_CACHE);
    const key = new URL('./shared', location.href).href;
    const kept = await (await cache.match(key))?.json();
    if (!kept) return;
    await cache.delete(key);
    if (kept.refused) toast(REFUSED_SHARE);
    else {
      shared = kept.text;
      render();
    }
  } catch {
    // No cache storage here.
  }
}

// ---- the private link ----

const keepInAddress = () => {
  const link = store.privateLink(me());
  if (link) history.replaceState(history.state, '', `${location.pathname}${location.search}${new URL(link).hash}`);
};

const dropFromAddress = () => history.replaceState(history.state, '', `${location.pathname}${location.search}`);

function hideRefused() {
  if (!refused) return;
  refused.remove();
  refused = null;
  shell.el.hidden = false;
  render();
}

function showRefused() {
  if (refused) return;
  closeWinner?.();
  refused = createRefused({
    open: async (link) => {
      const first = !stored(KEYS.link);
      const result = await store.connect(link);
      if (store.getState().status === 'denied') throw Object.assign(new Error(WRONG_LINK), { code: 'denied' });
      keepInAddress();
      hideRefused();
      joined(result, first);
    },
    local: async () => {
      cancelCheck();
      if (store.getState().mode === 'github') await ctx.forgetPhone();
      dropFromAddress();
      hideRefused();
    },
  });
  shell.el.hidden = true;
  document.getElementById('app').append(refused);
  refused.querySelector('h1').focus({ preventScroll: true });
}

// A phone that just joined may hold places of its own: offer them, or say where they went.
async function joined({ canImport }, first) {
  if (canImport) {
    const answer = await ask({ title: 'Use the list on this phone?', primary: 'Yes, use it', other: 'No, use the shared one' });
    if (answer !== 'primary') return;
    try {
      await ctx.act({ type: 'importLocal' });
    } catch (error) {
      toast(saveProblem(error));
    }
  } else if (first && oldList()) {
    toast('This is the shared list now. Your old one is in Settings.', { action: { label: 'Open', onClick: () => ctx.openSettings({ part: 'data' }) } });
  }
}

// Going without the link must not be undone by the late answer of a check still running.
function cancelCheck() {
  opening = null;
  clearTimeout(retryTimer);
  store.cancelConnect();
}

function stayLocal() {
  cancelCheck();
  addressLink = linkProblem = null;
  joining = false;
  // Older entries may hold the link; they must not join later.
  rememberForgotten();
  dropFromAddress();
  render();
}

async function openLink(link) {
  if (opening === link) return;
  opening = link;
  joinLink = null;
  clearTimeout(retryTimer);
  if (linkProblem) render(); // Try again shows that it is working
  const first = !stored(KEYS.link);
  let result = null;
  try {
    result = await store.connect(link);
    if (opening !== link) return;
    addressLink = linkProblem = null;
    if (store.getState().status === 'denied') showRefused();
    else hideRefused();
  } catch (error) {
    if (opening !== link) return; // cancelled, or a newer link is being checked
    linkProblem = null;
    if (['offline', 'busy', 'failed'].includes(error.code)) {
      addressLink = link; // tried again on reconnect
      const message = error.code === 'offline' ? 'You are offline, so the link cannot be checked yet.' : error.message;
      // With no list of its own link yet, anything added here would be lost from view on joining.
      if (first) {
        linkProblem = message;
        retryTimer = setTimeout(() => openLink(link), 30_000);
      } else toast(message);
    } else {
      addressLink = null;
      if (store.getState().mode === 'github' && store.getState().status !== 'denied') {
        // The list this phone already has still works; keep it.
        keepInAddress();
        toast(WRONG_LINK);
      } else showRefused();
    }
  } finally {
    if (opening === link) {
      opening = null;
      joining = !!linkProblem;
      render();
    }
  }
  if (result && !refused) await joined(result, first);
}

// ---- events ----

store.subscribe(render);
store.subscribe(({ mode }) => {
  if (mode !== 'github' || !wasForgotten()) return;
  forgotten = false;
  try {
    storage.removeItem(FORGOTTEN);
  } catch {
    // It stays; a fresh link still connects.
  }
});
prefs.subscribe(render);
onSheetsChange((count) => {
  if (!count) queueMicrotask(render);
});

let typed = false; // the last move was to a new address, not Back or Forward
window.addEventListener('popstate', (event) => {
  typed = event.state === null;
  if (typed) return;
  // An older entry may hold no link, or one this phone has since forgotten or replaced.
  if (wasForgotten()) dropFromAddress();
  else if (store.getState().mode === 'github') keepInAddress();
});
window.addEventListener('hashchange', () => {
  const link = parseLink(location.hash);
  if (link && typed) openLink(link);
});
window.addEventListener('online', () => {
  if (addressLink) openLink(addressLink);
  render();
});
window.addEventListener('offline', () => {
  render();
  // The store learns it too, so open forms say why they cannot save.
  store.refresh();
});

let clockTimer;
function tick() {
  clearTimeout(clockTimer);
  // Once a minute for plans falling due, and exactly when the Bangkok day turns.
  clockTimer = setTimeout(() => {
    if (document.visibilityState === 'visible') render();
    tick();
  }, Math.min(60_000, msUntilNextDay(Date.now()) + 50));
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (addressLink) openLink(addressLink);
  render();
  tick();
});

window.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  if (event.target.closest?.('input, textarea, select, dialog:modal') || !screens) return;
  event.preventDefault();
  ctx.go('places');
  screens.places.focusSearch();
});

render();
if (joinLink) openLink(joinLink);
// A bare address with a stored link gets the link back, for Add to Home Screen.
else if (store.getState().mode === 'github') keepInAddress();
store.startAuto();
tick();
takeKept();

// ---- a new version ----

// The page runs one version whole. A new worker waits; it is let in only while the page is in the
// background with nothing open, and the page then reloads once.
const worker = navigator.serviceWorker;
let registration = null;
let controlled = !!worker?.controller;
let outdated = false; // another version has taken over
let updating = null;

const idle = () =>
  document.visibilityState === 'hidden' && !sheetsOpen() && !refused && !closeWinner && !ctx.spinning && !store.getState().saving
  && !document.querySelector('.toast-action') && !document.activeElement?.matches('input, textarea');

function maybeUpdate() {
  clearTimeout(updating);
  // Not at once: a page being left or reloaded is hidden too, and must not change under the next one.
  updating = setTimeout(() => {
    if (!idle()) return;
    if (outdated) {
      outdated = false;
      location.reload();
    } else registration?.waiting?.postMessage('activate');
  }, 1000);
}

worker?.addEventListener('controllerchange', () => {
  // The first worker taking an uncontrolled page is the same version.
  if (controlled) outdated = true;
  controlled = true;
  maybeUpdate();
});
worker?.register('./sw.js').then((made) => {
  registration = made;
  made.addEventListener('updatefound', () => made.installing?.addEventListener('statechange', maybeUpdate));
  maybeUpdate();
}).catch(() => {});
document.addEventListener('visibilitychange', maybeUpdate);
