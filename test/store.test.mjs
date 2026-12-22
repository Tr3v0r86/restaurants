import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serialize } from '../site/app/core.js';
import { fromBase64, toBase64 } from '../site/app/backends/github.js';
import { createStore, KEYS, parseLink } from '../site/app/store.js';
import { fakeHub, fakeVisibility, manualTimers, memory, NOW, phone, seedFetch, seeded, settled } from './helpers.mjs';

// A phone with no link yet, which can still reach the hub when it connects.
const unlinked = (hub, options) =>
  phone(null, { fetch: (url, o) => (String(url).startsWith('https://api.') ? hub.fetch(url, o) : seedFetch()), ...options });
const code = (expected) => (error) => error.name === 'StoreError' && error.code === expected;
const names = (store) => store.getState().db.places.map((p) => p.name);
const first = (store) => store.getState().db.places[0];
const add = (store, text) => store.dispatch({ type: 'addPlaces', text });

function gate() {
  let open;
  const promise = new Promise((done) => (open = done));
  return { promise, open };
}
const tick = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done));
};

test('a phone on its own is seeded, saves to storage and survives a reload', async () => {
  const storage = memory();
  const a = phone(null, { storage });
  assert.equal(a.getState().status, 'loading');
  let state = await settled(a);
  assert.deepEqual([state.mode, state.status, state.db.places.length, state.saving, state.me], ['local', 'ready', 9, false, 'a']);
  assert.equal(state.lastSync, NOW);
  assert.equal(a.privateLink('b'), null);
  const result = await add(a, 'ร้านใหม่');
  assert.equal(result.added[0].name, 'ร้านใหม่');
  const offline = phone(null, { storage, fetch: async () => { throw new Error('offline'); } });
  state = await settled(offline);
  assert.equal(state.db.places.at(-1).name, 'ร้านใหม่');
  await a.connect({ me: 'b' });
  assert.equal(a.getState().me, 'b');
  assert.equal((await settled(phone(null, { storage, me: null }))).me, 'b');
});

test('first load failing is "failed" with no db, never an empty list, and a retry recovers', async () => {
  let online = false;
  const fetch = async () => (online ? seedFetch() : Promise.reject(new TypeError('x')));
  const a = phone(null, { fetch });
  let state = await settled(a);
  assert.deepEqual([state.status, state.db], ['failed', null]);
  await assert.rejects(add(a, 'x'), code('failed'));
  online = true;
  assert.equal((await settled(a)).db.places.length, 9);
});

test('storage blocked: reading works, saving is refused plainly and rolled back', async () => {
  const blocked = () => { throw new Error('SecurityError'); };
  for (const storage of [{ getItem: blocked, setItem: blocked, removeItem: blocked }, null]) {
    const a = createStore({ storage, fetch: seedFetch, visibility: fakeVisibility() });
    assert.equal((await settled(a)).db.places.length, 9);
    await assert.rejects(add(a, 'x'), (e) => e.code === 'failed' && /could not save/.test(e.message));
    assert.equal(a.getState().db.places.length, 9);
    a.setDraft('add', { text: 'kept in memory' });
    assert.deepEqual(a.getDraft('add'), { text: 'kept in memory' });
  }
});

test('storage full', async () => {
  const storage = memory();
  const a = phone(null, { storage });
  await settled(a);
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  await assert.rejects(add(a, 'x'), code('failed'));
  assert.equal(a.getState().db.places.length, 9);
});

test('a damaged local db is reported, never overwritten, and forget() clears it', async () => {
  for (const bad of ['{ nope', '{"version":2}']) {
    const storage = memory({ [KEYS.db]: bad });
    const a = phone(null, { storage });
    const state = await settled(a);
    assert.deepEqual([state.status, state.db], ['failed', null]);
    assert.match(state.error.message, /damaged/);
    await assert.rejects(add(a, 'x'), code('failed'));
    assert.equal(storage.getItem(KEYS.db), bad);
    await a.forget();
    assert.equal(a.getState().db.places.length, 9);
  }
});

