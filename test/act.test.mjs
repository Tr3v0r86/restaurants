// The toast and Undo that go with an action.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toastFor } from '../site/app/act.js';
import { NOW } from './helpers.mjs';

test('a second tap on Remove plan offers no Undo that would do nothing', () => {
  const action = { type: 'editPlan', id: 'p', rev: 1, changes: { status: 'cancelled' } };
  const plan = (status, rev) => ({ plans: [{ id: 'p', date: '2026-12-25', status, rev }] });
  const first = toastFor(action, { id: 'p', rev: 2 }, plan('planned', 1), NOW);
  assert.equal(first.toast, 'Plan removed');
  assert.deepEqual(first.undo.changes, { status: 'planned' });
  assert.deepEqual(toastFor(action, { id: 'p', rev: 2 }, plan('cancelled', 2), NOW), {});
});
