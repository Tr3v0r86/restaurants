import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickIndex, sliceAtPointer, targetRotation } from '../site/js/pick.js';
import { createSelection } from '../site/js/selection.js';
import { loadRestaurants } from '../site/js/source.js';
import { fitLabel, wheelLayout } from '../site/js/wheel.js';
import { createPreview } from '../tools/serve.mjs';

test('pickIndex rejects the biased tail of the 32-bit range', () => {
  const draws = [2 ** 32 - 1, 7];
  assert.equal(pickIndex(3, (a) => (a[0] = draws.shift())), 1);
  assert.equal(draws.length, 0);
});

test('pickIndex is roughly uniform', () => {
  const seen = new Array(9).fill(0);
  for (let i = 0; i < 90_000; i++) seen[pickIndex(9)]++;
  for (const hits of seen) assert.ok(hits > 9500 && hits < 10500, String(seen));
});

test('the pointer rests on the winner for every size, jitter and consecutive spin', () => {
  for (let n = 2; n <= 200; n++) {
    let rotation = 0;
    for (let i = 0; i < n; i++) {
      for (const jitter of [-0.35, 0, 0.35]) {
        const next = targetRotation(rotation, i, n, 5, (jitter * 360) / n);
        assert.equal(sliceAtPointer(next, n), i, `n=${n} i=${i} jitter=${jitter}`);
        assert.ok(next - rotation >= 1800 && next - rotation < 2160);
        rotation = next;
      }
    }
  }
});

test('wheel layout at 0, 1, 2, 9 and 40', () => {
  assert.equal(wheelLayout(0).slices.length, 0);
  assert.equal(wheelLayout(1).slices[0].path, null);
  for (const n of [2, 9, 40]) {
    const { slices } = wheelLayout(n);
    assert.equal(slices.length, n);
    for (const [i, s] of slices.entries()) {
      assert.ok(!/NaN|Infinity/.test(s.path));
      assert.notEqual(s.color, slices[(i + 1) % n].color, `n=${n} i=${i}`);
    }
  }
  assert.equal(wheelLayout(9).labelled, true);
  assert.equal(wheelLayout(40).labelled, false);
});

test('labels are cut on graphemes', () => {
  const measure = (text) => text.length;
  assert.equal(fitLabel('Kaiju', measure, 10), 'Kaiju');
  assert.equal(fitLabel('Rangoon Tea House', measure, 9), 'Rangoon…');
  assert.equal(fitLabel('ที่นี่', measure, 4), 'ที่…');
});

const memory = (initial) => {
  const values = new Map(initial);
  return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
};
const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const KEY = 'restaurants:unticked:v1';

test('ticks persist, count only current ids, and select all cycles', () => {
  const storage = memory([[KEY, '["gone"]']]);
  const first = createSelection(storage);
  assert.equal(first.state(list), 'all');
  first.set('b', false);
  assert.equal(first.state(list), 'mixed');
  const second = createSelection(storage);
  assert.deepEqual(second.ticked(list), [{ id: 'a' }, { id: 'c' }]);
  second.toggleAll(list);
  assert.equal(second.state(list), 'all');
  second.toggleAll(list);
  assert.equal(second.state(list), 'none');
  second.toggleAll(list);
  assert.equal(second.state(list), 'all');
});

test('broken or missing storage falls back to everything ticked, in memory', () => {
  const throwing = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
  for (const storage of [null, throwing, memory([[KEY, '{bad']]), memory([[KEY, '{"a":1}']])]) {
    const selection = createSelection(storage);
    assert.equal(selection.state(list), 'all');
    selection.set('a', false);
    assert.equal(selection.ticked(list).length, 2);
  }
});

test('loadRestaurants revalidates and rejects bad responses', async () => {
  const good = [{ id: '1', name: 'A', url: 'https://x' }];
  const reply = (body, ok = true) => async (url, options) => {
    assert.ok(url.href.endsWith('/site/restaurants.json'));
    assert.equal(options.cache, 'no-cache');
    return { ok, status: ok ? 200 : 404, json: async () => body };
  };
  assert.deepEqual(await loadRestaurants(reply({ version: 1, restaurants: good })), good);
  await assert.rejects(loadRestaurants(reply({}, false)));
  await assert.rejects(loadRestaurants(reply({ restaurants: [{}] })));
});

test('preview serves the mount only', async (t) => {
  const server = createPreview();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const get = (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { redirect: 'manual' });

  const bare = await get('/restaurants');
  assert.equal(bare.status, 301);
  assert.equal(bare.headers.get('location'), '/restaurants/');
  assert.match((await get('/restaurants/')).headers.get('content-type'), /text\/html/);
  assert.match((await get('/restaurants/js/app.js')).headers.get('content-type'), /text\/javascript/);
  assert.match((await get('/restaurants/restaurants.json')).headers.get('content-type'), /application\/json/);
  for (const path of ['/', '/index.html', '/restaurants/..%2Fpackage.json', '/restaurants/%zz', '/restaurants/nope']) {
    assert.equal((await get(path)).status, 404, path);
  }
});
