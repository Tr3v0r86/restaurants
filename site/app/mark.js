// The place mark, a place's colour, and the rating plate.
import { h, s, reducedMotion, uid, vibrate } from './dom.js';
import { SVG_STROKE } from './icons.js';

/** 0 to 5, fixed by the id, so both phones agree. */
export function placeColour(id) {
  let hash = 2166136293;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619) >>> 0;
  return (hash >>> 16) % 6;
}

/** Class that sets --plate to the place's colour. */
export const plateClass = (id) => `p${placeColour(id)}`;

const fork = (d1, d2) => [s('path', { d: d1 }), s('path', { d: d2 })];

function finishedParts() {
  return [
    s('circle', { class: 'plate', cx: 28, cy: 22, r: 18 }),
    s(
      'g',
      { class: 'on-top' },
      s('g', { class: 'fork' }, fork('M20 12v4.5a3 3 0 0 0 6 0V12', 'M23 12v28')),
      s('g', { class: 'spoon' }, s('ellipse', { cx: 32, cy: 16, rx: 3, ry: 4.5, fill: 'currentColor' }), s('path', { d: 'M32 20v20' })),
    ),
  ];
}

const markSvg = (attrs, ...children) =>
  s('svg', { viewBox: '0 0 56 44', ...SVG_STROKE, 'aria-hidden': 'true', focusable: 'false', ...attrs }, ...children);

/**
 * Decoration only: the text beside it says the same thing.
 * keen is a list of 'a' and 'b'; a visited place shows the finished plate whatever the keen state.
 */
export function placeMark({ id, keen = [], been = false, colour, size = 56 }) {
  const n = colour ?? placeColour(id);
  const parts = been
    ? finishedParts()
    : [
        s('circle', { class: 'plate', cx: 28, cy: 22, r: 15 }),
        s('circle', { class: 'well', cx: 28, cy: 22, r: 9.5 }),
        keen.includes('a') ? s('g', { class: 'piece piece-a' }, fork('M2.5 7v6a3.5 3.5 0 0 0 7 0V7', 'M6 7v30')) : null,
        keen.includes('b')
          ? s('g', { class: 'piece piece-b' }, s('ellipse', { cx: 50, cy: 13, rx: 3.4, ry: 5.5, fill: 'currentColor' }), s('path', { d: 'M50 18v19' }))
          : null,
      ];
  return markSvg({ class: ['mark', `p${n}`, been && 'mark-been'], width: size, height: (size * 44) / 56 }, parts);
}

/**
 * The finished drawing at 280 x 220. play() brings fork and spoon together,
 * part() sends them back when a save fails, skip() ends at once.
 */
export function finishMark({ id, colour, width = 280 }) {
  const el = placeMark({ id, colour, been: true, size: width });
  el.classList.add('mark-finish');
  const pieces = [
    [el.querySelector('.fork'), -14, -24, '23px 40px'],
    [el.querySelector('.spoon'), 14, 24, '32px 40px'],
  ];
  for (const [node, , , origin] of pieces) node.style.transformOrigin = origin;
  let running = [];
  let end = () => {};

  const move = (reverse, duration, easing) => {
    running.forEach((a) => a.cancel());
    running = pieces.map(([node, x, angle]) => {
      const apart = `translate(${x}px, 0px) rotate(${angle}deg)`;
      const together = 'translate(0px, 0px) rotate(0deg)';
      return node.animate([{ transform: reverse ? together : apart }, { transform: reverse ? apart : together }], {
        duration,
        easing,
        fill: 'both',
      });
    });
    return Promise.all(running.map((a) => a.finished.catch(() => {})));
  };

  return {
    el,
    play() {
      return new Promise((resolve) => {
        let timer;
        let done = false;
        end = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          running.forEach((a) => a.finish());
          resolve();
        };
        if (reducedMotion()) {
          timer = setTimeout(end, 400);
          return;
        }
        move(false, 450, 'cubic-bezier(.5,0,.2,1)').then(() => {
          if (done) return;
          vibrate();
          timer = setTimeout(end, 250);
        });
        // A hidden page may never finish an animation.
        setTimeout(end, 1200);
      });
    },
    skip: () => end(),
    part() {
      end();
      return reducedMotion() ? Promise.resolve() : move(true, 200, 'ease-in');
    },
  };
}

export const RATING_WORDS = ['', 'Bad', 'Not great', 'Fine', 'Really good', 'Loved it'];

const STEP = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

/** New score for a key press, or null if the key is not ours. value may be null. */
export function ratingKey(value, key) {
  if (/^[1-5]$/.test(key)) return Number(key);
  if (key === 'Home') return 1;
  if (key === 'End') return 5;
  const step = STEP[key];
  if (!step) return null;
  if (!value) return step > 0 ? 1 : 5;
  return ((value - 1 + step + 5) % 5) + 1;
}

