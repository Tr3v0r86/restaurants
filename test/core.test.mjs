import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  apply, emptyDb, LIMITS, parseDb, PENDING_NAME, placeState, seedDb, serialize, StoreError, validate,
} from '../site/app/core.js';
import { book, LIST } from './helpers.mjs';

const code = (expected) => (error) => error instanceof StoreError && error.code === expected;
const LINK = 'https://www.google.com/maps/place/Kaiju,+135+Sukhumvit+Rd,+Watthana,+Bangkok/data=!1s0xa:0xb';
const SHORT = 'https://maps.app.goo.gl/abc?g_st=aw';
const one = (text = 'Chez Papa') => {
  const b = book();
  const place = b.add(text).added[0];
  return { ...b, b, place, id: place.id };
};

test('seed keeps ids, marks typed entries, derives areas and stays seeded', () => {
  const db = seedDb(LIST);
  assert.deepEqual(db.places.map((p) => p.id), LIST.restaurants.map((r) => r.id));
  assert.deepEqual(db.places.filter((p) => p.source === 'typed').map((p) => p.name), ['saphan 55', 'pizza masallia food truck on 49', 'chez Papa']);
  assert.ok(db.places.every((p) => p.addedBy === null && p.createdAt === null && p.rev === 1));
  assert.equal(db.seeded, true);
  assert.equal(validate(db), db);
});

test('apply is pure, a no-op returns the same db, any user change clears seeded', () => {
  const db = seedDb(LIST);
  const before = serialize(db);
  const ctx = { me: 'a', now: 0, newId: () => 'n' };
  const id = db.places[0].id;
  assert.equal(apply(db, { type: 'setKeen', id, keen: false }, ctx).db, db);
  assert.equal(apply(db, { type: 'setKeen', id, keen: true }, ctx).db.seeded, false);
  assert.equal(serialize(db), before);
  assert.throws(() => apply(db, { type: 'nope' }, ctx), code('bad_input'));
  assert.throws(() => apply(db, { type: 'toString' }, ctx), code('bad_input'));
  assert.throws(() => apply(db, { type: 'setKeen', id, keen: true }, { me: null, now: 0 }), code('bad_input'));
});

test('setPeople trims, empties to null and limits', () => {
  const b = book();
  assert.deepEqual(b.run({ type: 'setPeople', a: '  Ann ', b: '  ' }), { a: 'Ann', b: null });
  assert.throws(() => b.run({ type: 'setPeople', a: 'x'.repeat(31) }), code('limit'));
  assert.throws(() => b.run({ type: 'setPeople', a: 5 }), code('bad_input'));
});

test('addPlaces: full link, short link, typed Thai name, failures, duplicates', () => {
  const b = book();
  const text = [LINK, SHORT, 'ร้านลุง  ต้มยำ', 'https://example.com/x', 'https://www.google.com/maps/@1,2,3z/data=!4m3!11m2!2sa!3e3',
    'https://www.google.com/maps/search/13.7,+100.5', 'ร้านลุง ต้มยำ', LINK, SHORT].join('\n');
  const result = b.add(text);
  assert.deepEqual(result.added.map((p) => p.name), ['Kaiju', PENDING_NAME, 'ร้านลุง ต้มยำ']);
  const [full, short, typed] = result.added;
  assert.deepEqual([full.lookup, full.googlePlaceId, full.area, full.addedBy], [null, '0xa:0xb', 'Watthana', 'a']);
  assert.deepEqual([short.lookup, short.url, short.source], ['pending', 'https://maps.app.goo.gl/abc', 'link']);
  assert.equal(typed.source, 'typed');
  assert.deepEqual(result.failed.map((f) => f.code), ['not_maps', 'list', 'no_name']);
  assert.equal(result.duplicates.length, 3);
  assert.equal(result.duplicates[0].place.id, typed.id);
  validate(b.db);
});

