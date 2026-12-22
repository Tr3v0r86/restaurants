import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PENDING_NAME } from '../site/app/core.js';
import { createPrefs, noFilters } from '../site/app/prefs.js';
import {
  beenText, filterChips, inUse, leftOut, matching, placeMeta, placeStatus, sheetCount, sortPlaces, wheelCountLabel, wheelSet,
} from '../site/app/filters.js';
import { shortlistState } from '../site/app/screens/shortlist.js';
import { namesProblem } from '../site/app/screens/names.js';
import { pinnedDue } from '../site/app/screens/tonight.js';
import { linkIn } from '../site/app/screens/refused.js';
import { book, memory, NOW } from './helpers.mjs';

const name = (p) => (p === 'a' ? 'Sam' : 'Alex');
const only = (f) => ({ ...noFilters(), ...f });
const names = (list) => list.map((p) => p.name);

// NOW is 19:00 on 24 December in Bangkok.
function sample() {
  const b = book();
  b.add('Café Sorellina\nKaiju\nSomsak\nก๋วยเตี๋ยว');
  const [sorellina, kaiju, somsak, thai] = b.db.places;
  const edit = (p, changes) => b.run({ type: 'editPlace', id: p.id, rev: b.db.places.find((x) => x.id === p.id).rev, changes });
  edit(sorellina, { area: 'Khlong Tan', cuisines: ['Italian'], price: 3, occasions: ['Date night'] });
  edit(kaiju, { area: 'Khlong Tan Nuea', cuisines: ['Japanese'], price: 2 });
  edit(somsak, { area: 'Khlong Tan Nuea', cuisines: ['Thai'], price: 1, note: 'cash only' });
  b.run({ type: 'setKeen', id: sorellina.id, keen: true }, 'a');
  b.run({ type: 'setKeen', id: sorellina.id, keen: true }, 'b');
  b.run({ type: 'setKeen', id: kaiju.id, keen: true }, 'b');
  b.run({ type: 'saveVisit', placeId: somsak.id, date: '2026-12-20' });
  return { b, ids: { sorellina: sorellina.id, kaiju: kaiju.id, somsak: somsak.id, thai: thai.id } };
}

test('search ignores case and Latin accents and looks in every word of a place', () => {
  const { b } = sample();
  const find = (q) => names(matching(b.db, only({ q })));
  assert.deepEqual(find('CAFE'), ['Café Sorellina']);
  assert.deepEqual(find('date night'), ['Café Sorellina']);
  assert.deepEqual(find('cash'), ['Somsak']);
  assert.deepEqual(find('nuea'), ['Kaiju', 'Somsak']);
  assert.deepEqual(find('ก๋วยเตี๋ยว'), ['ก๋วยเตี๋ยว']);
  assert.deepEqual(find('กวยเตยว'), [], 'Thai marks are not accents');
});

test('several choices in a group mean any, and groups combine', () => {
  const { b } = sample();
  const find = (f) => names(matching(b.db, only(f)));
  assert.deepEqual(find({ keen: 'both' }), ['Café Sorellina']);
  assert.deepEqual(find({ keen: 'b' }), ['Café Sorellina', 'Kaiju']);
  assert.deepEqual(find({ been: 'been' }), ['Somsak']);
  assert.equal(find({ been: 'new' }).length, 3);
  assert.deepEqual(find({ cuisines: ['Thai', 'Japanese'] }), ['Kaiju', 'Somsak']);
  assert.deepEqual(find({ cuisines: ['Thai', 'Japanese'], prices: [2] }), ['Kaiju']);
  assert.deepEqual(find({ areas: ['khlong tan'] }), ['Café Sorellina']);
  assert.deepEqual(find({ occasions: ['date night'] }), ['Café Sorellina']);
});

test('chips and counts', () => {
  const f = only({ q: 'thai', keen: 'a', cuisines: ['Thai', 'Japanese'], prices: [3, 1], areas: ['Ari'] });
  assert.deepEqual(filterChips(f, name).map((c) => c.label), ['Sam is keen', 'Ari', 'Thai or Japanese', '฿ or ฿฿฿']);
  assert.equal(filterChips(f, name, { search: true }).at(-1).label, 'Matching “thai”');
  assert.equal(sheetCount(f), 4);
  assert.equal(sheetCount(only({ keen: 'both', been: 'new' })), 0, 'those two have their own chips');
  assert.equal(wheelCountLabel(9, 9), '9 places on the wheel');
  assert.equal(wheelCountLabel(7, 9), '7 of 9 on the wheel');
  assert.equal(wheelCountLabel(1, 1), '1 place on the wheel');
});

test('values in use, most used first, and what a choice leaves out', () => {
  const { b } = sample();
  assert.deepEqual(inUse(b.db.places, (p) => p.area), [{ value: 'Khlong Tan Nuea', count: 2 }, { value: 'Khlong Tan', count: 1 }]);
  assert.equal(leftOut(b.db.places, [], (p) => p.cuisines, 'cuisine'), '');
  assert.equal(leftOut(b.db.places, ['Thai'], (p) => p.cuisines, 'cuisine'), '1 place has no cuisine yet and is left out.');
});

test('order: newest, by name, both keen first', () => {
  const place = (n, createdAt, keen = []) => ({ name: n, createdAt, keen });
  const list = [place('b', null), place('c', '2026-12-01T00:00:00Z', ['a', 'b']), place('a', '2026-12-02T00:00:00Z'), place('d', null)];
  assert.deepEqual(names(sortPlaces(list, 'newest')), ['a', 'c', 'b', 'd']);
  assert.deepEqual(names(sortPlaces(list, 'name')), ['a', 'b', 'c', 'd']);
  assert.deepEqual(names(sortPlaces(list, 'keen')), ['c', 'a', 'b', 'd']);
});

