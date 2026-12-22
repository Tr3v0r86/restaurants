import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeColour } from '../site/app/mark.js';
import { pickIndex, sliceAtPointer, targetRotation } from '../site/app/pick.js';
import { arrange, easeSpin, fitLabel, hubRadius, pickSlice, pushPlan, wheelGeometry, wheelRadius, wheelSlices } from '../site/app/wheel.js';

// A small seeded generator, so a failure can be repeated.
let seed = 7;
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const randomPlaces = (n) => Array.from({ length: n }, (_, i) => ({ id: `${i}-${Math.floor(random() * 1e9)}`, name: `P${i}` }));

const SEED_IDS = [
  'b158a08b-7625-4654-b0ab-2c30b03f24ce',
  '02f6a507-5fc4-49d7-9d0a-ae288ea6f60a',
  'b3078a1c-f9b9-4cba-b7f1-f9b44e62a760',
  'e067e167-d673-4f06-809a-63a2939b5008',
  'a5c1c025-b584-4db1-8748-c64cf8d9944f',
  '5d5ccf02-3f16-40ad-8621-7eac29305665',
  '7009b85c-fc05-458e-a4ce-8501ee508fd6',
  'bbc68e6b-c1cc-4adc-a43a-0b71b9fbf0b2',
  'db2fec6a-47b9-4401-8c56-d98f87875454',
];

test('colours are fixed by id and the nine starting places use all six', () => {
  const colours = SEED_IDS.map(placeColour);
  assert.deepEqual(colours, [2, 5, 0, 1, 0, 2, 3, 1, 4]);
  assert.equal(new Set(colours).size, 6);
  for (let i = 0; i < 2000; i++) {
    const c = placeColour(`id-${i}`);
    assert.ok(Number.isInteger(c) && c >= 0 && c < 6);
  }
});

const clashes = (items) => items.filter((p, i) => placeColour(p.id) === placeColour(items[(i + 1) % items.length].id)).length;

test('arrange keeps every place and separates colours whenever that is possible', () => {
  for (let n = 2; n <= 60; n++) {
    for (let run = 0; run < 200; run++) {
      const places = randomPlaces(n);
      const order = arrange(places);
      assert.equal(order.length, n);
      assert.equal(new Set(order.map((p) => p.id)).size, n);
      const counts = [0, 0, 0, 0, 0, 0];
      for (const p of places) counts[placeColour(p.id)]++;
      if (Math.max(...counts) <= n / 2) assert.equal(clashes(order), 0, `n=${n} counts=${counts}`);
    }
  }
});

test('few places repeat until there are at least 8 slices', () => {
  const expected = { 1: 1, 2: 8, 3: 9, 4: 8, 5: 10, 6: 12, 7: 14, 8: 8, 9: 9, 60: 60 };
  for (const [n, total] of Object.entries(expected)) {
    const slices = wheelSlices(randomPlaces(Number(n)));
    assert.equal(slices.length, total, `n=${n}`);
    for (const [i, place] of slices.entries()) assert.equal(place, slices[i % Number(n)]);
  }
  assert.equal(wheelSlices([]).length, 0);
});

test('the place under the pointer is the winner, for 2 to 60 places over many spins both ways', () => {
  for (let n = 2; n <= 60; n++) {
    const slices = wheelSlices(randomPlaces(n));
    const total = slices.length;
    let rotation = 0;
    for (let i = 0; i < 100; i++) {
      const index = pickSlice(n, total);
      const dir = i % 3 === 2 ? -1 : 1;
      const turns = 4 + (i % 4);
      const jitter = (random() - 0.5) * 0.7 * (360 / total);
      const next = targetRotation(rotation, index, total, turns, jitter, dir);
      assert.equal(sliceAtPointer(next, total), index, `n=${n} i=${i}`);
      assert.equal(slices[sliceAtPointer(next, total)].id, slices[index].id);
      const travelled = (next - rotation) * dir;
      assert.ok(travelled >= 360 * turns && travelled < 360 * (turns + 1), `${travelled}`);
      // Rests inside the middle 70% of the slice.
      const into = ((((-next % 360) + 360) % 360) / (360 / total)) % 1;
      assert.ok(into > 0.14 && into < 0.86, `${into}`);
      rotation = next;
    }
  }
});

test('every place has an equal chance, however many slices it has', () => {
  for (const n of [2, 3, 5, 9]) {
    const total = wheelSlices(randomPlaces(n)).length;
    const hits = new Array(n).fill(0);
    const slicesHit = new Set();
    for (let i = 0; i < n * 5000; i++) {
      const index = pickSlice(n, total);
      hits[index % n]++;
      slicesHit.add(index);
    }
    for (const h of hits) assert.ok(h > 4600 && h < 5400, `n=${n} ${hits}`);
    assert.equal(slicesHit.size, total);
  }
});

test('the app copy of pickIndex still rejects the biased tail', () => {
  const draws = [2 ** 32 - 1, 7];
  assert.equal(pickIndex(3, (a) => (a[0] = draws.shift())), 1);
});

test('wheel size and labels follow the spec', () => {
  assert.equal(wheelRadius({ width: 390, height: 504 }), 242);
  assert.equal(wheelRadius({ width: 320, height: 294 }), 150);
  assert.equal(wheelRadius({ width: 640, height: 900 }), 300);
  assert.equal(wheelRadius({ width: 776, height: 728, mode: 'wide' }), 380);
  assert.deepEqual([150, 169, 170, 199, 200, 242].map((r) => hubRadius(r)), [40, 40, 44, 44, 52, 52]);
  assert.equal(hubRadius(380, 'wide'), 64);
  assert.equal(wheelGeometry(24, 242, 52).fontSize, 15);
  assert.equal(wheelGeometry(25, 242, 52).fontSize, 13);
  assert.equal(wheelGeometry(9, 320, 64).fontSize, 18);
  assert.equal(wheelGeometry(60, 242, 52).labels, true);
  assert.equal(wheelGeometry(64, 242, 52).labels, false);
  assert.equal(wheelGeometry(21, 150, 40).labels, true);
  assert.equal(wheelGeometry(24, 150, 40).labels, false);
  assert.deepEqual([60, 61, 121].map((t) => wheelGeometry(t, 242, 52).divider), [2, 1, 0]);
  for (let total = 1; total <= 200; total++) assert.ok(wheelGeometry(total, 150, 40).inner >= 52, 'labels stay clear of the hub');
});

test('a push picks only from 90 degrees a second', () => {
  assert.equal(pushPlan(0), null);
  assert.equal(pushPlan(89), null);
  assert.deepEqual(pushPlan(90), { turns: 4, duration: 3600, dir: 1 });
  assert.deepEqual(pushPlan(-1000), { turns: 6, duration: 4300, dir: -1 });
  assert.deepEqual(pushPlan(99999), { turns: 7, duration: 4650, dir: 1 });
  assert.equal(easeSpin(0), 0);
  assert.equal(easeSpin(1), 1);
});

test('labels are cut on graphemes', () => {
  const measure = (text) => text.length;
  assert.equal(fitLabel('Kaiju', measure, 10), 'Kaiju');
  assert.equal(fitLabel('Rangoon Tea House', measure, 9), 'Rangoon…');
  assert.equal(fitLabel('ที่นี่', measure, 4), 'ที่…');
});
