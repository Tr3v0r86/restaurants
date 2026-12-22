import { sliceAtPointer, targetRotation } from './pick.js';

const SVG = 'http://www.w3.org/2000/svg';
const RIM = 167;
const SLICE = 159;
const HUB = 28;
const LABEL_END = SLICE - 10;
const MAX_LABELLED = 24;
export const SPIN_MS = 3500;
const TURNS = 5;

const point = (radius, degrees) => {
  const rad = (degrees * Math.PI) / 180;
  return `${(radius * Math.sin(rad)).toFixed(3)} ${(-radius * Math.cos(rad)).toFixed(3)}`;
};

export function wheelLayout(n) {
  const a = 360 / n;
  const fontSize = n <= 12 ? 14 : 12;
  const labelled = n >= 1 && n <= MAX_LABELLED;
  // Near the hub a slice is narrower than the text, so labels stop where it is tall enough.
  const inner = n > 1 ? Math.max(HUB + 4, fontSize / (2 * Math.sin((a * Math.PI) / 360))) : HUB + 4;
  const slices = Array.from({ length: n }, (_, i) => ({
    // A single slice has identical arc end points and would draw nothing: null means full circle.
    path: n === 1 ? null : `M0 0 L${point(SLICE, i * a)} A${SLICE} ${SLICE} 0 ${a > 180 ? 1 : 0} 1 ${point(SLICE, (i + 1) * a)} Z`,
    color: n % 3 === 1 && i === n - 1 && n > 1 ? 1 : i % 3,
    start: i * a,
    middle: (i + 0.5) * a,
  }));
  return { slices, labelled, ticks: n >= 1 && n <= MAX_LABELLED, fontSize, labelLength: LABEL_END - inner };
}

export function fitLabel(name, measure, max) {
  if (measure(name) <= max) return name;
  const graphemes = Array.from(new Intl.Segmenter().segment(name), (s) => s.segment);
  while (graphemes.length > 1) {
    graphemes.pop();
    const text = `${graphemes.join('').trimEnd()}…`;
    if (measure(text) <= max) return text;
  }
  return '…';
}

function el(tag, attributes = {}, parent) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
}

export function createWheel(svg) {
  const disc = el('g', { class: 'disc' });
  let items = [];
  let slices = [];
  let rotation = 0;

  svg.replaceChildren();
  el('circle', { class: 'ring', r: RIM }, svg);
  svg.append(disc);
  el('circle', { class: 'hub', r: HUB }, svg);
  el('path', { class: 'pointer', d: 'M-9 -170 L9 -170 L0 -144 Z' }, svg);

  const turnTo = (degrees) => {
    rotation = degrees;
    disc.style.transform = `rotate(${degrees}deg)`;
  };

  function draw(next) {
    items = next;
    turnTo(0);
    disc.replaceChildren();
    const layout = wheelLayout(items.length);
    if (!items.length) el('circle', { class: 'vacant', r: SLICE }, disc);

    slices = layout.slices.map((slice, i) => {
      const group = el('g', { class: `slice c${slice.color}` }, disc);
      if (slice.path) el('path', { d: slice.path }, group);
      else el('circle', { r: SLICE }, group);
      if (layout.ticks) {
        el('line', { class: 'tick', y1: -(SLICE + 2), y2: -(SLICE + 5), transform: `rotate(${slice.start})` }, disc);
      }
      if (layout.labelled) {
        const text = el('text', {
          x: LABEL_END,
          'font-size': layout.fontSize,
          transform: `rotate(${slice.middle - 90})`,
        }, group);
        const measure = (value) => {
          text.textContent = value;
          return text.getComputedTextLength();
        };
        text.textContent = fitLabel(items[i].name, measure, layout.labelLength);
      }
      return group;
    });
  }

  /** Animates to slice `index`; `onPass` receives the item under the pointer. Resolves once. */
  function spin(index, { reducedMotion, onPass }) {
    for (const slice of slices) slice.classList.remove('winner');
    const n = items.length;
    const from = rotation;
    const jitter = (Math.random() - 0.5) * 0.7 * (360 / n);
    const to = targetRotation(from, index, n, TURNS, jitter);
    const win = () => {
      turnTo(to);
      slices[index].classList.add('winner');
    };
    if (reducedMotion) {
      win();
      return Promise.resolve();
    }

    const animation = disc.animate(
      [{ transform: `rotate(${from}deg)` }, { transform: `rotate(${to}deg)` }],
      { duration: SPIN_MS, easing: 'cubic-bezier(0.12, 0.7, 0.1, 1)', fill: 'forwards' },
    );

    return new Promise((done) => {
      let finished = false;
      let frame;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        document.removeEventListener('visibilitychange', onHidden);
        win();
        animation.cancel();
        done();
      };
      const onHidden = () => document.visibilityState === 'hidden' && finish();
      const follow = () => {
        const progress = animation.effect.getComputedTiming().progress ?? 0;
        onPass(items[sliceAtPointer(from + (to - from) * progress, n)]);
        frame = requestAnimationFrame(follow);
      };
      const timer = setTimeout(finish, SPIN_MS + 250);
      animation.finished.then(finish, finish);
      document.addEventListener('visibilitychange', onHidden);
      follow();
    });
  }

  return { draw, spin };
}