test('addPlaces: replay with the same ids, share mode, 20 per add, 500 places', () => {
  const b = book();
  const action = { type: 'addPlaces', text: 'One\nTwo', ids: ['x', 'y'] };
  b.run(action);
  const db = b.db;
  assert.deepEqual(b.run(action).added.map((p) => p.id), ['x', 'y']);
  assert.equal(b.db, db);

  const shared = b.run({ type: 'addPlaces', mode: 'share', text: `Som Tam Nua\nSiam Square\n${SHORT}\nhttps://maps.app.goo.gl/other` });
  assert.deepEqual(shared.added.map((p) => [p.name, p.lookup]), [['Som Tam Nua', 'pending']]);

  const many = b.add(Array.from({ length: 22 }, (_, i) => `Place ${i}`).join('\n'));
  assert.equal(many.added.length, LIMITS.entries);
  assert.deepEqual(many.failed.map((f) => f.code), ['too_many', 'too_many']);

  for (let i = 0; b.db.places.length < LIMITS.places; i++) b.add(Array.from({ length: 20 }, (_, j) => `N${i}-${j}`).slice(0, LIMITS.places - b.db.places.length).join('\n'));
  assert.equal(b.add('one more').failed[0].code, 'limit');
  b.run({ type: 'removePlace', id: 'x', rev: 1 });
  assert.equal(b.add('one more').added.length, 1);
  assert.throws(() => b.run({ type: 'restorePlace', id: 'x' }), code('limit'));
  assert.equal(b.add(`https://maps.app.goo.gl/${'x'.repeat(2000)}`).failed[0].code, 'bad_input');
  validate(b.db);
});

test('a removed place is offered back, not added again; restore with a live twin is a duplicate', () => {
  const { b, place, id } = one();
  b.run({ type: 'removePlace', id, rev: 1 });
  const again = b.add('chez papa');
  assert.equal(again.added.length, 0);
  assert.equal(again.restorable[0].place.id, id);
  assert.equal(b.run({ type: 'restorePlace', id }).removedAt, null);
  assert.equal(b.run({ type: 'restorePlace', id }).rev, 3);

  b.run({ type: 'removePlace', id, rev: 3 });
  b.run({ type: 'addPlaces', text: 'Other' });
  const other = b.db.places.at(-1);
  b.run({ type: 'editPlace', id: other.id, rev: 1, changes: { name: place.name } });
  assert.throws(() => b.run({ type: 'restorePlace', id }), (e) => e.code === 'duplicate' && e.current.id === other.id);
  assert.throws(() => b.run({ type: 'restorePlace', id: 'gone' }), code('not_found'));
});

test('editPlace: every field, cleaning, stale rev, replay, limits', () => {
  const { b, id } = one();
  const changes = {
    name: ' Chez   Papa Bistro ', address: '7 Soi Sukhumvit 34, Bangkok', cuisines: ['French', 'french', ' '],
    occasions: ['date night'], price: 3, phone: ' 02 000 ', bookingUrl: 'https://book.example', note: '',
  };
  const edited = b.run({ type: 'editPlace', id, rev: 1, changes });
  assert.equal(edited.name, 'Chez Papa Bistro');
  assert.ok(edited.url.includes('Chez%20Papa%20Bistro'), 'a typed place rebuilds its search link');
  assert.deepEqual([edited.area, edited.cuisines, edited.note, edited.phone, edited.rev], ['Phrom Phong', ['French'], null, '02 000', 2]);
  assert.equal(b.run({ type: 'editPlace', id, rev: 1, changes }).rev, 2, 'the same change again is a no-op');
  assert.throws(() => b.run({ type: 'editPlace', id, rev: 1, changes: { price: 1 } }), (e) => e.code === 'conflict' && e.current.rev === 2);

  const bad = [
    [{ name: ' ' }, 'bad_input'], [{ name: 'x'.repeat(121) }, 'limit'], [{ address: 'x'.repeat(301) }, 'limit'],
    [{ area: 'x'.repeat(61) }, 'limit'], [{ note: 'x'.repeat(1001) }, 'limit'], [{ phone: '1'.repeat(41) }, 'limit'],
    [{ price: 5 }, 'bad_input'], [{ price: 1.5 }, 'bad_input'], [{ cuisines: 'x' }, 'bad_input'],
    [{ cuisines: ['x'.repeat(31)] }, 'limit'], [{ occasions: ['1', '2', '3', '4', '5', '6', '7'] }, 'limit'],
    [{ bookingUrl: 'javascript:alert(1)' }, 'bad_input'], [{ url: 'https://example.com' }, 'bad_input'],
    [{ url: `https://maps.app.goo.gl/${'x'.repeat(2000)}` }, 'limit'], [{ keen: ['a'] }, 'bad_input'],
  ];
  for (const [change, expected] of bad) {
    assert.throws(() => b.run({ type: 'editPlace', id, rev: 2, changes: change }), code(expected), JSON.stringify(change).slice(0, 60));
  }
});