test('subscribers see the change at once, then saved; input is refused before sending', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  const seen = [];
  const off = a.subscribe((s) => seen.push([s.saving, s.db.places.length]));
  const saving = add(a, 'New one');
  assert.deepEqual(seen, [[true, 10]]);
  await saving;
  assert.deepEqual(seen.at(-1), [false, 10]);
  assert.deepEqual(hub.commits, ['Add 1 place']);
  const sent = hub.requests.length;
  await assert.rejects(a.dispatch({ type: 'editPlace', id: first(a).id, rev: 1, changes: { price: 9 } }), code('bad_input'));
  assert.equal(hub.requests.length, sent);
  off();
});

test('writes go one at a time in order, and later ones build on earlier ones', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  const id = first(a).id;
  const results = await Promise.all([
    a.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'one' } }),
    a.dispatch({ type: 'editPlace', id, rev: 2, changes: { note: 'two' } }),
    add(a, 'Three'),
  ]);
  assert.equal(results[1].rev, 3);
  assert.deepEqual(hub.commits, ['Edit a place', 'Edit a place', 'Add 1 place']);
  assert.equal(hub.db.places[0].note, 'two');
});

test('two phones saving at once both succeed', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  const b = phone(hub, { me: 'b' });
  await settled(a);
  await settled(b);
  const id = first(a).id;
  const hold = gate();
  let reads = 0;
  // Both read the same sha before either writes.
  hub.delay = async (r) => {
    if (r.method === 'GET' && ++reads <= 2) {
      if (reads === 2) hold.open();
      await hold.promise;
    }
  };
  await Promise.all([
    a.dispatch({ type: 'setKeen', id, keen: true }),
    b.dispatch({ type: 'setKeen', id, keen: true }),
    add(a, 'From A'),
    add(b, 'From B'),
  ]);
  assert.ok(hub.requests.filter((r) => r.method === 'PUT').length > 4, 'at least one 409 was retried');
  assert.deepEqual(hub.db.places[0].keen, ['a', 'b']);
  assert.deepEqual(hub.db.places.slice(9).map((p) => p.name).sort(), ['From A', 'From B']);
  assert.deepEqual((await settled(a)).db, (await settled(b)).db);
});

test('a stale edit is a conflict carrying the current record, and the change rolls back', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  const b = phone(hub, { me: 'b' });
  await settled(a);
  await settled(b);
  const id = first(a).id;
  await b.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'from B' } });
  await assert.rejects(
    a.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'from A' } }),
    (e) => e.code === 'conflict' && e.current.note === 'from B' && e.current.rev === 2,
  );
  assert.equal(first(a).note, 'from B');
  assert.equal(a.getState().status, 'ready');
});

test('a save that keeps being rejected gives up after five retries', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  let other = 0;
  hub.delay = async (r) => {
    if (r.method === 'GET') {
      const db = hub.db;
      db.people.b = `B${++other}`;
      hub.write(db);
    }
  };
  await assert.rejects(add(a, 'x'), code('conflict'));
  assert.equal(hub.requests.filter((r) => r.method === 'PUT').length, 6);
  assert.equal(a.getState().saving, false);
});

test('offline: the cache is shown, saving is refused, nothing is queued', async () => {
  const hub = fakeHub();
  const storage = memory();
  await settled(phone(hub, { storage }));
  hub.offline = true;
  const a = phone(hub, { storage });
  assert.equal(a.getState().db.places.length, 9, 'cache is there before any request answers');
  const state = await settled(a);
  assert.deepEqual([state.status, state.lastSync, state.error.message], ['offline', NOW, 'You are offline.']);
  await assert.rejects(add(a, 'x'), code('offline'));
  assert.equal(a.getState().db.places.length, 9);
  hub.offline = false;
  assert.equal((await settled(a)).status, 'ready');
  assert.equal(hub.db.places.length, 9);
});

