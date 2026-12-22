import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHistory } from '../site/app/history.js';

/** A history whose back() lands later, as a browser's does, and a queue for deferred work. */
function browser() {
  const entries = [null];
  let at = 0;
  const listeners = [];
  const tasks = [];
  const traversals = [];
  const history = {
    get state() {
      return entries[at];
    },
    replaceState: (state) => (entries[at] = state),
    pushState: (state) => {
      entries.splice(++at, entries.length, state);
    },
    back: () => traversals.push(() => {
      at--;
      for (const fn of listeners) fn();
    }),
  };
  const run = () => {
    while (tasks.length || traversals.length) {
      if (tasks.length) tasks.shift()();
      else traversals.shift()();
    }
  };
  const seen = [];
  const route = createHistory({
    history,
    target: { addEventListener: (_, fn) => listeners.push(fn) },
    later: (fn) => tasks.push(fn),
    onTab: (tab) => seen.push(tab),
    onWinnerBack: () => seen.push('winner closed'),
  });
  return { route, history, run, seen, tasks, traversals, depth: () => at, popstate: () => listeners.forEach((fn) => fn()) };
}

test('tabs other than Tonight take one entry, and Back returns to Tonight', () => {
  const b = browser();
  b.route.setTab('places');
  b.route.setTab('plans');
  b.run();
  assert.equal(b.depth(), 1);
  b.history.back();
  b.run();
  assert.deepEqual(b.seen, ['tonight']);
  b.route.setTab('been');
  b.route.setTab('tonight');
  b.run();
  assert.equal(b.depth(), 0);
});

test('Back closes the winner screen; closing it by hand removes its entry', () => {
  const b = browser();
  b.route.setWinner(true);
  b.run();
  assert.equal(b.depth(), 1);
  b.history.back();
  b.run();
  assert.deepEqual(b.seen, ['winner closed']);

  b.route.setWinner(true);
  b.run();
  b.route.setWinner(false);
  b.run();
  assert.equal(b.depth(), 0);
});

test('a sheet’s popstate handled late does not make it go back twice', () => {
  const b = browser();
  b.route.setWinner(true);
  b.run();
  b.popstate(); // the sheet on top has just gone back; handling is deferred
  b.route.setWinner(false); // our own back is asked for before that is handled
  b.tasks.reverse();
  b.run();
  assert.equal(b.depth(), 0);
});
