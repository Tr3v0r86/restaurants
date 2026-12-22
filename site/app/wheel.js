// The wheel: order, drawing, spinning and pushing. Knows only {id, name}.
import { announce, h, mount, reducedMotion, s, setText, vibrate } from './dom.js';
import { placeColour } from './mark.js';
import { pickIndex, sliceAtPointer, targetRotation } from './pick.js';

export const BUTTON_MS = 4200;
const PUSH_MS = 3600;
const PUSH_EXTRA_MS = 350;
const MIN_PUSH = 90; // degrees a second
const HOLD_MS = 250;
const LABEL_FONT = 'Hanken, "Sukhumvit Set", "Noto Sans Thai", Thonburi, "Leelawadee UI", system-ui, sans-serif';

// ---- pure ----

/** Orders places so neighbours differ in colour, last and first included, whenever that can be done. */
export function arrange(items) {
  const groups = [[], [], [], [], [], []];
  for (const item of items) groups[placeColour(item.id)].push(item);
  const out = [];
  let previous = -1;
  let first = -1;
  while (out.length < items.length) {
    const left = groups.map((g, c) => c).filter((c) => groups[c].length);
    const free = left.filter((c) => c !== previous);
    const pool = free.length ? free : left;
    // Largest group first; on a tie, the first slice's colour, so it is used up before the seam.
    pool.sort((a, b) => groups[b].length - groups[a].length || (b === first) - (a === first) || a - b);
    out.push(groups[pool[0]].shift());
    previous = pool[0];
    if (first < 0) first = previous;
  }
  return out;
}

/** With 2 to 7 places the whole set repeats until there are at least 8 slices. */
export function wheelSlices(items) {
  const order = arrange(items);
  const n = order.length;
  const repeats = n > 1 && n < 8 ? Math.ceil(8 / n) : 1;
  return Array.from({ length: n * repeats }, (_, i) => order[i % n]);
}

/** The winner is drawn from the distinct places first, then one of its slices. */
export function pickSlice(places, slices, fill) {
  return pickIndex(places, fill) + pickIndex(slices / places, fill) * places;
}

/**
 * mode: 'stack' (phones and tablets), 'wide' (1080 and up), 'side' (short landscape).
 * readout: the height the words above need, for large text.
 */
export function wheelRadius({ width, height, mode = 'stack', readout = 72 }) {
  const clamp = (v, max) => Math.round(Math.max(150, Math.min(v, max)));
  const above = height - 72 - Math.max(72, readout);
  if (mode === 'wide') return clamp(Math.min(0.49 * width, height - 252, above), 380);
  if (mode === 'side') return clamp(Math.min(0.62 * (width / 2), height - 76), 300);
  return clamp(Math.min(0.62 * width, above), 300);
}

export const hubRadius = (R, mode = 'stack') => (mode === 'wide' ? 64 : R < 170 ? 40 : R < 200 ? 44 : 52);

export function wheelGeometry(total, R, hub) {
  const fontSize = R > 300 ? 18 : total <= 24 ? 15 : 13;
  const end = R - 26;
  const inner = Math.max(hub + 12, (fontSize * 1.25 * total) / (2 * Math.PI));
  const room = end - inner;
  return { fontSize, end, inner, room, labels: room >= 60, divider: total > 120 ? 0 : total > 60 ? 1 : 2 };
}

export function fitLabel(name, measure, max) {
  if (measure(name) <= max) return name;
  const graphemes = Array.from(new Intl.Segmenter().segment(name), (g) => g.segment);
  while (graphemes.length > 1) {
    graphemes.pop();
    const text = `${graphemes.join('').trimEnd()}…`;
    if (measure(text) <= max) return text;
  }
  return '…';
}

/** What a release at `speed` degrees a second does, or null if it is too slow to choose. */
export function pushPlan(speed) {
  if (Math.abs(speed) < MIN_PUSH) return null;
  const extra = Math.min(3, Math.floor(Math.abs(speed) / 500));
  return { turns: 4 + extra, duration: PUSH_MS + PUSH_EXTRA_MS * extra, dir: Math.sign(speed) };
}

export const easeSpin = (t) => 1 - (1 - t) ** 4;

// ---- drawing ----

const point = (r, degrees) => {
  const rad = (degrees * Math.PI) / 180;
  return `${(r * Math.sin(rad)).toFixed(2)} ${(-r * Math.cos(rad)).toFixed(2)}`;
};