test('dead token, rate limit, server error and missing file each say their own thing', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  hub.revoked = true;
  let state = await settled(a);
  assert.deepEqual([state.status, state.error.message, state.db.places.length], ['denied', 'This link no longer works.', 9]);
  await assert.rejects(add(a, 'x'), code('denied'));
  hub.revoked = false;

  hub.limitedUntil = Date.parse(NOW) / 1000 + 170;
  await assert.rejects(add(a, 'x'), (e) => e.code === 'busy' && e.message === 'GitHub is busy, try again in 3 minutes.');
  assert.equal(a.getState().status, 'busy');
  hub.limitedUntil = null;

  hub.failNext(500);
  assert.equal((await settled(a)).status, 'failed');
  hub.failNext(404);
  assert.equal((await settled(a)).status, 'denied');
  hub.failNext('network');
  assert.equal((await settled(a)).status, 'offline');
  assert.equal((await settled(a)).status, 'ready');
});

test('a damaged shared file is never written over and the last copy stays on screen', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  for (const bad of ['{ nope', '{"version":2,"places":[]}']) {
    hub.content = bad;
    const state = await settled(a);
    assert.deepEqual([state.status, state.db.places.length], ['failed', 9]);
    await assert.rejects(add(a, 'x'), code('failed'));
    assert.equal(hub.content, bad);
    assert.equal((await settled(phone(hub))).db, null);
  }
});

test('UTF-8 and Thai survive both ways, also for a file too big to come inline', async () => {
  const text = 'ร้านอาหาร ส้มตำ — café 🍜';
  assert.equal(fromBase64(toBase64(text)), text);
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  await add(a, text);
  assert.equal(hub.db.places.at(-1).name, text);
  hub.inline = 100;
  assert.equal((await settled(phone(hub, { me: 'b' }))).db.places.at(-1).name, text);
});

test('an unchanged file is a 304 and tells no one', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  const before = (await settled(a)).db;
  let calls = 0;
  a.subscribe(() => calls++);
  await a.refresh();
  assert.ok(hub.requests.at(-1).headers['if-none-match']);
  assert.equal(a.getState().db, before);
  assert.equal(calls, 0);
});

test('a refresh answer older than the last save is thrown away', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  const slow = gate();
  hub.delay = () => slow.promise;
  const stale = a.refresh(); // answered now with 9 places, delivered late
  hub.delay = 0;
  await add(a, 'Newer');
  slow.open();
  await stale;
  assert.equal(a.getState().db.places.length, 10);
  assert.equal(a.getState().status, 'ready');
});

test('of two refreshes, the later answer wins whatever order they arrive in', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  const slow = gate();
  hub.delay = () => slow.promise;
  hub.failNext('network');
  const older = a.refresh();
  hub.delay = 0;
  const db = hub.db;
  db.people.a = 'Ann';
  hub.write(db);
  await a.refresh();
  slow.open();
  await older;
  assert.deepEqual([a.getState().status, a.getState().db.people.a], ['ready', 'Ann']);
});

test('hold() keeps refresh results back until the last release; a save cancels a held one', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  const b = phone(hub, { me: 'b' });
  await settled(a);
  await settled(b);
  const one = a.hold();
  const two = a.hold();
  await add(b, 'From B');
  await a.refresh();
  assert.equal(names(a).length, 9);
  one();
  one();
  assert.equal(names(a).length, 9);
  two();
  assert.equal(names(a).length, 10);

  const release = a.hold();
  await add(b, 'Again B');
  await a.refresh();
  await add(a, 'From A');
  assert.equal(names(a).length, 12, 'my own save shows, with what it was saved onto');
  release();
  assert.equal(names(a).length, 12);

  const early = phone(hub);
  const free = early.hold();
  assert.equal((await settled(early)).db.places.length, 12, 'the first load is not held');
  free();
});

