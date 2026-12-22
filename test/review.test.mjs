// Faults found in review of the data layer, one test each.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, parseDb, serialize, validate } from '../site/app/core.js';
import { createLocalBackend, LOCAL_KEY } from '../site/app/backends/local.js';
import { parseMapsUrl } from '../site/app/maps.js';
import { resolveDb } from '../tools/resolve.mjs';
import { book, fakeHub, memory, phone, seedFetch, settled } from './helpers.mjs';

const code = (expected) => (error) => error.name === 'StoreError' && error.code === expected;
const gate = () => {
  let open;
  const promise = new Promise((done) => (open = done));
  return { promise, open };
};
const live = (db) => db.visits.filter((v) => !v.removedAt);

/** A phone that can be told to lose the answer to its next PUT and then go deaf. */
function flaky() {
  const hub = fakeHub();
  const net = { lose: false, deaf: false };
  const fetch = async (url, options) => {
    if (net.deaf) throw new TypeError('gone');
    const res = await hub.fetch(url, options);
    if (options.method !== 'PUT' || !net.lose) return res;
    Object.assign(net, { lose: false, deaf: true });
    throw new TypeError('connection lost');
  };
  return { hub, net, a: phone(hub, { fetch }) };
}
/** Dispatches, loses the answer, and leaves the phone unsure. */
async function unheard({ net, a }, input) {
  net.lose = true;
  await assert.rejects(a.dispatch(input), (e) => e.unconfirmed === true);
  net.deaf = false;
}
/** Dispatches; between the lost answer and the retry, `meanwhile` happens. */
async function retried(hub, input, meanwhile) {
  let lose = true;
  const a = phone(hub, {
    fetch: async (url, options) => {
      const res = await hub.fetch(url, options);
      if (options.method !== 'PUT' || !lose) return res;
      lose = false;
      await meanwhile();
      throw new TypeError('connection lost');
    },
  });
  await settled(a);
  return a.dispatch(input);
}

test('1: a slow second load does not put the seed back over a saved change', async () => {
  const storage = memory();
  const slow = gate();
  let calls = 0;
  const fetch = async () => {
    if (++calls === 2) await slow.promise;
    return seedFetch();
  };
  const backend = createLocalBackend({ storage, fetch });
  const first = backend.load();
  const second = backend.load();
  await first;
  await backend.commit((db) => apply(db, { type: 'addPlaces', text: 'Kept' }, { me: 'a', now: 0, newId: () => 'kept' }));
  slow.open();
  await second;
  assert.ok(storage.getItem(LOCAL_KEY).includes('Kept'));
  assert.ok((await backend.load()).places.some((p) => p.name === 'Kept'));
});

test('1: nor does a slow load in another tab', async () => {
  const storage = memory();
  const slow = gate();
  const late = createLocalBackend({ storage, fetch: () => slow.promise.then(seedFetch) }).load();
  const other = createLocalBackend({ storage, fetch: seedFetch });
  await other.commit((db) => apply(db, { type: 'addPlaces', text: 'Kept' }, { me: 'a', now: 0, newId: () => 'kept' }));
  slow.open();
  assert.ok((await late).places.some((p) => p.name === 'Kept'));
  assert.ok(storage.getItem(LOCAL_KEY).includes('Kept'));
});

test('2: an edit built on an edit that fails does not overwrite the other phone', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  const b = phone(hub, { me: 'b' });
  const id = (await settled(a)).db.places[0].id;
  await settled(b);
  await b.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'from B' } });
  const results = await Promise.allSettled([
    a.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'one' } }),
    a.dispatch({ type: 'editPlace', id, rev: 2, changes: { note: 'two' } }),
    a.dispatch({ type: 'editPlace', id, rev: 3, changes: { note: 'three' } }),
    a.dispatch({ type: 'setKeen', id, keen: true }),
  ]);
  assert.deepEqual(results.map((r) => r.reason?.code ?? r.status), ['conflict', 'conflict', 'conflict', 'fulfilled']);
  assert.equal(results[1].reason.current.note, 'from B');
  assert.equal(hub.db.places[0].note, 'from B');
  assert.equal(a.getState().db.places[0].note, 'from B');
  assert.equal(a.getState().saving, false);
});

