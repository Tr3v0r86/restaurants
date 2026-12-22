import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaFor } from '../site/app/area.js';
import { apply, LIMITS, serialize, validate } from '../site/app/core.js';
import { parseMapsUrl } from '../site/app/maps.js';
import { KEYS } from '../site/app/store.js';
import { resolveDb } from '../tools/resolve.mjs';
import { book, fakeHub, manualTimers, memory, NOW, phone, seedFetch, seeded, settled } from './helpers.mjs';

const code = (expected) => (error) => error.name === 'StoreError' && error.code === expected;
const add = (store, text) => store.dispatch({ type: 'addPlaces', text });
const maps = (name, address, id) =>
  `https://www.google.com/maps/place/${encodeURIComponent(`${name}, ${address}`)}/data=!1s${id}`;
const unlinked = (hub, options) =>
  phone(null, { fetch: (url, o) => (String(url).startsWith('https://api.') ? hub.fetch(url, o) : seedFetch()), ...options });
const gate = () => {
  let open;
  const promise = new Promise((done) => (open = done));
  return { promise, open };
};
const tick = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done));
};

// ---- nothing invalid is ever written ----

test('an empty or long ftid is no place id', () => {
  for (const ftid of ['', 'junk', `0x${'a'.repeat(120)}:0x1`]) {
    assert.equal(parseMapsUrl(`https://www.google.com/maps?q=Foo&ftid=${ftid}`).placeId, null, ftid);
    const b = book();
    assert.equal(b.add(`https://www.google.com/maps?q=Foo&ftid=${ftid}`).added[0].googlePlaceId, null);
    validate(b.db);
  }
  assert.equal(parseMapsUrl('https://www.google.com/maps?q=Foo&ftid=0xA:0xB').placeId, '0xa:0xb');
});

test('a url that outgrows the limit when encoded is refused', () => {
  const b = book();
  const { id } = b.add('Chez Papa').added[0];
  const url = `https://www.google.com/maps/place/${'ร'.repeat(900)}`;
  assert.ok(url.length < LIMITS.url);
  assert.throws(() => b.run({ type: 'editPlace', id, rev: 1, changes: { url } }), code('limit'));
  validate(b.db);
});

test('apply refuses any change that would not load again, on the phone and on GitHub', async () => {
  const action = { type: 'savePlan', id: 'x'.repeat(101), date: '2026-12-25' };
  const hub = fakeHub();
  const storage = memory();
  for (const store of [phone(hub), phone(null, { storage })]) {
    const placeId = (await settled(store)).db.places[0].id;
    await assert.rejects(store.dispatch({ ...action, placeId }), code('bad_input'));
  }
  assert.equal(hub.content, seeded());
  assert.equal(storage.getItem(KEYS.db), seeded());
});

test('a malformed link or half an emoji never escapes as a raw exception', () => {
  const b = book();
  const { id } = b.add('Chez Papa').added[0];
  for (const changes of [{ url: 'https://[' }, { url: 'https://[bad' }, { bookingUrl: 'https://[' }]) {
    assert.throws(() => b.run({ type: 'editPlace', id, rev: 1, changes }), code('bad_input'));
  }
  assert.deepEqual(b.add('Good\nHalf \uD83C').added.map((p) => p.name), ['Good', 'Half \uFFFD']);
  assert.equal(b.run({ type: 'editPlace', id, rev: 1, changes: { name: 'Pa \uDF5C' } }).name, 'Pa \uFFFD');
  validate(b.db);
});

test('one bad lookup result fails that place only', async () => {
  const b = book();
  b.add('https://maps.app.goo.gl/bad\nhttps://maps.app.goo.gl/good');
  const fetch = async (url) => new Response(null, {
    status: 302,
    headers: { location: url.endsWith('bad') ? 'https://www.google.com/maps?q=Bad&ftid=' : maps('Good', 'Silom Rd, Bangkok', '0x1:0x2') },
  });
  const real = await resolveDb(b.db, { fetch });
  assert.deepEqual([real.found, real.failed, real.db.places.map((p) => p.name)], [2, 0, ['Bad', 'Good']]);

  const rules = (db, action, ctx) => {
    if (action.outcome.name === 'Bad') throw new Error('not valid');
    return apply(db, action, ctx);
  };
  const out = await resolveDb(b.db, { fetch, rules });
  assert.deepEqual([out.found, out.failed, out.db.places.map((p) => p.lookup)], [1, 1, ['failed', null]]);
  assert.equal(out.db.places[1].name, 'Good');
});

// ---- a save whose answer is lost ----