test('auto refresh: 30 s while visible, 5 s for two minutes while a lookup is pending', async () => {
  const hub = fakeHub();
  const timers = manualTimers();
  const visibility = fakeVisibility();
  let now = Date.parse(NOW);
  const a = phone(hub, { timers, visibility, clock: () => now });
  await settled(a);
  const stop = a.startAuto();
  assert.equal(a.startAuto(), stop);
  assert.deepEqual(timers.delays(), [30_000]);
  await add(a, 'https://maps.app.goo.gl/abc');
  assert.deepEqual(timers.delays(), [5000]);
  now += 121_000;
  await timers.fire();
  assert.deepEqual(timers.delays(), [30_000]);

  await visibility.set(false);
  assert.deepEqual(timers.delays(), []);
  let reads = hub.requests.length;
  await visibility.set(true);
  assert.equal(hub.requests.length, reads + 1);
  await visibility.reconnect();
  assert.equal(hub.requests.length, reads + 2);

  hub.limitedUntil = now / 1000 + 600;
  await timers.fire();
  assert.deepEqual(timers.delays(), [600_000]);
  hub.limitedUntil = null;
  hub.revoked = true;
  await timers.fire();
  assert.deepEqual(timers.delays(), [], 'a dead link is not polled');
  hub.revoked = false;
  await visibility.set(true);
  assert.deepEqual(timers.delays(), [30_000]);
  stop();
  reads = hub.requests.length;
  await visibility.set(true);
  assert.deepEqual([hub.requests.length, timers.delays()], [reads, []]);
});

test('connect checks read and write, offers this phone’s data, and imports it', async () => {
  const hub = fakeHub();
  const storage = memory();
  const a = unlinked(hub, { storage });
  await settled(a);
  await add(a, 'Only mine');
  const { canImport } = await a.connect({ repo: hub.repo, token: hub.token, me: 'a' });
  assert.equal(canImport, true);
  assert.deepEqual([a.getState().mode, a.getState().repo, a.getState().status], ['github', hub.repo, 'ready']);
  assert.deepEqual(hub.commits, ['Check access']);
  assert.equal(hub.content, seeded());
  await a.dispatch({ type: 'importLocal' });
  assert.equal(hub.db.places.at(-1).name, 'Only mine');
  assert.equal(hub.db.seeded, false);

  const b = unlinked(hub);
  await settled(b);
  const link = parseLink(new URL(a.privateLink('b')).hash);
  assert.deepEqual(link, { repo: hub.repo, token: hub.token, me: 'b' });
  assert.deepEqual(await b.connect(link), { canImport: false });
  assert.equal(b.getState().me, 'b');
  assert.equal(b.getState().db.places.length, 10);
  const commits = hub.commits.length;
  await b.connect(link);
  assert.equal(hub.commits.length, commits, 'opening the same link again writes nothing');
  await assert.rejects(phone(null).dispatch({ type: 'importLocal' }), code('bad_input'));
});

test('cancelConnect() makes a late answer, good or bad, write nothing', async () => {
  for (const reachable of [true, false]) {
    const hub = fakeHub();
    const storage = memory();
    const a = unlinked(hub, { storage });
    await settled(a);
    await add(a, 'Only mine');
    const before = [...storage.values];
    const slow = gate();
    hub.delay = () => slow.promise;
    hub.offline = !reachable;
    const joining = assert.rejects(a.connect({ repo: hub.repo, token: hub.token, me: 'b' }), code(reachable ? 'failed' : 'offline'));
    await tick();
    a.cancelConnect();
    hub.delay = 0;
    slow.open();
    await joining;
    assert.deepEqual([...storage.values], before);
    assert.deepEqual([a.getState().mode, a.getState().me, a.privateLink('a')], ['local', 'a', null]);
  }
});

test('connect refuses a bad, read-only or unreachable link and stays as it was', async () => {
  const hub = fakeHub();
  const storage = memory();
  const a = unlinked(hub, { storage });
  await settled(a);
  const attempts = [
    [{ repo: 'nope', token: hub.token }, 'bad_input'], [{ repo: '../x', token: hub.token }, 'bad_input'],
    [{ repo: hub.repo, token: 'has space' }, 'bad_input'], [{ repo: hub.repo, token: '' }, 'bad_input'],
    [{ repo: hub.repo, token: 'wrong' }, 'denied'], [{ repo: 'other/repo', token: hub.token }, 'denied'],
    [{ repo: hub.repo, token: hub.readOnlyToken }, 'denied'],
  ];
  for (const [link, expected] of attempts) {
    await assert.rejects(a.connect(link), code(expected), JSON.stringify(link));
  }
  await assert.rejects(a.connect({ repo: hub.repo, token: hub.readOnlyToken }), /read but not save/);
  hub.offline = true;
  await assert.rejects(a.connect({ repo: hub.repo, token: hub.token }), code('offline'));
  assert.equal(a.getState().mode, 'local');
  assert.equal(storage.getItem(KEYS.link), null);
  assert.equal(parseLink('#tab=places'), null);
});