test('2: a dependent edit does not clear the offline status its predecessor set', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  const id = (await settled(a)).db.places[0].id;
  hub.offline = true;
  await Promise.allSettled([
    a.dispatch({ type: 'editPlace', id, rev: 1, changes: { note: 'one' } }),
    a.dispatch({ type: 'editPlace', id, rev: 2, changes: { note: 'two' } }),
  ]);
  assert.equal(a.getState().status, 'offline');
});

test('3: a replayed spend does not record a second dinner after the date was corrected', async () => {
  const hub = fakeHub();
  const b = phone(hub, { me: 'b' });
  const placeId = (await settled(b)).db.places[0].id;
  const visit = await b.dispatch({ type: 'saveVisit', placeId, date: '2026-12-23' });
  const result = await retried(hub, { type: 'saveVisit', placeId, date: '2026-12-23', spend: 900 }, async () => {
    await b.refresh();
    await b.dispatch({ type: 'editVisit', id: visit.id, rev: 2, changes: { date: '2026-12-22' } });
  });
  assert.deepEqual(hub.db.visits.map((v) => [v.date, v.spend]), [['2026-12-22', 900]]);
  assert.equal(result.id, visit.id);
});

test('4: a replayed restore does not undo the other phone’s removal', async () => {
  const hub = fakeHub();
  const b = phone(hub, { me: 'b' });
  const id = (await settled(b)).db.places[0].id;
  await b.dispatch({ type: 'removePlace', id, rev: 1 });
  const result = await retried(hub, { type: 'restorePlace', id }, async () => {
    await b.refresh();
    await b.dispatch({ type: 'removePlace', id, rev: 3 });
  });
  assert.ok(hub.db.places[0].removedAt);
  assert.ok(result.removedAt, 'the answer is the record as it is now');
});

test('5: only the data part of a link gives a place id', () => {
  const id = (path) => parseMapsUrl(`https://www.google.com/maps${path}`).placeId;
  assert.equal(id('/place/Bravo!1s0x1:0x2/data=!1s0x3:0x4'), '0x3:0x4');
  assert.equal(id('/place/Bravo!1s0x1:0x2'), null);
  assert.equal(id('/place/data=!1s0x1:0x2'), null);
  assert.equal(id('/place/Bravo/data=!1s0x3:0x4zz'), null, 'a cut-off token');
  assert.equal(id('/place/Bravo/data=!1s0x1:0x2!1s0x3:0x4'), null, 'two different ids');
  assert.equal(id('/place/Bravo/data=!1s0x1:0x2!1s0x1:0x2'), '0x1:0x2');
  assert.equal(id('/place/Bravo/data=!1s0x1:0x2?ftid=0x3:0x4'), null);
  assert.equal(id('/place/Bravo/@13.7,100.5,17z/data=!4m6!3m5!1s0xA:0xB!8m2!3d13.7'), '0xa:0xb');
});

const dinner = () => {
  const b = book();
  const { id: placeId } = b.add('Chez Papa').added[0];
  const planId = b.run({ type: 'savePlan', placeId, date: '2026-12-24' }).id;
  return { b, placeId, planId };
};

test('6: a plan never has two live visits', () => {
  const { b, placeId, planId } = dinner();
  const old = b.run({ type: 'saveVisit', placeId, planId });
  b.run({ type: 'removeVisit', id: old.id, rev: old.rev });
  const next = b.run({ type: 'saveVisit', placeId, date: '2026-12-25' });
  // Without the plan attached at first: the planned plan is for the 24th.
  b.run({ type: 'saveVisit', placeId, planId, date: '2026-12-25' });
  b.run({ type: 'restoreVisit', id: old.id });
  assert.deepEqual(live(b.db).filter((v) => v.planId === planId).map((v) => v.id), [next.id]);
  b.run({ type: 'removeVisit', id: old.id, rev: b.db.visits.find((v) => v.id === old.id).rev });
  assert.equal(b.db.plans[0].status, 'went');

  const twice = structuredClone(b.db);
  twice.visits.forEach((v) => Object.assign(v, { planId, removedAt: null }));
  assert.throws(() => validate(twice), code('bad_input'));
});