/** Score under a point given relative to the plate's centre: wedges run clockwise from 12 o'clock. */
export function ratingFromPoint(dx, dy) {
  const degrees = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  return Math.min(5, Math.floor(degrees / 72) + 1);
}

const at = (r, degrees) => {
  const rad = (degrees * Math.PI) / 180;
  return [100 * 1 + r * Math.sin(rad), 100 - r * Math.cos(rad)].map((v) => v.toFixed(2)).join(' ');
};
const wedge = (i) => `M100 100 L${at(97, i * 72)} A97 97 0 0 1 ${at(97, (i + 1) * 72)} Z`;

/** A read-only plate. size 24 sits beside a score in lists and has no numerals. */
export function ratingPlate({ value = 0, colour = 0, size = 24, numerals = size >= 96 }) {
  const stroke = 200 / size; // 1px on screen
  const wide = size >= 96 ? 2 * stroke : 1.5 * stroke;
  const empty = [0, 1, 2, 3, 4].map((i) => s('path', { class: 'wedge-empty', d: wedge(i), 'stroke-width': wide }));
  const filled = [0, 1, 2, 3, 4].map((i) =>
    s('path', { class: ['wedge-full', i < value && 'on'], d: wedge(i), 'stroke-width': wide, style: { '--i': i } }),
  );
  const figures = numerals
    ? [0, 1, 2, 3, 4].map((i) => {
        const [x, y] = at(62, i * 72 + 36).split(' ');
        return s('text', { class: ['wedge-number', i < value && 'on'], x, y, 'font-size': (30 * 200) / size, text: i + 1 });
      })
    : null;
  return s(
    'svg',
    { class: ['rating-plate', `p${colour}`], viewBox: '0 0 200 200', width: size, height: size, 'aria-hidden': 'true', focusable: 'false' },
    empty,
    filled,
    figures,
  );
}

/** "4" beside its 24px plate. */
export const ratingBadge = ({ value, colour }) =>
  h('span', { class: 'rating-badge' }, ratingPlate({ value, colour }), h('span', { class: 'rating-figure', text: String(value) }));

/**
 * The score control: a radio group named "Rating". Tap a wedge, drag round the plate or use keys.
 * Returns { el, value (get/set), focus() }.
 */
export function ratingInput({ value = null, colour = 0, label = 'Rating', onChange }) {
  const name = uid('rating');
  let current = value;
  const plate = ratingPlate({ value: current ?? 0, colour, size: 208 });
  const number = h('span', { class: 'rating-number', 'aria-hidden': 'true' });
  const word = h('span', { class: 'rating-word', 'aria-hidden': 'true' });
  const radios = [1, 2, 3, 4, 5].map((n) =>
    h('input', { type: 'radio', name, value: n, class: 'vh', 'aria-label': `${n}, ${RATING_WORDS[n]}` }),
  );

  const paint = () => {
    for (const list of ['.wedge-full', '.wedge-number']) {
      plate.querySelectorAll(list).forEach((node, i) => node.classList.toggle('on', i < (current ?? 0)));
    }
    radios.forEach((radio, i) => {
      radio.checked = current === i + 1;
      radio.tabIndex = (current ?? 1) === i + 1 ? 0 : -1;
    });
    number.textContent = current ? String(current) : '';
    word.textContent = current ? RATING_WORDS[current] : 'Tap the plate';
    word.classList.toggle('unset', !current);
  };
  const set = (next, notify = true) => {
    if (next === current) return;
    current = next;
    paint();
    if (notify) onChange?.(current);
  };

  const fromEvent = (event) => {
    const box = plate.getBoundingClientRect();
    return ratingFromPoint(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2);
  };
  plate.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    plate.setPointerCapture?.(event.pointerId);
    set(fromEvent(event));
    radios[current - 1].focus({ preventScroll: true, focusVisible: false });
  });
  plate.addEventListener('pointermove', (event) => {
    if (plate.hasPointerCapture?.(event.pointerId)) set(fromEvent(event));
  });
  radios.forEach((radio, i) => radio.addEventListener('change', () => set(i + 1)));

  const el = h(
    'fieldset',
    {
      class: 'rating',
      role: 'radiogroup',
      'aria-label': label,
      onKeydown: (event) => {
        const next = ratingKey(current, event.key);
        if (next === null) return;
        event.preventDefault();
        set(next);
        radios[next - 1].focus({ preventScroll: true });
      },
    },
    h('div', { class: 'rating-dial' }, plate, radios),
    h('div', { class: 'rating-read' }, number, word),
  );
  paint();

  return {
    el,
    get value() {
      return current;
    },
    set value(next) {
      set(next, false);
    },
    focus: () => radios[(current ?? 1) - 1].focus(),
  };
}
