// Sheets are <dialog>s: modal over a scrim on phones and tablets, a region of the side panel at 1080 and up.
import { append, focus, h, mount, setText, uid } from './dom.js';
import { icon } from './icons.js';
import { plateClass } from './mark.js';

const WIDE = '(min-width: 1080px)';
const DRAG_CLOSE = 96;
const OUT_MS = 200;

const stack = [];
const listeners = new Set();
let host = null;
let wired = false;
let entry = false; // we have one history entry pushed
let popping = false; // waiting for our own history.back()
let syncQueued = false;

const wide = () => globalThis.matchMedia?.(WIDE).matches ?? false;

/** The element that holds sheets at 1080 and up. Its other children are the panel at rest. */
export function setSheetHost(element) {
  host = element;
}

export const sheetsOpen = () => stack.length;

/** Calls fn(count) whenever a sheet opens or closes; returns a function that stops it. */
export function onSheetsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function syncHistory() {
  syncQueued = false;
  if (popping) return;
  if (stack.length && !entry) {
    history.pushState({ sheet: true }, '');
    entry = true;
  } else if (!stack.length && entry) {
    entry = false;
    popping = true;
    history.back();
  }
}

// Deferred, so closing one sheet and opening the next keeps the same history entry.
function changed() {
  host?.classList.toggle('has-sheet', stack.some((sheet) => sheet.el.parentNode === host));
  for (const fn of listeners) fn(stack.length);
  if (syncQueued) return;
  syncQueued = true;
  queueMicrotask(syncHistory);
}

function wire() {
  if (wired) return;
  wired = true;
  // A sheet moves focus to its close button itself, and the browser rings it even after a tap.
  const root = document.documentElement;
  addEventListener('pointerdown', () => (root.dataset.pointer = 'true'), true);
  addEventListener('keydown', () => delete root.dataset.pointer, true);
  addEventListener('popstate', () => {
    if (popping) {
      popping = false;
      syncHistory();
      return;
    }
    if (!entry) return;
    entry = false;
    stack.at(-1)?.requestClose();
    changed();
  });
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !stack.length || event.defaultPrevented) return;
    event.preventDefault();
    stack.at(-1).requestClose();
  });
  matchMedia(WIDE).addEventListener('change', () => {
    // Each is shown again, oldest first, so a question stays above the form that asked it.
    for (const sheet of stack) sheet.place(true);
    changed();
  });
}

/**
 * openSheet({title, label, plate, content, foot, onClose, isDirty, returnFocus, initialFocus, modal})
 * plate: {id, meta} draws the title on the place's colour.
 */