test('editPlace: a hand-typed area survives a new address', () => {
  const { b, id } = one();
  b.run({ type: 'editPlace', id, rev: 1, changes: { area: 'Our corner' } });
  assert.equal(b.run({ type: 'editPlace', id, rev: 2, changes: { address: '1 Sukhumvit 55' } }).area, 'Our corner');
});

test('editPlace: maps links, pending, failed, settling and duplicates', () => {
  const { b, id } = one("Ann's café");
  const same = b.run({ type: 'editPlace', id, rev: 1, changes: { url: b.db.places[0].url, note: 'x' } });
  assert.equal(same.source, 'typed', 'echoing the search link back does not make it a link');

  const pending = b.run({ type: 'editPlace', id, rev: 2, changes: { url: SHORT } });
  assert.deepEqual([pending.source, pending.lookup, pending.name], ['link', 'pending', "Ann's café"]);
  const settledPlace = b.run({ type: 'editPlace', id, rev: 3, changes: { name: 'Ann' } });
  assert.deepEqual([settledPlace.lookup, settledPlace.url], [null, 'https://maps.app.goo.gl/abc']);

  const other = b.add(LINK).added[0];
  assert.throws(() => b.run({ type: 'editPlace', id, rev: 4, changes: { url: LINK } }), (e) => e.code === 'duplicate' && e.current.id === other.id);
  const cleared = b.run({ type: 'editPlace', id, rev: 4, changes: { url: null } });
  assert.deepEqual([cleared.source, cleared.googlePlaceId], ['typed', null]);

  const short = b.add('https://maps.app.goo.gl/zzz').added[0];
  b.run({ type: 'resolvePlace', id: short.id, url: short.url, outcome: { ok: false, error: 'No name.' } }, null);
  assert.equal(b.db.places.at(-1).lookup, 'failed');
  assert.equal(b.run({ type: 'editPlace', id: short.id, rev: 2, changes: { url: short.url } }).lookup, 'pending');
});

test('removed places cannot be edited; removePlace checks rev and replays', () => {
  const { b, id } = one();
  assert.throws(() => b.run({ type: 'removePlace', id, rev: 9 }), code('conflict'));
  b.run({ type: 'removePlace', id, rev: 1 });
  assert.equal(b.run({ type: 'removePlace', id, rev: 1 }).rev, 2);
  assert.throws(() => b.run({ type: 'editPlace', id, rev: 2, changes: {} }), code('not_found'));
});

test('keen is each person’s own and does not raise rev', () => {
  const { b, id } = one();
  b.run({ type: 'setKeen', id, keen: true }, 'b');
  b.run({ type: 'setKeen', id, keen: true }, 'a');
  assert.deepEqual(b.db.places[0].keen, ['a', 'b']);
  assert.deepEqual(b.run({ type: 'setKeen', id, keen: false }, 'a').keen, ['b']);
  assert.equal(b.db.places[0].rev, 1);
});

test('plans: save, replay, edit, cancel, live place, stale rev', () => {
  const { b, id } = one();
  const save = { type: 'savePlan', id: 'p1', placeId: id, date: '2026-12-24', time: '19:30', note: ' window ', booked: true, booker: 'b' };
  const plan = b.run(save);
  assert.deepEqual([plan.status, plan.note, plan.createdBy, plan.rev], ['planned', 'window', 'a', 1]);
  const db = b.db;
  b.run(save);
  assert.equal(b.db, db);
  assert.equal(placeState(b.db, id), 'planned');
  for (const change of [{ date: '2026-02-30' }, { time: '25:00' }, { booker: 'c' }, { status: 'went' }, { placeId: 'x' }]) {
    assert.throws(() => b.run({ type: 'editPlan', id: 'p1', rev: 1, changes: change }), code('bad_input'), JSON.stringify(change));
  }
  assert.equal(b.run({ type: 'editPlan', id: 'p1', rev: 1, changes: { time: null } }).time, null);
  assert.throws(() => b.run({ type: 'editPlan', id: 'p1', rev: 1, changes: { time: '20:00' } }), code('conflict'));
  b.run({ type: 'removePlace', id, rev: 1 });
  assert.equal(b.run({ type: 'editPlan', id: 'p1', rev: 2, changes: { status: 'cancelled' } }).status, 'cancelled');
  assert.throws(() => b.run({ type: 'editPlan', id: 'p1', rev: 3, changes: { status: 'planned' } }), code('not_found'));
  assert.throws(() => b.run({ ...save, id: 'p2' }), code('not_found'));
});