test('the token leaves through nothing but the private link', async () => {
  const token = 'github_pat_SECRETSECRET';
  const hub = fakeHub({ token });
  const storage = memory();
  const a = phone(hub, { storage });
  const seen = [];
  a.subscribe((s) => seen.push(JSON.stringify(s)));
  await settled(a);
  await add(a, 'One');
  const failures = [() => (hub.offline = true), () => ((hub.offline = false), (hub.revoked = true)), () => ((hub.revoked = false), hub.failNext(500, 500))];
  for (const fail of failures) {
    fail();
    await a.refresh();
    await assert.rejects(add(a, 'Two'), (e) => !`${e.message}${e.stack}${JSON.stringify(e)}`.includes('SECRET'));
  }
  // A fetch that quotes the header in its own error.
  const b = phone(null, { fetch: async (url, o) => { if (o?.headers) throw new TypeError(`bad header ${o.headers.authorization}`); return seedFetch(); } });
  await settled(b);
  await assert.rejects(b.connect({ repo: hub.repo, token }), (e) => !`${e.message}${e.stack}${e.cause}`.includes('SECRET'));

  assert.ok(!seen.join('').includes('SECRET'));
  assert.ok(!serialize(a.getState().db).includes('SECRET'));
  assert.ok(!hub.content.includes('SECRET') && !hub.commits.join('').includes('SECRET'));
  assert.ok(!storage.getItem(KEYS.cache).includes('SECRET'));
  assert.ok(hub.requests.every((r) => !r.path.includes('SECRET') && !(r.body ?? '').includes('SECRET')));
  assert.ok(a.privateLink('b').includes(`token=${token}&me=b`));
});

test('commit messages carry no personal text', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  await settled(a);
  await a.dispatch({ type: 'setPeople', a: 'Personal', b: 'Name' });
  const { added } = await add(a, 'Private Place\nSecond');
  await a.dispatch({ type: 'savePlan', placeId: added[0].id, date: '2026-12-25', note: 'Private note' });
  assert.deepEqual(hub.commits, ['Set names', 'Add 2 places', 'Save a plan']);
});

test('a retried action reuses its ids, and a save that landed unheard does not add twice', async () => {
  const hub = fakeHub();
  let drop = false;
  const fetch = async (url, options) => {
    const res = await hub.fetch(url, options);
    if (drop && options.method === 'PUT') throw new TypeError('connection lost');
    return res;
  };
  const a = phone(hub, { fetch });
  await settled(a);
  const action = { type: 'addPlaces', text: 'Once', ids: ['fixed'] };
  drop = true;
  await a.dispatch(action); // every answer is lost; reading back shows it landed
  drop = false;
  await a.dispatch(action);
  assert.equal(hub.db.places.filter((p) => p.name === 'Once').length, 1);
});

test('drafts persist; forget() clears token, cache and drafts and stops pending writes', async () => {
  const hub = fakeHub();
  const storage = memory();
  const a = phone(hub, { storage });
  await settled(a);
  a.setDraft('add', { text: 'half typed' });
  a.setDraft('review', 'x');
  a.clearDraft('review');
  assert.deepEqual(phone(hub, { storage }).getDraft('add'), { text: 'half typed' });
  assert.equal(a.getDraft('review'), null);

  const slow = gate();
  hub.delay = () => slow.promise;
  const inflight = add(a, 'Never saved');
  const queued = add(a, 'Nor this');
  const results = Promise.allSettled([inflight, queued]);
  await tick();
  hub.delay = 0;
  await a.forget();
  slow.open();
  assert.deepEqual((await results).map((r) => r.status), ['rejected', 'rejected']);
  assert.equal(hub.db.places.length, 9);
  assert.deepEqual([...storage.values.keys()].filter((k) => k !== KEYS.db), []);
  assert.equal(a.getDraft('add'), null);
  assert.deepEqual([a.getState().mode, a.privateLink('a'), a.getState().repo], ['local', null, null]);
});