/** A phone whose PUTs reach GitHub while `net.lose` says how their answers are lost. */
function flaky() {
  const hub = fakeHub();
  const net = { lose: 0, how: 'drop', deaf: false };
  const fetch = async (url, options) => {
    if (net.deaf && options.method !== 'PUT') throw new TypeError('gone');
    const res = await hub.fetch(url, options);
    if (options.method !== 'PUT' || !net.lose) return res;
    net.lose--;
    if (net.how === '502') return new Response('{}', { status: 502 });
    if (net.how === 'body') return new Response('<', { status: 200 });
    throw new TypeError('connection lost');
  };
  return { hub, net, a: phone(hub, { fetch }) };
}

test('a lost answer after a save is success, and nothing is saved twice', async () => {
  for (const how of ['drop', '502', 'body']) {
    const { hub, net, a } = flaky();
    const placeId = (await settled(a)).db.places[0].id;
    Object.assign(net, { lose: 1, how });
    const plan = await a.dispatch({ type: 'savePlan', placeId, date: '2026-12-25' });
    assert.deepEqual(hub.db.plans.map((p) => p.id), [plan.id], how);
    assert.equal(a.getState().db.plans.length, 1);
    assert.equal(a.getState().status, 'ready');
  }
});

test('a PUT that never arrived is sent again', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  let drop = true;
  hub.delay = async (r) => {
    if (r.method === 'GET' && drop) {
      drop = false;
      hub.failNext('network'); // the next request is the PUT
    }
  };
  await add(a, 'Once');
  assert.equal(hub.db.places.filter((p) => p.name === 'Once').length, 1);
});

test('when it cannot be confirmed it says so, and the same submit reuses its id', async () => {
  const { hub, net, a } = flaky();
  const placeId = (await settled(a)).db.places[0].id;
  const input = { type: 'savePlan', placeId, date: '2026-12-25' };
  let failure;
  net.lose = 1;
  hub.delay = async (r) => {
    if (r.method === 'PUT') net.deaf = true;
  };
  await assert.rejects(a.dispatch(input), (e) => {
    failure = e;
    return e.code === 'offline' && e.unconfirmed && /Could not confirm/.test(e.message);
  });
  assert.equal(hub.db.plans.length, 1);
  assert.equal(failure.action.id, hub.db.plans[0].id);
  net.deaf = false;
  hub.delay = 0;
  await a.dispatch(input);
  assert.equal(hub.db.plans.length, 1);
  await a.dispatch(input);
  assert.equal(hub.db.plans.length, 2, 'once confirmed, a new submit is a new plan');
});

// ---- connect, forget, status, polling ----

test('a failed connect leaves the offline copy alone', async () => {
  const one = fakeHub();
  const two = fakeHub({ repo: 'owner/other' });
  const storage = memory();
  const a = phone(one, { storage, fetch: (url, o) => (String(url).includes('/owner/other/') ? two.fetch(url, o) : one.fetch(url, o)) });
  await settled(a);
  const before = storage.getItem(KEYS.cache);
  await assert.rejects(a.connect({ repo: two.repo, token: two.readOnlyToken }), code('denied'));
  assert.equal(storage.getItem(KEYS.cache), before);

  const fresh = memory();
  const b = unlinked(one, { storage: fresh });
  await settled(b);
  await assert.rejects(b.connect({ repo: one.repo, token: one.readOnlyToken }), code('denied'));
  assert.equal(fresh.getItem(KEYS.cache), null);
  await b.connect({ repo: one.repo, token: one.token });
  assert.ok(fresh.getItem(KEYS.cache).includes(one.repo));
});

test('forget() and a newer connect cancel a connect in progress', async () => {
  const hub = fakeHub();
  const storage = memory();
  const a = unlinked(hub, { storage });
  await settled(a);
  const slow = gate();
  hub.delay = () => slow.promise;
  const connecting = assert.rejects(a.connect({ repo: hub.repo, token: hub.token }), code('failed'));
  await tick();
  await a.forget();
  hub.delay = 0;
  slow.open();
  await connecting;
  assert.deepEqual([a.getState().mode, a.privateLink('a')], ['local', null]);
  assert.deepEqual([storage.getItem(KEYS.link), storage.getItem(KEYS.cache)], [null, null]);

  const [first, second] = await Promise.allSettled([
    a.connect({ repo: hub.repo, token: hub.token }), a.connect({ repo: hub.repo, token: hub.token, me: 'b' }),
  ]);
  assert.deepEqual([first.status, second.status, a.getState().me], ['rejected', 'fulfilled', 'b']);
});