export function openSheet({
  title = '',
  label,
  plate,
  content,
  foot,
  onClose,
  isDirty,
  returnFocus = document.activeElement,
  initialFocus,
  modal = false,
  closable = true,
  className,
}) {
  wire();
  const titleId = uid('sheet-title');
  const heading = h('h2', { id: titleId, class: plate ? 'sheet-name' : 'sheet-title', text: title, tabindex: '-1' });
  const meta = h('p', { class: 'sheet-meta', hidden: !plate?.meta });
  if (plate?.meta) setText(meta, plate.meta);
  const head = h(
    'header',
    { class: ['sheet-head', plate && `on-plate ${plateClass(plate.id)}`] },
    heading,
    plate ? meta : null,
  );
  const bar = plate ? h('div', { class: ['sheet-bar', 'on-plate', plateClass(plate.id)], 'aria-hidden': 'true' }, h('span', { text: title })) : null;
  const body = h('div', { class: 'sheet-body' });
  append(body, content);
  const footer = h('div', { class: 'sheet-foot', hidden: !foot });
  append(footer, foot);
  const scroll = h('div', { class: 'sheet-scroll' }, head, body);
  const close = closable
    ? h('button', { type: 'button', class: ['icon-button', 'sheet-close', plate && `on-plate ${plateClass(plate.id)}`], 'aria-label': 'Close' }, icon('close'))
    : null;
  const el = h('dialog', { class: ['sheet', plate && 'sheet-plate', className], 'aria-labelledby': title ? titleId : null, 'aria-label': title ? null : label }, bar, scroll, footer, close);
  setHeadSize(heading, title, plate);

  if (bar) scroll.addEventListener('scroll', () => bar.classList.toggle('on', scroll.scrollTop > 120), { passive: true });

  let closed = false;
  let asking = false;
  let moving = false;

  const sheet = {
    el,
    head,
    body,
    scroll,
    setTitle(next) {
      setText(heading, next);
      if (bar) setText(bar.firstChild, next);
      setHeadSize(heading, next, plate);
    },
    setMeta(next) {
      setText(meta, next);
      meta.hidden = !next;
    },
    setContent(...nodes) {
      mount(body, ...nodes);
    },
    setFoot(...nodes) {
      mount(footer, ...nodes);
      footer.hidden = !footer.childNodes.length;
    },
    /** Closes without asking. */
    close(reason = 'done') {
      if (closed) return;
      closed = true;
      stack.splice(stack.indexOf(sheet), 1);
      const finish = () => {
        // Toasts and the live region outlive the sheet, above any sheet still open.
        const above = stack.filter((other) => other.el.matches(':modal')).at(-1)?.el ?? document.body;
        for (const node of el.querySelectorAll(':scope > .toast, :scope > [role="status"]')) above.append(node);
        if (el.open) el.close();
        el.remove();
        host?.classList.toggle('has-sheet', stack.some((other) => other.el.parentNode === host));
        const top = stack.at(-1);
        if (returnFocus?.isConnected && (!top || top.el.contains(returnFocus) || !top.el.matches(':modal'))) focus(returnFocus);
        else if (top) focus(top.el.querySelector('.sheet-close, button, [tabindex]'));
        onClose?.(reason);
      };
      if (el.parentNode === host || document.visibilityState === 'hidden') finish();
      else {
        el.classList.add('closing');
        el.inert = true;
        setTimeout(finish, OUT_MS);
      }
      changed();
    },
    /** Closes, asking first if there is typed text. */
    async requestClose(reason = 'dismiss') {
      if (closed || asking) return;
      if (isDirty?.()) {
        asking = true;
        const answer = await ask({ title: 'Leave without saving?', primary: 'Keep editing', other: 'Leave' });
        asking = false;
        if (answer !== 'other') return;
      }
      sheet.close(reason);
    },
    place(again = false) {
      const inPanel = !modal && host && wide();
      const target = inPanel ? host : document.body;
      if (!again && el.open && el.parentNode === target) return;
      moving = true;
      const held = el.contains(document.activeElement) ? document.activeElement : null;
      if (el.open) el.close();
      target.append(el);
      if (inPanel) el.show();
      else el.showModal();
      if (held) focus(held);
      moving = false;
    },
  };

  close?.addEventListener('click', () => sheet.requestClose('button'));
  el.addEventListener('cancel', (event) => {
    event.preventDefault();
    sheet.requestClose('escape');
  });
  // The browser may close a dialog without asking; treat that as closed.
  el.addEventListener('close', () => {
    if (!el.open && !moving && !closed) sheet.close('browser');
  });
  let downOnScrim = false;
  el.addEventListener('pointerdown', (event) => (downOnScrim = event.target === el));
  el.addEventListener('click', (event) => {
    if (downOnScrim && event.target === el) sheet.requestClose('scrim');
  });
  dragToClose(el, [head, bar], () => sheet.requestClose('drag'));

  stack.push(sheet);
  sheet.place();
  focus(initialFocus ?? close ?? heading);
  changed();
  return sheet;
}

function setHeadSize(heading, title, plate) {
  if (plate) heading.classList.toggle('long', [...title].length > 24);
}

function dragToClose(el, handles, onClose) {
  for (const handle of handles) {
    if (!handle) continue;
    // A finger moving down would otherwise be taken for scrolling, and the drag cancelled.
    let top = 0;
    handle.addEventListener('touchstart', (event) => (top = event.touches[0].clientY), { passive: true });
    handle.addEventListener(
      'touchmove',
      (event) => {
        const atTop = !handle.classList.contains('sheet-head') || el.querySelector('.sheet-scroll').scrollTop <= 0;
        if (atTop && event.cancelable && event.touches[0].clientY > top && matchMedia('(max-width: 719px)').matches) event.preventDefault();
      },
      { passive: false },
    );
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !matchMedia('(max-width: 719px)').matches || event.target.closest('button, input, a')) return;
      const scroll = el.querySelector('.sheet-scroll');
      if (scroll.scrollTop > 0 && handle.classList.contains('sheet-head')) return;
      const from = event.clientY;
      let pulled = 0;
      handle.setPointerCapture(event.pointerId);
      const move = (e) => {
        pulled = Math.max(0, e.clientY - from);
        el.style.transform = pulled ? `translateY(${pulled}px)` : '';
      };
      const up = (e) => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        el.style.transform = '';
        if (e.type === 'pointerup' && pulled >= DRAG_CLOSE) onClose();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }
}

/**
 * A small question over everything. Resolves 'primary', 'other', or null if dismissed.
 * The primary answer is the safe one.
 */
export function ask({ title, text, primary, other, returnFocus }) {
  return new Promise((resolve) => {
    let answer = null;
    const button = (label, kind, value) =>
      h('button', {
        type: 'button',
        class: ['button', kind],
        text: label,
        onClick: () => {
          answer = value;
          sheet.close();
        },
      });
    const first = button(primary, 'primary', 'primary');
    const sheet = openSheet({
      title,
      modal: true,
      className: 'sheet-ask',
      content: [text ? h('p', { text }) : null, h('div', { class: 'stack' }, first, other ? button(other, 'secondary', 'other') : null)],
      initialFocus: first,
      returnFocus: returnFocus ?? document.activeElement,
      onClose: () => resolve(answer),
    });
  });
}
