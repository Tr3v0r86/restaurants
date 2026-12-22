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

test('no Undo when the record has changed since this action landed', () => {
  // A save whose answer was lost is answered, on retry, with the record as it is now.
  const before = { plans: [{ id: 'p', date: '2026-12-25', note: null, status: 'planned', rev: 1 }], places: [{ id: 'x', name: 'Kaiju' }] };
  const cases = [
    [{ type: 'editPlan', id: 'p', rev: 1, changes: { note: 'mine' } }, { id: 'p', date: '2026-12-25', rev: 3 }],
    [{ type: 'editPlan', id: 'p', rev: 1, changes: { status: 'cancelled' } }, { id: 'p', rev: 3 }],
    [{ type: 'savePlan', id: 'p' }, { id: 'p', date: '2026-12-25', rev: 2 }],
    [{ type: 'removePlace', id: 'x', rev: 1 }, { id: 'x', rev: 4 }],
    [{ type: 'removeVisit', id: 'v', rev: 1 }, { id: 'v', rev: 4 }],
  ];
  for (const [action, result] of cases) {
    const made = toastFor(action, result, before, NOW);
    assert.ok(made.toast, action.type);
    assert.equal(made.undo, undefined, `${action.type} would undo the other phone’s change`);
    const landed = toastFor(action, { ...result, rev: action.rev ? action.rev + 1 : 1 }, before, NOW);
    assert.ok(landed.undo, `${action.type} keeps its Undo when nothing else happened`);
  }
});