let canvas;
function measurer(fontSize) {
  canvas ??= document.createElement('canvas').getContext('2d');
  canvas.font = `650 ${fontSize}px ${LABEL_FONT}`;
  return (text) => canvas.measureText(text).width;
}

function drawDisc(places, slices, R, hub) {
  const svg = s('svg', { class: 'wheel-art', viewBox: `${-R} ${-R} ${2 * R} ${2 * R}`, width: 2 * R, height: 2 * R, focusable: 'false' });
  const r = R - 2;
  const total = slices.length;
  if (!total) {
    svg.append(s('circle', { class: 'vacant', r: R - 1 }));
    return svg;
  }
  const geo = wheelGeometry(total, R, hub);
  const measure = geo.labels ? measurer(geo.fontSize) : null;
  const short = new Map();
  const a = 360 / total;
  const colourOf = (place) => `p${placeColour(place.id)}`;
  for (let i = 0; i < total; i++) {
    const place = slices[i];
    const shape =
      places === 1
        ? s('circle', { class: ['slice', colourOf(place)], r })
        : s('path', {
            class: ['slice', colourOf(place)],
            d: `M0 0 L${point(r, i * a)} A${r} ${r} 0 ${a > 180 ? 1 : 0} 1 ${point(r, (i + 1) * a)} Z`,
            'stroke-width': geo.divider,
          });
    svg.append(shape);
  }
  if (geo.labels) {
    for (let i = 0; i < total; i++) {
      const place = slices[i];
      if (!short.has(place.id)) short.set(place.id, fitLabel(place.name, measure, geo.room));
      const middle = places === 1 ? 0 : (i + 0.5) * a;
      svg.append(
        s('text', {
          class: 'label',
          x: geo.end,
          'font-size': geo.fontSize,
          'text-anchor': 'end',
          'dominant-baseline': 'central',
          transform: `rotate(${middle - 90})`,
          text: short.get(place.id),
        }),
      );
    }
  }
  return svg;
}

const pointerArt = () =>
  s(
    'svg',
    { class: 'wheel-pointer', viewBox: '0 0 28 36', width: 28, height: 36, 'aria-hidden': 'true', focusable: 'false' },
    s('path', { d: 'M4 2h20v15L14 33 4 17z' }),
  );

/**
 * createWheel({onResult(place, {oneLeft, silent}), onState(spinning), onStop(place)})
 * The returned .el fills the space it is given: readout above, disc running off the bottom.
 */