test('one visit per dinner, however it is confirmed', () => {
  const { b, id } = one();
  b.run({ type: 'savePlan', id: 'p1', placeId: id, date: '2026-12-24' });
  const visit = b.run({ type: 'saveVisit', id: 'v1', placeId: id, date: '2026-12-24' }, 'b');
  assert.equal(visit.planId, 'p1', 'a planned plan that day is attached');
  assert.equal(b.db.plans[0].status, 'went');
  assert.equal(placeState(b.db, id), 'been');
  assert.equal(b.run({ type: 'saveVisit', id: 'v2', placeId: id, planId: 'p1', spend: 900 }).id, 'v1');
  assert.equal(b.run({ type: 'saveVisit', id: 'v3', placeId: id, date: '2026-12-24' }).id, 'v1');
  assert.equal(b.db.visits.length, 1);
  assert.equal(b.db.visits[0].spend, 900);
  assert.throws(() => b.run({ type: 'editPlan', id: 'p1', rev: 2, changes: { status: 'cancelled' } }), code('bad_input'));
});

test('a later plan attaches to the visit already recorded that day', () => {
  const { b, id } = one();
  b.run({ type: 'saveVisit', id: 'v1', placeId: id, date: '2026-12-20' });
  b.run({ type: 'savePlan', id: 'p1', placeId: id, date: '2026-12-20' });
  const visit = b.run({ type: 'saveVisit', id: 'v2', placeId: id, planId: 'p1' });
  assert.deepEqual([visit.id, visit.planId, b.db.plans[0].status], ['v1', 'p1', 'went']);
});

test('remove, restore and reuse of a visit keep reviews and move the plan', () => {
  const { b, id } = one();
  b.run({ type: 'savePlan', id: 'p1', placeId: id, date: '2026-12-24' });
  b.run({ type: 'saveVisit', id: 'v1', placeId: id, planId: 'p1' });
  b.run({ type: 'saveReview', visitId: 'v1', rating: 4 });
  assert.throws(() => b.run({ type: 'removeVisit', id: 'v1', rev: 9 }), code('conflict'));
  b.run({ type: 'removeVisit', id: 'v1', rev: 1 });
  assert.equal(b.db.plans[0].status, 'planned');
  assert.throws(() => b.run({ type: 'saveReview', visitId: 'v1', rating: 4 }), code('not_found'));
  assert.throws(() => b.run({ type: 'editVisit', id: 'v1', rev: 2, changes: {} }), code('not_found'));

  const reused = b.run({ type: 'saveVisit', id: 'v2', placeId: id, date: '2026-12-24' });
  assert.deepEqual([reused.id, reused.removedAt, reused.reviews.a.rating], ['v1', null, 4]);

  b.run({ type: 'removeVisit', id: 'v1', rev: 3 });
  assert.equal(b.run({ type: 'restoreVisit', id: 'v1' }).planId, 'p1');
  assert.equal(b.db.plans[0].status, 'went');

  b.run({ type: 'removeVisit', id: 'v1', rev: 5 });
  const planRev = b.db.plans[0].rev;
  b.run({ type: 'editPlan', id: 'p1', rev: planRev, changes: { status: 'cancelled' } });
  assert.equal(b.run({ type: 'restoreVisit', id: 'v1' }).planId, null);
  assert.equal(b.db.plans[0].status, 'cancelled');
});

test('restoring a visit onto a dinner recorded again is a duplicate', () => {
  const { b, id } = one();
  b.run({ type: 'saveVisit', id: 'v1', placeId: id, date: '2026-12-24' });
  b.run({ type: 'removeVisit', id: 'v1', rev: 1 });
  b.run({ type: 'saveVisit', id: 'v2', placeId: id, date: '2026-12-24' });
  assert.throws(() => b.run({ type: 'restoreVisit', id: 'v1' }), code('duplicate'));
});