test('the wheel holds what matches, is ticked and is not out for tonight', () => {
  const { b, ids } = sample();
  const prefs = createPrefs({ storage: memory(), clock: () => Date.parse(NOW) });
  prefs.setFilters({ been: 'new' });
  prefs.setTicked(ids.kaiju, false);
  prefs.setNotTonight(ids.thai, true);
  const set = wheelSet(b.db, prefs);
  assert.equal(set.listed.length, 3);
  assert.equal(set.hidden, 1);
  assert.deepEqual(names(set.on), ['Café Sorellina']);
  assert.deepEqual(names(set.unticked), ['Kaiju']);
  assert.deepEqual(names(set.out), ['ก๋วยเตี๋ยว']);

  prefs.fromShortlist = [ids.somsak];
  assert.deepEqual(names(wheelSet(b.db, prefs).on), ['Somsak'], 'the shortlist overrides the filters');
});

test('a link still waiting for its name, and a removed place, stay off the wheel', () => {
  const b = book();
  b.add('https://maps.app.goo.gl/abc123\nKaiju\nSomsak');
  b.run({ type: 'removePlace', id: b.db.places[2].id, rev: 1 });
  assert.equal(b.db.places[0].name, PENDING_NAME);
  assert.deepEqual(names(wheelSet(b.db, createPrefs({ storage: memory() })).on), ['Kaiju']);
});

test('the words about a place', () => {
  const { b, ids } = sample();
  const place = (id) => b.db.places.find((p) => p.id === id);
  const status = (id, me = 'a') => placeStatus(b.db, place(id), { now: NOW, name, me });
  assert.equal(placeMeta(place(ids.sorellina)), 'Khlong Tan, Italian,\u00A0฿฿฿');
  assert.equal(placeMeta(place(ids.thai)), '');
  assert.equal(status(ids.sorellina), 'Both keen');
  assert.equal(status(ids.kaiju), 'Alex is keen');
  assert.equal(status(ids.thai), 'Add details');
  assert.equal(status(ids.somsak), 'Been once');

  const visit = b.db.visits[0];
  b.run({ type: 'saveReview', visitId: visit.id, rating: 4 }, 'b');
  assert.equal(beenText(b.db, ids.somsak, name, 'a'), 'Been once', 'covered until mine is saved');
  assert.equal(beenText(b.db, ids.somsak, name, 'b'), 'Been once, Alex 4');
  b.run({ type: 'saveReview', visitId: visit.id, rating: 5 }, 'a');
  assert.equal(status(ids.somsak), 'Been once, Sam 5, Alex 4');
  b.run({ type: 'saveVisit', placeId: ids.somsak, date: '2026-12-22' });
  assert.equal(beenText(b.db, ids.somsak, name, 'a'), 'Been twice');

  b.run({ type: 'savePlan', placeId: ids.kaiju, date: '2026-12-26', time: '19:30' });
  assert.equal(status(ids.kaiju), 'Planned Sat 26 Dec, 19:30');
  b.run({ type: 'savePlan', placeId: ids.kaiju, date: '2026-12-25', time: null });
  assert.equal(status(ids.kaiju), 'Planned tomorrow');
  b.run({ type: 'savePlan', placeId: ids.kaiju, date: '2026-12-24', time: null });
  assert.equal(status(ids.kaiju), 'Planned tonight');
});

test('shortlist picks are compared only when both have finished', () => {
  const { b, ids } = sample();
  const day = '2026-12-24';
  const pick = (me, placeIds, done = true) => b.run({ type: 'saveShortlist', date: day, placeIds, done }, me);
  assert.equal(shortlistState(b.db, day, 'a').stage, 'picking');
  pick('a', [ids.kaiju, ids.somsak]);
  assert.equal(shortlistState(b.db, day, 'a').stage, 'waiting');
  assert.equal(shortlistState(b.db, day, 'b').stage, 'picking');
  assert.deepEqual(shortlistState(b.db, day, 'a').shared, []);
  pick('b', [ids.somsak, ids.thai]);
  const state = shortlistState(b.db, day, 'b');
  assert.equal(state.stage, 'ready');
  assert.deepEqual(state.shared, [ids.somsak]);
  assert.equal(state.union.length, 3);
});

test('small rules of the screens', () => {
  assert.equal(namesProblem('Sam', ' '), 'Type both names.');
  assert.equal(namesProblem('Sam', 'sam '), 'Use two different names.');
  assert.equal(namesProblem('Sam', 'Sal'), '');

  const at = (time) => `2026-12-24T${time}:00+07:00`;
  assert.equal(pinnedDue({ date: '2026-12-24', time: '19:30' }, at('19:59')), false);
  assert.equal(pinnedDue({ date: '2026-12-24', time: '19:30' }, at('20:00')), true);
  assert.equal(pinnedDue({ date: '2026-12-24', time: null }, at('20:29')), false);
  assert.equal(pinnedDue({ date: '2026-12-24', time: null }, at('20:30')), true);

  assert.deepEqual(linkIn('Here: https://example.test/restaurants/#repo=o/r&token=t&me=b thanks'), { repo: 'o/r', token: 't', me: 'b' });
  assert.equal(linkIn('https://example.test/restaurants/'), null);
});