test('a save refused by a rule while the first refresh is in flight does not leave "loading"', async () => {
  const hub = fakeHub();
  const storage = memory();
  const other = phone(hub, { me: 'b' });
  await settled(phone(hub, { storage }));
  const id = (await settled(other)).db.places[0].id;
  await other.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'b' } });
  const slow = gate();
  let held = false;
  hub.delay = async () => {
    if (held) return;
    held = true;
    await slow.promise;
  };
  const a = phone(hub, { storage }); // its first refresh is stuck
  await assert.rejects(a.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'a' } }), code('conflict'));
  slow.open();
  await tick();
  assert.deepEqual([a.getState().status, a.getState().error], ['ready', null]);
});

test('a retried lookup is polled fast again', async () => {
  const hub = fakeHub();
  const timers = manualTimers();
  let now = Date.parse(NOW);
  const a = phone(hub, { timers, clock: () => now });
  await settled(a);
  a.startAuto();
  const { added: [place] } = await add(a, 'https://maps.app.goo.gl/abc');
  assert.deepEqual(timers.delays(), [5000]);
  const db = hub.db;
  Object.assign(db.places.at(-1), { lookup: 'failed', lookupError: 'No.', rev: 2 });
  hub.write(db);
  now += 300_000;
  await timers.fire();
  assert.deepEqual(timers.delays(), [30_000]);
  await a.dispatch({ type: 'editPlace', id: place.id, rev: 2, changes: { url: place.url } });
  assert.deepEqual(timers.delays(), [5000]);
});

// ---- rules ----

test('a corrected link takes the old address and derived area with it', () => {
  const old = maps('Kaiju', '135 Sukhumvit 53, Watthana', '0x1:0x1');
  const right = maps('Other', '9 Silom Rd, Bang Rak', '0x2:0x2');
  const start = () => {
    const b = book();
    const place = b.add(old).added[0];
    assert.equal(place.area, 'Thong Lo');
    return { b, place, edit: (changes, rev = 1) => b.run({ type: 'editPlace', id: place.id, rev, changes }) };
  };

  const full = start().edit({ url: right });
  assert.deepEqual([full.address, full.area], ['9 Silom Rd, Bang Rak', 'Silom']);

  // A form sends every field back.
  const whole = start();
  const sent = whole.edit({ url: right, address: whole.place.address, area: 'Thong Lo' });
  assert.deepEqual([sent.address, sent.area], ['9 Silom Rd, Bang Rak', 'Silom']);

  const short = start();
  const waiting = short.edit({ url: 'https://maps.app.goo.gl/new' });
  assert.deepEqual([waiting.address, waiting.area], [null, null]);
  const done = short.b.run({
    type: 'resolvePlace', id: waiting.id, url: waiting.url,
    outcome: { ok: true, name: 'Other', address: '9 Silom Rd', placeId: '0x2:0x2' },
  });
  assert.deepEqual([done.address, done.area], ['9 Silom Rd', 'Silom']);

  const typed = start();
  typed.edit({ area: 'By the office' });
  const kept = typed.edit({ url: right }, 2);
  assert.deepEqual([kept.address, kept.area], ['9 Silom Rd, Bang Rak', 'By the office']);

  assert.equal(start().edit({ url: right, address: 'Mine' }).address, 'Mine');
});

const dinner = () => {
  const b = book();
  const { id: placeId } = b.add('Chez Papa').added[0];
  const plan = (who) => b.run({ type: 'savePlan', placeId, date: '2026-12-24' }, who).id;
  return { b, placeId, plan, status: (id) => b.db.plans.find((p) => p.id === id).status };
};

test('two plans for one dinner: one visit, the second plan is cancelled', () => {
  const { b, placeId, plan, status } = dinner();
  const [p1, p2] = [plan('a'), plan('b')];
  const visit = b.run({ type: 'saveVisit', placeId, planId: p1 });
  const action = { type: 'saveVisit', placeId, planId: p2 };
  assert.equal(b.run(action, 'b').id, visit.id);
  assert.deepEqual([status(p1), status(p2)], ['went', 'cancelled']);
  const db = b.db;
  b.run(action, 'b');
  assert.equal(b.db, db);

  const removed = b.run({ type: 'removeVisit', id: visit.id, rev: visit.rev });
  assert.deepEqual([status(p1), status(p2)], ['planned', 'cancelled']);
  b.run({ type: 'restoreVisit', id: removed.id });
  assert.deepEqual([status(p1), status(p2), b.db.visits.length], ['went', 'cancelled', 1]);
});