test('6: restoring a visit whose plan has another visit detaches it', () => {
  const { b, placeId, planId } = dinner();
  const old = b.run({ type: 'saveVisit', placeId, planId });
  b.run({ type: 'removeVisit', id: old.id, rev: old.rev });
  // A file written before this rule: the removed visit still points at the plan.
  b.db = structuredClone(b.db);
  b.db.visits.push({ ...b.db.visits[0], id: 'other', date: '2026-12-25', removedAt: null });
  b.run({ type: 'restoreVisit', id: old.id });
  assert.equal(b.db.visits[0].planId, null);
});

test('7: saving a plan’s visit again keeps its date', () => {
  const { b, placeId, planId } = dinner();
  const planned = b.run({ type: 'saveVisit', placeId, planId, date: '2026-12-25' });
  b.run({ type: 'saveVisit', placeId, date: '2026-12-24' });
  const again = b.run({ type: 'saveVisit', placeId, planId, spend: 500 });
  assert.deepEqual([again.id, again.date, again.spend], [planned.id, '2026-12-25', 500]);
  assert.throws(() => b.run({ type: 'saveVisit', placeId, planId, date: '2026-12-24' }), code('duplicate'));
  // Removed and saved again from the plan: still the day it happened.
  b.run({ type: 'removeVisit', id: again.id, rev: again.rev });
  b.run({ type: 'editPlan', id: planId, rev: b.db.plans[0].rev, changes: { date: '2026-12-26' } });
  assert.equal(b.run({ type: 'saveVisit', placeId, planId }).date, '2026-12-25');
});

test('8: the retry of an unconfirmed save ignores field order but not who is asking', async () => {
  const unsure = flaky();
  const { hub, a } = unsure;
  const placeId = (await settled(a)).db.places[0].id;
  const input = { type: 'savePlan', placeId, date: '2026-12-25' };
  await unheard(unsure, input);
  await a.dispatch({ date: '2026-12-25', placeId, type: 'savePlan' });
  assert.equal(hub.db.plans.length, 1);

  await unheard(unsure, { ...input, date: '2026-12-26' });
  await a.connect({ me: 'b' });
  await a.dispatch({ ...input, date: '2026-12-26' });
  assert.deepEqual(hub.db.plans.map((p) => p.createdBy), ['a', 'a', 'b']);
});

test('8: a later change to the same record ends the memory of an unconfirmed one', async () => {
  const unsure = flaky();
  const { hub, a } = unsure;
  const id = (await settled(a)).db.places[0].id;
  await unheard(unsure, { type: 'setKeen', id, keen: true });
  await a.dispatch({ type: 'setKeen', id, keen: false });
  await a.dispatch({ type: 'setKeen', id, keen: true });
  assert.deepEqual(hub.db.places[0].keen, ['a']);
});

test('8: nor is an unconfirmed create remembered once its record has changed', async () => {
  const unsure = flaky();
  const { hub, a } = unsure;
  const placeId = (await settled(a)).db.places[0].id;
  const input = { type: 'savePlan', placeId, date: '2026-12-25' };
  await unheard(unsure, input);
  await a.refresh();
  const [plan] = a.getState().db.plans;
  await a.dispatch({ type: 'editPlan', id: plan.id, rev: 1, changes: { status: 'cancelled' } });
  await a.dispatch(input);
  assert.deepEqual(hub.db.plans.map((p) => p.status), ['cancelled', 'planned']);

  const add = { type: 'addPlaces', text: 'Again' };
  await unheard(unsure, add);
  await a.refresh();
  const place = a.getState().db.places.at(-1);
  await a.dispatch({ type: 'removePlace', id: place.id, rev: 1 });
  assert.equal((await a.dispatch(add)).restorable.length, 1);
});