test('editVisit and spend limits', () => {
  const { b, id } = one();
  b.run({ type: 'saveVisit', id: 'v1', placeId: id, date: '2026-12-24', spend: 0 });
  assert.equal(b.run({ type: 'editVisit', id: 'v1', rev: 1, changes: { spend: LIMITS.spend, date: '2026-12-23' } }).rev, 2);
  for (const spend of [-1, 1.5, LIMITS.spend + 1, '10']) {
    assert.throws(() => b.run({ type: 'editVisit', id: 'v1', rev: 2, changes: { spend } }), code('bad_input'));
  }
  assert.throws(() => b.run({ type: 'saveVisit', id: 'v9', placeId: 'x', date: '2026-12-24' }), code('not_found'));
  assert.throws(() => b.run({ type: 'saveVisit', id: 'v9', placeId: id }), code('bad_input'));
});

test('each person writes and removes only their own review', () => {
  const { b, id } = one();
  b.run({ type: 'saveVisit', id: 'v1', placeId: id, date: '2026-12-24' });
  b.run({ type: 'saveReview', visitId: 'v1', rating: 5, line: ' ดีมาก ', orderAgain: 'crab', goBack: 'yes' }, 'a');
  b.run({ type: 'saveReview', visitId: 'v1', rating: 2, goBack: 'maybe' }, 'b');
  let { reviews, rev } = b.db.visits[0];
  assert.deepEqual([reviews.a.line, reviews.a.rating, reviews.b.rating, rev], ['ดีมาก', 5, 2, 1]);
  const db = b.db;
  b.now = '2027-01-01T00:00:00Z';
  b.run({ type: 'saveReview', visitId: 'v1', rating: 2, goBack: 'maybe' }, 'b');
  assert.equal(b.db, db);
  b.run({ type: 'removeReview', visitId: 'v1' }, 'b');
  ({ reviews } = b.db.visits[0]);
  assert.equal(reviews.b, null);
  assert.equal(reviews.a.rating, 5);
  for (const bad of [{ rating: 0 }, { rating: 6 }, { rating: 3.5 }, {}, { rating: 3, goBack: 'never' }]) {
    assert.throws(() => b.run({ type: 'saveReview', visitId: 'v1', ...bad }), code('bad_input'));
  }
  assert.throws(() => b.run({ type: 'saveReview', visitId: 'v1', rating: 3, line: 'x'.repeat(281) }), code('limit'));
  assert.throws(() => b.run({ type: 'saveReview', visitId: 'v1', rating: 3, orderAgain: 'x'.repeat(201) }), code('limit'));
});

test('shortlists: three picks, live places, own entry, seven days', () => {
  const b = book();
  const [w, x, y, z] = b.add('w\nx\ny\nz').added.map((p) => p.id);
  const save = (date, placeIds, me = 'a', done = true) => b.run({ type: 'saveShortlist', date, placeIds, done }, me);
  assert.deepEqual(save('2026-12-24', [w, w, x]), { placeIds: [w, x], done: true });
  assert.throws(() => save('2026-12-24', [w, x, y, z]), code('limit'));
  assert.throws(() => save('2026-12-24', ['nope']), code('not_found'));
  assert.throws(() => save('2026-12-17', [w]), code('bad_input'));
  save('2026-12-18', [y]);
  save('2026-12-24', [z], 'b', false);
  b.now = '2026-12-25T12:00:00Z';
  save('2026-12-25', [w]);
  assert.deepEqual(Object.keys(b.db.shortlists).sort(), ['2026-12-24', '2026-12-25']);
  b.run({ type: 'clearShortlist', date: '2026-12-24' }, 'a');
  assert.equal(b.db.shortlists['2026-12-24'].b.placeIds[0], z);
  b.run({ type: 'clearShortlist', date: '2026-12-24' }, 'b');
  assert.equal(b.db.shortlists['2026-12-24'], undefined);
  assert.equal(b.run({ type: 'clearShortlist', date: '2026-12-01' }), null);
  save('2026-12-25', [x], 'b');
  b.run({ type: 'clearShortlist', date: '2026-12-25', both: true }, 'a');
  assert.equal(b.db.shortlists['2026-12-25'], undefined);
});

