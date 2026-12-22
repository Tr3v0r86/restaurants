import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentPlan } from '../site/app/screens/wording.js';
import { book, NOW } from './helpers.mjs';

test('the sheet is about the plan that was tapped, while it is still planned', () => {
  const plan = (id, date, status = 'planned') => ({ id, placeId: 'x', date, time: null, status });
  const plans = [plan('friday', '2026-12-25'), plan('saturday', '2026-12-26'), plan('off', '2026-12-27', 'cancelled')];
  assert.equal(currentPlan(plans, 'x', NOW, 'saturday').id, 'saturday');
  assert.equal(currentPlan(plans, 'x', NOW, 'off').id, 'friday');
});

test('a saved visit has the action’s id only when the action made it', () => {
  const b = book();
  const [{ id: placeId }] = b.add('Somewhere').added;
  const mine = { type: 'saveVisit', op: 'op-1', id: 'v1', placeId, date: '2026-12-24' };
  assert.equal(b.run(mine).id, 'v1');
  assert.equal(b.run(mine).id, 'v1', 'the same on replay');
  const theirs = { type: 'saveVisit', op: 'op-2', id: 'v2', placeId, date: '2026-12-24', spend: 5 };
  assert.equal(b.run(theirs, 'b').id, 'v1');
  assert.equal(b.run(theirs, 'b').id, 'v1', 'the same on replay');
});