export function createWheel({ onResult, onState, onStop } = {}) {
  let places = [];
  let slices = [];
  let rotation = 0;
  let R = 0;
  let drawn = '';
  let spin = null;
  let drag = null;
  let pending = null;
  let dragged = false;

  const title = h('h2', { class: 'readout-title' });
  const line = h('p', { class: 'readout-text' });
  const action = h('div', { class: 'readout-action' });
  const readout = h('div', { class: 'readout' }, title, line, action);
  const disc = h('div', { class: 'wheel-disc', 'aria-hidden': 'true' });
  const pointer = pointerArt();
  const hub = h('button', { type: 'button', class: 'hub', text: 'Spin' });
  const spot = h('div', { class: 'wheel-spot' }, disc, hub, pointer);
  const el = h('div', { class: 'wheel-stage' }, readout, spot);

  const show = ({ title: heading = '', text = '', action: node = null, small = false } = {}) => {
    setText(title, heading);
    setText(line, text);
    line.hidden = !text;
    mount(action, node);
    readout.classList.toggle('small', small);
  };
  let resting = {};
  // The words at rest may need more than the usual room; a spinning wheel is never resized.
  const needed = () => {
    const boxes = [title, line, action].map((node) => node.offsetHeight).filter(Boolean);
    return boxes.reduce((sum, height) => sum + height, 14 + 4 * Math.max(0, boxes.length - 1));
  };

  const turn = (degrees) => {
    rotation = degrees;
    if (disc.firstChild) disc.firstChild.style.transform = `rotate(${degrees}deg)`;
  };
  const under = () => slices[sliceAtPointer(rotation, slices.length)];
  const passing = () => {
    const name = under()?.name ?? '';
    if (title.textContent !== name) {
      setText(title, name);
      line.hidden = true;
      mount(action);
    }
  };

  function label() {
    hub.textContent = spin ? 'Skip' : places.length === 1 ? 'See it' : 'Spin';
    hub.disabled = places.length === 0;
  }

  function draw() {
    disc.replaceChildren(drawDisc(places.length, slices, R, hubRadius(R, mode())));
    turn(rotation);
    pointer.style.display = places.length ? '' : 'none';
  }

  const mode = () =>
    matchMedia('(min-width: 1080px)').matches
      ? 'wide'
      : matchMedia('(max-height: 480px) and (orientation: landscape)').matches
        ? 'side'
        : 'stack';

  function layout(force = false) {
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (!width || !height || ((spin || drag) && !force)) return;
    const m = mode();
    el.classList.toggle('side', m === 'side');
    const words = needed();
    const next = wheelRadius({ width, height, mode: m, readout: words });
    const centre = m === 'side' ? 40 : 72;
    el.style.setProperty('--r', `${next}px`);
    el.style.setProperty('--hub', `${hubRadius(next, m)}px`);
    el.style.setProperty('--centre', `${centre}px`);
    const hubSize = hubRadius(next, m);
    el.style.setProperty('--hub-font', `min(${hubSize < 52 ? 1.5 : 1.75}rem, ${Math.round(hubSize * 0.62)}px)`);
    el.style.setProperty('--readout', `${Math.max(72, words, height - centre - next)}px`);
    const floor = m === 'side' ? Math.max(210, words) : Math.max(m === 'wide' ? 402 : 294, words + 150 + centre);
    el.style.setProperty('--floor', `${floor}px`);
    if (next !== R || force) {
      R = next;
      draw();
    }
  }

  function bend(dir, speed) {
    if (reducedMotion()) return;
    const rate = (Math.abs(speed) * slices.length) / 360;
    pointer.getAnimations().forEach((a) => a.cancel());
    if (rate > 20) pointer.style.transform = `rotate(${-12 * dir}deg)`;
    else {
      pointer.style.transform = '';
      pointer.animate([{ transform: `rotate(${-16 * dir}deg)` }, { transform: 'rotate(0deg)' }], { duration: 90, easing: 'ease-out' });
    }
  }
  const unbend = () => {
    pointer.style.transform = '';
  };

  function settle() {
    spin = null;
    unbend();
    el.classList.remove('spinning');
    label();
    onState?.(false);
  }

  function land({ silent = false } = {}) {
    const run = spin;
    if (!run) return;
    cancelAnimationFrame(run.frame);
    clearTimeout(run.timer);
    clearTimeout(run.hold);
    document.removeEventListener('visibilitychange', run.hidden);
    turn(run.to);
    const winner = run.winner;
    setText(title, winner.name);
    settle();
    if (!silent) {
      vibrate();
      announce(`It's ${winner.name}`);
    }
    run.resolve(winner);
    onResult?.(winner, { oneLeft: false, silent });
    apply();
  }

  function run({ turns = 5, duration = BUTTON_MS, dir = 1 }) {
    const total = slices.length;
    const index = pickSlice(places.length, total);
    const jitter = (Math.random() - 0.5) * 0.7 * (360 / total);
    const from = rotation;
    const to = targetRotation(from, index, total, turns, jitter, dir);
    return new Promise((resolve) => {
      spin = { from, to, winner: slices[index], resolve };
      el.classList.add('spinning');
      label();
      onState?.(true);
      if (reducedMotion()) {
        land();
        return;
      }
      announce('Spinning');
      passing();
      const hold = () => {
        turn(to);
        passing();
        unbend();
        spin.hold ??= setTimeout(land, HOLD_MS);
      };
      let start;
      let slice = sliceAtPointer(from, total);
      let last = { t: 0, r: from };
      const frame = (now) => {
        start ??= now;
        const t = Math.min(1, (now - start) / duration);
        turn(from + (to - from) * easeSpin(t));
        const at = sliceAtPointer(rotation, total);
        if (at !== slice) {
          slice = at;
          bend(dir, ((rotation - last.r) / Math.max(1, now - last.t)) * 1000);
          passing();
        }
        last = { t: now, r: rotation };
        if (t < 1) spin.frame = requestAnimationFrame(frame);
        else hold();
      };
      spin.frame = requestAnimationFrame(frame);
      // Frames stop in a background tab.
      spin.timer = setTimeout(land, duration + HOLD_MS + 150);
      spin.hidden = () => document.visibilityState === 'hidden' && land({ silent: true });
      document.addEventListener('visibilitychange', spin.hidden);
      if (document.visibilityState === 'hidden') land({ silent: true });
    });
  }

  function start(options) {
    if (spin || !places.length) return Promise.resolve(null);
    if (places.length === 1) {
      onResult?.(places[0], { oneLeft: true, silent: false });
      return Promise.resolve(places[0]);
    }
    return run(options ?? {});
  }

  function apply() {
    if (!pending || spin || drag) return;
    const next = pending;
    pending = null;
    api.setPlaces(next);
  }

  // Pushing the disc. touch-action: pan-y leaves vertical swipes to the page.
  const angleAt = (event) => {
    const box = spot.getBoundingClientRect();
    return (Math.atan2(event.clientX - box.left, box.top - event.clientY) * 180) / Math.PI;
  };
  disc.addEventListener('pointerdown', (event) => {
    dragged = false;
    if (spin || places.length < 2 || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, angle: angleAt(event), taken: false, samples: [] };
  });
  disc.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (!drag.taken) {
      const dx = Math.abs(event.clientX - drag.x);
      const dy = Math.abs(event.clientY - drag.y);
      if (Math.hypot(dx, dy) < 8) return;
      if (dy >= dx) {
        drag = null;
        apply();
        return;
      }
      drag.taken = dragged = true;
      disc.setPointerCapture(event.pointerId);
    }
    const angle = angleAt(event);
    const delta = ((angle - drag.angle + 540) % 360) - 180;
    drag.angle = angle;
    const slice = sliceAtPointer(rotation, slices.length);
    turn(rotation + delta);
    drag.samples.push({ t: event.timeStamp, delta });
    drag.samples = drag.samples.filter((p) => event.timeStamp - p.t <= 100);
    if (sliceAtPointer(rotation, slices.length) !== slice) bend(Math.sign(delta) || 1, 0);
    passing();
  });
  const release = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const { taken, samples } = drag;
    drag = null;
    if (!taken) return apply();
    unbend();
    const span = samples.length > 1 ? samples.at(-1).t - samples[0].t : 0;
    const fresh = samples.length && event.timeStamp - samples.at(-1).t < 80;
    const speed = fresh && span > 0 ? (samples.slice(1).reduce((sum, p) => sum + p.delta, 0) / span) * 1000 : 0;
    const plan = event.type === 'pointerup' ? pushPlan(speed) : null;
    if (plan) return void run(plan);
    const place = under();
    show({ title: place.name, text: 'Tap Spin to let it choose.' });
    onStop?.(place);
    apply();
  };
  disc.addEventListener('pointerup', release);
  disc.addEventListener('pointercancel', release);
  disc.addEventListener('click', () => {
    if (spin && !dragged) land();
  });
  hub.addEventListener('click', () => (spin ? land() : start()));

  const observer = new ResizeObserver(() => layout());
  for (const node of [el, title, line, action]) observer.observe(node);
  // Labels are measured with the web font, so draw again once it is in.
  document.fonts?.load(`650 15px Hanken`).then(() => R && !spin && draw(), () => {});

  const api = {
    el,
    hub,
    /** Places in the wheel. Held until a spin or push ends; the same set is not redrawn. */
    setPlaces(next) {
      if (spin || drag) {
        pending = next;
        return;
      }
      const list = next.map(({ id, name }) => ({ id, name }));
      const key = JSON.stringify(list);
      if (key === drawn) return;
      drawn = key;
      places = list;
      slices = wheelSlices(list);
      el.classList.toggle('empty', !list.length);
      label();
      if (R) draw();
      else layout(true);
    },
    /** What the space above the wheel says at rest: {title, text, action (a node), small}. */
    setReadout(content) {
      resting = content;
      if (!spin) show(content);
    },
    resetReadout: () => show(resting),
    spin: () => start(),
    skip: () => land(),
    /** Ends a spin at once without sound or announcement, for leaving the tab. */
    finish: () => land({ silent: true }),
    layout: () => layout(true),
    get spinning() {
      return !!spin;
    },
    /** Viewport y of the pointer tip, where the winner colour spreads from. */
    pointerY: () => pointer.getBoundingClientRect().bottom,
    destroy() {
      observer.disconnect();
      if (spin) {
        cancelAnimationFrame(spin.frame);
        clearTimeout(spin.timer);
        clearTimeout(spin.hold);
        document.removeEventListener('visibilitychange', spin.hidden);
        spin.resolve(null);
        spin = null;
      }
    },
  };
  label();
  return api;
}