test('a removed visit is not revived beside a live one for that day', () => {
  const { b, placeId, plan } = dinner();
  const p1 = plan('a');
  const old = b.run({ type: 'saveVisit', placeId, planId: p1, date: '2026-12-23' });
  b.run({ type: 'removeVisit', id: old.id, rev: old.rev });
  b.run({ type: 'editPlan', id: p1, rev: 3, changes: { status: 'cancelled' } });
  const live = b.run({ type: 'saveVisit', placeId, date: '2026-12-24' });
  assert.equal(b.run({ type: 'saveVisit', placeId, planId: p1 }).id, live.id);
  assert.equal(b.db.visits.filter((v) => !v.removedAt).length, 1);
});

test('a visit cannot be moved onto another visit for that place', () => {
  const { b, placeId } = dinner();
  const first = b.run({ type: 'saveVisit', placeId, date: '2026-12-23' });
  const second = b.run({ type: 'saveVisit', placeId, date: '2026-12-24' });
  assert.throws(
    () => b.run({ type: 'editVisit', id: second.id, rev: 1, changes: { date: '2026-12-23' } }),
    (e) => e.code === 'duplicate' && e.current.id === first.id,
  );
});

test('merging twins leaves one visit per dinner and loses no review', () => {
  const twins = (secondReviewer) => {
    const b = book();
    const [one] = b.add('https://maps.app.goo.gl/one').added;
    const [two] = b.add('https://maps.app.goo.gl/two').added;
    const visit = (placeId, who, extra) => {
      const plan = b.run({ type: 'savePlan', placeId, date: '2026-12-24' }, who);
      const v = b.run({ type: 'saveVisit', placeId, planId: plan.id, ...extra }, who);
      b.run({ type: 'saveReview', visitId: v.id, rating: who === 'a' ? 4 : 2 }, who);
    };
    visit(one.id, 'a', {});
    visit(two.id, secondReviewer, { spend: 900 });
    for (const place of [one, two]) {
      b.run({ type: 'resolvePlace', id: place.id, url: place.url, outcome: { ok: true, name: 'Same', placeId: '0x9:0x9' } });
    }
    validate(b.db);
    return b.db;
  };

  const merged = twins('b');
  assert.equal(merged.visits.length, 1);
  const [only] = merged.visits;
  assert.deepEqual([only.reviews.a.rating, only.reviews.b.rating, only.spend], [4, 2, 900]);
  assert.deepEqual(merged.plans.map((p) => p.status), ['went', 'cancelled']);

  const clash = twins('a');
  assert.equal(clash.visits.length, 1, 'the same words from the same person are one review');
});

test('merging twins keeps both visits when one person reviewed them differently', () => {
  const b = book();
  const places = ['one', 'two'].map((x) => b.add(`https://maps.app.goo.gl/${x}`).added[0]);
  places.forEach((place, i) => {
    const v = b.run({ type: 'saveVisit', placeId: place.id, date: '2026-12-24' });
    b.run({ type: 'saveReview', visitId: v.id, rating: i + 1 });
  });
  for (const place of places) {
    b.run({ type: 'resolvePlace', id: place.id, url: place.url, outcome: { ok: true, name: 'Same', placeId: '0x9:0x9' } });
  }
  assert.deepEqual(b.db.visits.map((v) => v.reviews.a.rating), [1, 2]);
  serialize(validate(b.db));
});

test('more Bangkok address forms', () => {
  const cases = {
    '12 U Thong Rd, Phra Nakhon Si Ayutthaya': null,
    'ถนนอู่ทอง พระนครศรีอยุธยา 13000': null,
    'Sukhumvit Road Soi 23, Watthana': 'Asok',
    'Sukhumvit Rd, Soi 11, Watthana': 'Nana',
    'Soi 38 Sukhumvit Rd, Khlong Toei': 'Thong Lo',
    '12 Sukhumvit Rd 26, Khlong Toei': 'Phrom Phong',
    'ซอยสุขุมวิท55 เขตวัฒนา': 'Thong Lo',
    'ถนนรัชดาภิเษก เขตห้วยขวาง กรุงเทพมหานคร 10310': 'Huai Khwang',
    '5 ถนนพระราม 9, ห้วยขวาง, กรุงเทพ': 'Huai Khwang',
    'เขตทวีวัฒนา': 'Thawi Watthana',
    '1319 Sukhumvit Rd, Watthana, Bangkok 10110': 'Watthana',
    'Sukhumvit Rd 10110, Watthana': 'Watthana',
    'Thong Lor Soi 10, Sukhumvit Rd': 'Thong Lo',
  };
  for (const [address, area] of Object.entries(cases)) assert.equal(areaFor(address), area, address);
});