test('9: a retried add finds the older twin it was merged into', async () => {
  const hub = fakeHub();
  const b = phone(hub, { me: 'b' });
  await settled(b);
  const { added: [older] } = await b.dispatch({
    type: 'addPlaces', text: 'https://www.google.com/maps/place/Twin/data=!1s0x7:0x7',
  });
  const location = 'https://www.google.com/maps/place/Twin/data=!1s0x7:0x7';
  const text = 'https://maps.app.goo.gl/twin\nhttps://example.com/no';
  const result = await retried(hub, { type: 'addPlaces', text }, async () => {
    const resolved = await resolveDb(hub.db, { fetch: async () => new Response(null, { status: 302, headers: { location } }) });
    hub.write(serialize(resolved.db));
  });
  assert.equal(hub.db.places.filter((p) => p.name === 'Twin' || p.lookup).length, 1);
  assert.deepEqual([result.added.map((p) => p.id), result.failed.map((f) => f.code)], [[older.id], ['not_maps']]);
});

test('receipts: optional, checked, the newest 60, and replaying one changes nothing', () => {
  const b = book();
  const id = b.add('Chez Papa').added[0].id;
  assert.equal('ops' in b.db, false);
  assert.equal('ops' in parseDb(serialize(b.db)), false);
  for (let i = 0; i < 70; i++) b.run({ type: 'setKeen', id, keen: i % 2 === 0, op: `op-${i}` });
  assert.deepEqual([b.db.ops.length, b.db.ops[0], b.db.ops.at(-1)], [60, { op: 'op-10', id }, { op: 'op-69', id }]);
  const db = b.db;
  assert.equal(b.run({ type: 'setKeen', id, keen: true, op: 'op-69' }).id, id);
  assert.equal(b.db, db);
  assert.equal(parseDb(serialize(db)).ops.length, 60);
  for (const ops of [{}, [{ op: '', id: null }], [{ op: 'x', id: 4 }], Array(61).fill({ op: 'x', id: null })]) {
    assert.throws(() => validate({ ...db, ops }), code('bad_input'));
  }
});

test('10: a late answer to an old refresh does not replace a newer cache', async () => {
  const hub = fakeHub();
  const storage = memory();
  const a = phone(hub, { storage });
  await settled(a);
  const b = phone(hub, { me: 'b' });
  await settled(b);
  await b.dispatch({ type: 'setPeople', a: 'Old' });
  const slow = gate();
  hub.delay = () => slow.promise;
  const stale = a.refresh();
  hub.delay = 0;
  await b.dispatch({ type: 'setPeople', a: 'New' });
  await a.refresh();
  slow.open();
  await stale;
  hub.offline = true;
  await assert.rejects(a.dispatch({ type: 'setPeople', a: 'Mine' }));
  assert.equal(a.getState().db.people.a, 'New');
  assert.equal((await settled(phone(hub, { storage }))).db.people.a, 'New');
});

test('11: a change made by a subscriber is saved after the one it reacted to', async () => {
  const hub = fakeHub();
  const a = phone(hub);
  const id = (await settled(a)).db.places[0].id;
  let cleared;
  a.subscribe((s) => {
    if (!cleared && s.db.places[0].keen.length) cleared = a.dispatch({ type: 'setKeen', id, keen: false });
  });
  await a.dispatch({ type: 'setKeen', id, keen: true });
  await cleared;
  assert.deepEqual(hub.db.places[0].keen, []);
});

test('12: a run takes ten links at once, gives up at its deadline and says what is left', async () => {
  const b = book();
  b.add(Array.from({ length: 12 }, (_, i) => `https://maps.app.goo.gl/p${i}`).join('\n'));
  let calls = 0;
  const fetch = (url, { signal }) => new Promise((done, fail) => {
    calls++;
    if (url.endsWith('p0')) {
      return done(new Response(null, { status: 302, headers: { location: 'https://www.google.com/maps?q=Quick' } }));
    }
    if (signal.aborted) return fail(signal.reason);
    signal.addEventListener('abort', () => fail(signal.reason));
  });
  const keep = setTimeout(() => {}, 5000); // AbortSignal.timeout does not hold the process open
  const out = await resolveDb(b.db, { fetch, deadline: 50 });
  clearTimeout(keep);
  assert.deepEqual([out.found, out.failed, out.left], [1, 9, 2]);
  assert.ok(calls <= 20);
  assert.deepEqual(out.db.places.map((p) => p.lookup), [null, ...Array(9).fill('failed'), 'pending', 'pending']);
  clearTimeout(keep);
});
