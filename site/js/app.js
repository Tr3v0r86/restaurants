import { pickIndex } from './pick.js';
import { createSelection } from './selection.js';
import { loadRestaurants } from './source.js';
import { createWheel } from './wheel.js';

const $ = (id) => document.getElementById(id);
const slot = $('slot');
const button = $('spin');
const listPane = $('list-pane');
const list = $('list');
const all = $('all');
const count = $('count');
const announce = $('announce');

let storage = null;
try {
  storage = window.localStorage;
} catch {
  // Blocked storage: ticks stay in memory.
}
const selection = createSelection(storage);
let restaurants = [];
let phase = 'loading';
let spinning = false;

$('app').hidden = false;
const wheel = createWheel($('wheel'));

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const say = (text) => slot.replaceChildren(element('p', 'message', text));

function setButton(label, { disabled = false, outlined = false, hidden = false } = {}) {
  button.textContent = label;
  button.disabled = disabled;
  button.hidden = hidden;
  button.classList.toggle('outlined', outlined);
  button.removeAttribute('aria-disabled');
}

function showPhase(next) {
  phase = next;
  listPane.hidden = true;
  wheel.draw([]);
  // The slot is not a live region, so a failure is also announced.
  announce.textContent = next === 'failed' ? 'Could not load the list. Check your connection.' : '';
  if (next === 'loading') {
    say('Loading the list');
    setButton('Spin', { disabled: true });
  } else if (next === 'failed') {
    say('Could not load the list. Check your connection.');
    setButton('Try again');
  } else {
    say('No restaurants yet.');
    setButton('Spin', { hidden: true });
  }
}

// Any tick change lands here: it redraws the wheel and drops the previous winner.
function refresh() {
  const ticked = selection.ticked(restaurants);
  const state = selection.state(restaurants);
  all.checked = state === 'all';
  all.indeterminate = state === 'mixed';
  count.textContent = `${ticked.length} of ${restaurants.length}`;
  wheel.draw(ticked);
  announce.textContent = '';
  if (ticked.length === 0) say('Tick at least two places');
  else if (ticked.length === 1) say(`Only ${ticked[0].name} is ticked. Tick one more to spin.`);
  else say(`${ticked.length} in the wheel`);
  setButton('Spin', { disabled: ticked.length < 2 });
}

function row(restaurant) {
  const box = element('input');
  box.type = 'checkbox';
  box.checked = selection.isTicked(restaurant.id);
  box.addEventListener('change', () => {
    selection.set(restaurant.id, box.checked);
    refresh();
  });
  const text = element('span');
  text.append(element('span', 'name', restaurant.name));
  if (restaurant.address) text.append(element('span', 'address', restaurant.address));
  const label = element('label', 'row');
  label.append(box, text);
  const item = element('li');
  item.append(label);
  return item;
}

async function start() {
  showPhase('loading');
  try {
    restaurants = await loadRestaurants();
  } catch {
    showPhase('failed');
    return;
  }
  if (!restaurants.length) {
    showPhase('empty');
    return;
  }
  phase = 'ready';
  list.replaceChildren(...restaurants.map(row));
  listPane.hidden = false;
  refresh();
}

function showWinner(winner) {
  const nodes = [element('p', 'winner-name', winner.name)];
  if (winner.address) nodes.push(element('p', 'address', winner.address));
  if (/^https?:\/\//i.test(winner.url)) {
    const link = element('a', 'button', 'Open in Maps');
    link.href = winner.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    nodes.push(link);
  }
  slot.replaceChildren(...nodes);
  announce.textContent = `${winner.name} it is`;
}

const boxes = () => [all, ...list.querySelectorAll('input')];

async function spin() {
  const ticked = selection.ticked(restaurants);
  if (spinning || ticked.length < 2) return;
  spinning = true;
  announce.textContent = '';
  // aria-disabled, not disabled, so focus stays on the button.
  button.setAttribute('aria-disabled', 'true');
  button.textContent = 'Spinning';
  button.classList.remove('outlined');
  for (const box of boxes()) box.disabled = true;

  const passing = element('p', 'passing');
  passing.setAttribute('aria-hidden', 'true');
  passing.textContent = 'Spinning';
  slot.replaceChildren(passing);

  const index = pickIndex(ticked.length);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // With no animation, pause so a repeat winner is still seen and announced again.
  if (reducedMotion) await new Promise((r) => setTimeout(r, 250));
  await wheel.spin(index, {
    reducedMotion,
    onPass: (item) => {
      if (passing.textContent !== item.name) passing.textContent = item.name;
    },
  });

  spinning = false;
  for (const box of boxes()) box.disabled = false;
  showWinner(ticked[index]);
  setButton('Spin again', { outlined: true });
}

button.addEventListener('click', async () => {
  if (phase !== 'failed') return spin();
  await start();
  button.focus();
});
all.addEventListener('change', () => {
  selection.toggleAll(restaurants);
  const on = selection.state(restaurants) === 'all';
  for (const box of list.querySelectorAll('input')) box.checked = on;
  refresh();
});

start();
