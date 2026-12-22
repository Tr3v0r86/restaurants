import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrefs, noFilters, PREFS_KEY } from '../site/app/prefs.js';
import { memory } from './helpers.mjs';

const at = (iso) => () => Date.parse(iso);

test('a new phone has no filters and everything ticked', () => {
  const prefs = createPrefs({ storage: memory() });
  assert.deepEqual(prefs.filters, noFilters());
  assert.equal(prefs.order, 'newest');
  assert.ok(prefs.isTicked('x'));
  assert.equal(prefs.notTonight.size, 0);
  assert.deepEqual(prefs.fromShortlist, []);
});

test('the old page’s ticks carry over, once', () => {
  const storage = memory({ 'restaurants:unticked:v1': '["a","b"]' });
  const first = createPrefs({ storage });
  assert.ok(!first.isTicked('a'));
  first.setTicked(['a', 'b'], true);
  assert.ok(createPrefs({ storage }).isTicked('a'), 'the v1 key is not read again');
});

test('filters, order and ticks persist; nonsense is dropped', () => {
  const storage = memory();
  const prefs = createPrefs({ storage });
  prefs.setFilters({ q: 'thai', keen: 'both', been: 'sometimes', prices: [2, 9], areas: ['Ari', 3] });
  prefs.order = 'name';
  prefs.order = 'colour';
  prefs.setTicked('x', false);
  const again = createPrefs({ storage });
  assert.deepEqual(again.filters, { ...noFilters(), q: 'thai', keen: 'both', prices: [2], areas: ['Ari'] });
  assert.equal(again.order, 'name');
  assert.ok(!again.isTicked('x'));
});

test('not tonight and the shortlist end at Bangkok midnight', () => {
  const storage = memory();
  const evening = createPrefs({ storage, clock: at('2026-12-24T16:59:00Z') }); // 23:59
  evening.setNotTonight('x', true);
  evening.fromShortlist = ['y'];
  assert.ok(evening.notTonight.has('x'));
  const later = createPrefs({ storage, clock: at('2026-12-24T17:00:00Z') });
  assert.equal(later.notTonight.size, 0);
  assert.deepEqual(later.fromShortlist, []);
});

test('start over clears filters, ticks and not tonights, and tells listeners', () => {
  const prefs = createPrefs({ storage: memory() });
  let calls = 0;
  const stop = prefs.subscribe(() => calls++);
  prefs.setFilters({ been: 'new' });
  prefs.setTicked('x', false);
  prefs.setNotTonight('y', true);
  prefs.order = 'keen';
  prefs.startOver();
  assert.deepEqual(prefs.filters, noFilters());
  assert.ok(prefs.isTicked('x'));
  assert.equal(prefs.notTonight.size, 0);
  assert.equal(prefs.order, 'keen');
  assert.ok(calls >= 5);
  stop();
  const before = calls;
  prefs.setTicked('x', false);
  assert.equal(calls, before);
});

test('damaged or missing storage still works in memory', () => {
  for (const storage of [null, memory({ [PREFS_KEY]: '{' })]) {
    const prefs = createPrefs({ storage });
    prefs.setTicked('x', false);
    assert.ok(!prefs.isTicked('x'));
  }
});
