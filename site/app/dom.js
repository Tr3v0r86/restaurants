// Element helpers. Text only ever goes in through textContent or text nodes.

const SVG_NS = 'http://www.w3.org/2000/svg';
const PROPS = new Set(['value', 'checked', 'disabled', 'hidden', 'readOnly', 'selected', 'indeterminate']);
const THAI = /[\u0E00-\u0E7F]/;

export const isThai = (text) => THAI.test(String(text ?? ''));

/** Sets text and marks Thai, so tone marks get the taller line. */
export function setText(node, text) {
  node.textContent = text ?? '';
  if (isThai(text)) node.setAttribute('lang', 'th');
  else node.removeAttribute('lang');
  return node;
}

function build(node, attrs, children) {
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.setAttribute('class', Array.isArray(value) ? value.filter(Boolean).join(' ') : value);
    else if (key === 'text') setText(node, value);
    else if (/^on[A-Z]/.test(key)) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'style' && typeof value === 'object') {
      for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v);
    } else if (PROPS.has(key)) node[key] = value;
    else if (value === false && !key.startsWith('aria-')) continue;
    else node.setAttribute(key, value === true && !key.startsWith('aria-') ? '' : String(value));
  }
  append(node, ...children);
  return node;
}

/** Appends strings and nodes, skipping null, undefined and false. Arrays are flattened. */
export function append(node, ...children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.append(document.createTextNode(String(child)));
      if (isThai(child)) node.setAttribute('lang', 'th');
    } else node.append(child);
  }
  return node;
}

export const h = (tag, attrs, ...children) => build(document.createElement(tag), attrs, children);
export const s = (tag, attrs, ...children) => build(document.createElementNS(SVG_NS, tag), attrs, children);

export function mount(parent, ...children) {
  parent.replaceChildren();
  return append(parent, ...children);
}

let ids = 0;
export const uid = (prefix = 'id') => `${prefix}-${++ids}`;

export const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function vibrate() {
  if (reducedMotion()) return;
  // Chrome refuses, with a console warning, before the first tap.
  if (globalThis.navigator?.userActivation && !navigator.userActivation.hasBeenActive) return;
  navigator.vibrate?.(12);
}

/** Focuses a node, making it focusable first if it is not. */
export function focus(node, { preventScroll = true } = {}) {
  if (!node) return false;
  if (!node.matches('a[href],button,input,select,textarea,[tabindex]')) node.setAttribute('tabindex', '-1');
  node.focus({ preventScroll });
  return document.activeElement === node;
}

let live;
let liveTimer;
/** Says `message` to screen readers. Works while a modal sheet is open. */
export function announce(message) {
  const host = [...document.querySelectorAll('dialog')].filter((d) => d.matches(':modal')).at(-1) ?? document.body;
  if (!live) live = h('p', { class: 'vh', role: 'status' });
  if (live.parentNode !== host) host.append(live);
  live.textContent = '';
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => setText(live, message), 50);
}
