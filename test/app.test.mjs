import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

// Just enough DOM to run app.js: a failed load, a retry, then spins with reduced motion.
function fakeNode() {
  const listeners = {};
  const node = {
    children: [],
    style: {},
    textContent: '',
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    removeAttribute() {},
    append: (...nodes) => node.children.push(...nodes),
    replaceChildren: (...nodes) => (node.children = nodes),
    addEventListener: (type, listener) => (listeners[type] = listener),
    querySelectorAll: () => [],
    getComputedTextLength: () => 0,
    focus: () => (node.focused = true),
    fire: (type) => listeners[type](),
  };
  return node;
}

test('load failure is announced, retry keeps focus, a still spin is visible', async () => {
  const ids = {};
  const $ = (id) => (ids[id] ??= fakeNode());
  globalThis.document = { getElementById: $, createElement: fakeNode, createElementNS: fakeNode };
  globalThis.window = { localStorage: null };
  globalThis.matchMedia = () => ({ matches: true });
  let online = false;
  globalThis.fetch = async () => {
    if (!online) throw new Error('offline');
    const restaurants = ['1', '2'].map((id) => ({ id, name: `Cafe ${id}`, url: 'https://x' }));
    return { ok: true, json: async () => ({ version: 1, restaurants }) };
  };

  await import('../site/js/app.js');
  await sleep(0);
  assert.match($('announce').textContent, /Could not load/);

  online = true;
  await $('spin').fire('click');
  assert.equal($('spin').focused, true);
  assert.equal($('announce').textContent, '');

  const spinning = $('spin').fire('click');
  await sleep(50);
  assert.equal($('spin').textContent, 'Spinning');
  assert.equal($('announce').textContent, '');
  await spinning;
  assert.match($('announce').textContent, /^Cafe [12] it is$/);
});
