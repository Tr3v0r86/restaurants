import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ratingFromPoint, ratingKey } from '../site/app/mark.js';
import { initials } from '../site/app/parts.js';

test('arrows step and wrap, Home, End and digits jump, other keys are left alone', () => {
  assert.equal(ratingKey(null, 'ArrowRight'), 1);
  assert.equal(ratingKey(null, 'ArrowLeft'), 5);
  assert.equal(ratingKey(3, 'ArrowUp'), 4);
  assert.equal(ratingKey(3, 'ArrowDown'), 2);
  assert.equal(ratingKey(5, 'ArrowRight'), 1);
  assert.equal(ratingKey(1, 'ArrowLeft'), 5);
  assert.equal(ratingKey(3, 'Home'), 1);
  assert.equal(ratingKey(3, 'End'), 5);
  assert.equal(ratingKey(null, '4'), 4);
  for (const key of ['Tab', 'Enter', 'Escape', ' ', '0', '6', 'a']) assert.equal(ratingKey(3, key), null, key);
});

test('a tap scores the wedge, clockwise from 12 o clock', () => {
  for (let score = 1; score <= 5; score++) {
    const rad = (((score - 1) * 72 + 36) * Math.PI) / 180;
    assert.equal(ratingFromPoint(50 * Math.sin(rad), -50 * Math.cos(rad)), score);
  }
  assert.equal(ratingFromPoint(1, -50), 1);
  assert.equal(ratingFromPoint(-1, -50), 5);
});

test('people show one letter each, two when the first letters match', () => {
  assert.deepEqual(initials('Sam', 'Alex'), ['S', 'A']);
  assert.deepEqual(initials('Sam', 'sara'), ['Sa', 'sa']);
  assert.deepEqual(initials('ที', 'Alex'), ['ที', 'A']);
});