test('resolvePlace fills a pending place and leaves a settled or changed one alone', () => {
  const b = book();
  const [first, second] = b.add(`${SHORT}\nhttps://maps.app.goo.gl/def`).added;
  const outcome = { ok: true, name: 'Kaiju', address: '1 Sukhumvit 55, Bangkok', placeId: '0x1:0x2' };
  b.run({ type: 'editPlace', id: second.id, rev: 1, changes: { name: 'Mine' } });
  const db = b.db;
  b.run({ type: 'resolvePlace', id: second.id, url: second.url, outcome }, null);
  b.run({ type: 'resolvePlace', id: first.id, url: 'https://maps.app.goo.gl/old', outcome }, null);
  b.run({ type: 'resolvePlace', id: 'gone', url: 'x', outcome }, null);
  assert.equal(b.db, db);
  const done = b.run({ type: 'resolvePlace', id: first.id, url: first.url, outcome }, null);
  assert.deepEqual([done.name, done.area, done.googlePlaceId, done.lookup, done.rev], ['Kaiju', 'Thong Lo', '0x1:0x2', null, 2]);
});

test('a twin found by lookup is merged into the older place', () => {
  const b = book();
  const old = b.add(LINK).added[0];
  b.now = '2026-12-25T00:00:00Z';
  const short = b.add(SHORT, 'b').added[0];
  b.run({ type: 'setKeen', id: old.id, keen: true }, 'a');
  b.run({ type: 'setKeen', id: short.id, keen: true }, 'b');
  b.run({ type: 'editPlace', id: short.id, rev: 1, changes: { price: 2, note: 'n' } });
  b.run({ type: 'savePlan', id: 'p1', placeId: short.id, date: '2026-12-26' });
  b.run({ type: 'saveVisit', id: 'v1', placeId: short.id, date: '2026-12-25' });
  b.run({ type: 'saveShortlist', date: '2026-12-25', placeIds: [old.id, short.id], done: true });
  const kept = b.run({ type: 'resolvePlace', id: short.id, url: short.url, outcome: { ok: true, name: 'Kaiju', address: null, placeId: '0xa:0xb' } }, null);
  assert.equal(kept.id, old.id);
  assert.deepEqual([kept.keen, kept.price, kept.note], [['a', 'b'], 2, 'n']);
  assert.equal(b.db.places.length, 1);
  assert.deepEqual([b.db.plans[0].placeId, b.db.visits[0].placeId], [old.id, old.id]);
  assert.deepEqual(b.db.shortlists['2026-12-25'].a.placeIds, [old.id]);
  validate(b.db);
});

test('importDb only onto an unchanged seed, and replays', () => {
  const mine = book(seedDb(LIST));
  mine.run({ type: 'setPeople', a: 'Ann', b: 'Bo' });
  mine.add('Somewhere new');
  const shared = book(seedDb(LIST));
  const action = { type: 'importDb', db: mine.db };
  assert.deepEqual(shared.run(action), { places: 10 });
  assert.equal(shared.db.seeded, false);
  const db = shared.db;
  shared.run(action);
  assert.equal(shared.db, db);
  // Both books count ids from 1; real ids are unique.
  shared.run({ type: 'addPlaces', text: 'Changed since', ids: ['changed'] });
  assert.throws(() => shared.run(action), code('conflict'));
  assert.throws(() => book().run({ type: 'importDb', db: { version: 2 } }), code('bad_input'));
});

test('serialize is stable and validate names the field, never the value', () => {
  const b = book(seedDb(LIST));
  b.run({ type: 'saveShortlist', date: '2026-12-25', placeIds: [], done: false });
  b.run({ type: 'saveShortlist', date: '2026-12-24', placeIds: [], done: false });
  const text = serialize(b.db);
  assert.ok(text.endsWith('}\n') && text.includes('\n  "version": 2') && !text.includes('\r'));
  assert.ok(text.indexOf('2026-12-24') < text.indexOf('2026-12-25'));
  const shuffled = JSON.parse(text, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v));
  assert.equal(serialize(shuffled), text);
  assert.equal(serialize(parseDb(`﻿${text}`)), text);

  const broken = [
    (d) => (d.version = 1), (d) => delete d.seeded, (d) => (d.people = null), (d) => (d.places = {}),
    (d) => (d.places[0].name = ''), (d) => delete d.places[0].note, (d) => (d.places[1].id = d.places[0].id),
    (d) => (d.places[0].url = 'javascript:secret'), (d) => (d.shortlists = []), (d) => (d.plans = [{}]),
    (d) => (d.visits = [null]),
  ];
  for (const damage of broken) {
    const db = JSON.parse(text);
    damage(db);
    assert.throws(() => validate(db), (e) => e.code === 'bad_input' && !e.message.includes('secret'));
  }
  assert.throws(() => parseDb('{ nope'), code('bad_input'));
  assert.equal(validate(emptyDb()).seeded, true);
});
