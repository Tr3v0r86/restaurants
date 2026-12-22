// Shared parts. Each returns an element (or {el, ...}); data goes in as text only.
import { focus, h, isThai, mount, reducedMotion, setText, uid } from './dom.js';
import { icon } from './icons.js';
import { placeMark, plateClass } from './mark.js';
import { setSheetHost } from './sheet.js';

// ---- buttons ----

const SAFE_HREF = /^(https?:|tel:|blob:|data:text\/calendar)/i;

/** kind: 'primary' | 'secondary' | 'plain' | 'problem'. With href it is a link that opens outside the app. */
export function button({ label, kind = 'secondary', icon: name, small, href, onClick, disabled, type = 'button', download, class: extra }) {
  const content = [name ? icon(name, { size: small ? 20 : 22 }) : null, h('span', { class: 'button-label', text: label })];
  const cls = ['button', kind, small && 'small', extra];
  if (href !== undefined) {
    const safe = SAFE_HREF.test(href ?? '');
    const external = /^https?:/i.test(href ?? '');
    return h(
      'a',
      {
        class: cls,
        href: safe ? href : null,
        download,
        target: external ? '_blank' : null,
        rel: external ? 'noopener noreferrer' : null,
        onClick,
      },
      content,
    );
  }
  return h(
    'button',
    {
      type,
      class: cls,
      disabled,
      onClick: onClick
        ? (event) => {
            if (event.currentTarget.getAttribute('aria-disabled') !== 'true') onClick(event);
          }
        : null,
    },
    content,
  );
}

/** A disabled button with its reason written underneath. */
export function withReason(node, reason) {
  const id = uid('reason');
  node.setAttribute('aria-describedby', id);
  return h('div', { class: 'with-reason' }, node, h('p', { class: 'reason', id, text: reason }));
}

/** Busy icon and "Saving", same width. setWorking(btn, false) puts it back. */
export function setWorking(node, working, label = 'Saving') {
  if (working) {
    if (node.kept) return;
    node.style.minWidth = `${node.offsetWidth}px`;
    node.kept = [...node.childNodes];
    node.setAttribute('aria-disabled', 'true');
    mount(node, icon('busy', { size: 22, class: 'turning' }), h('span', { class: 'button-label', text: label }));
  } else if (node.kept) {
    mount(node, ...node.kept);
    node.kept = null;
    node.style.minWidth = '';
    node.removeAttribute('aria-disabled');
  }
}

export const iconButton = ({ icon: name, label, onClick, class: extra, size = 24 }) =>
  h('button', { type: 'button', class: ['icon-button', extra], 'aria-label': label, onClick }, icon(name, { size }));

/** Buttons side by side that stack when the text grows. */
export const buttonRow = (...buttons) => h('div', { class: 'button-row' }, ...buttons);

// ---- chips and choices ----

/** A filter chip. With onToggle it keeps its own pressed state; with onClick it is a plain chip. */
export function chip({ label, pressed, icon: name, count, solid, onToggle, onClick }) {
  const toggles = !!onToggle;
  const text = h('span', { text: count ? `${label}, ${count}` : label });
  const tick = icon('check', { size: 20, class: 'chip-check' });
  const node = h(
    'button',
    {
      type: 'button',
      class: ['chip', solid && 'solid'],
      'aria-pressed': toggles || pressed !== undefined ? String(!!pressed) : null,
      onClick: () => {
        if (!toggles) return onClick?.();
        const next = node.getAttribute('aria-pressed') !== 'true';
        node.setAttribute('aria-pressed', String(next));
        onToggle(next);
      },
    },
    name ? icon(name, { size: 20 }) : null,
    tick,
    text,
  );
  return node;
}

/** The scrolling row under the top bar. */
export const chipRow = (chips, { label = 'Filters' } = {}) => h('div', { class: 'chip-row', role: 'group', 'aria-label': label }, chips);

/**
 * A heading over wrapping chips, for sheets. options: [{value, label, hint, count}] or strings.
 * value is an array when multiple, otherwise a value or null; a chosen single chip can be tapped off.
 */
export function chipGroup({ legend, options, value, multiple = false, onChange, note }) {
  let current = multiple ? [...(value ?? [])] : (value ?? null);
  const list = options.map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) }));
  const has = (v) => (multiple ? current.includes(v) : current === v);
  const buttons = list.map((o) =>
    h(
      'button',
      {
        type: 'button',
        class: ['chip', o.hint && 'hinted'],
        onClick: () => {
          if (multiple) current = has(o.value) ? current.filter((v) => v !== o.value) : [...current, o.value];
          else current = has(o.value) ? null : o.value;
          paint();
          onChange?.(multiple ? [...current] : current);
        },
      },
      h('span', { text: o.count !== undefined ? `${o.label}, ${o.count}` : o.label }),
      o.hint ? h('span', { class: 'chip-hint', text: o.hint }) : null,
    ),
  );
  const paint = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(has(list[i].value))));
  paint();
  const noteNode = h('p', { class: 'quiet small', text: note ?? '', hidden: !note });
  const id = uid('group');
  const el = h('div', { class: 'chip-group', role: 'group', 'aria-labelledby': id }, h('h3', { class: 'head', id, text: legend }), h('div', { class: 'chips' }, buttons), noteNode);
  return {
    el,
    get value() {
      return multiple ? [...current] : current;
    },
    set value(next) {
      current = multiple ? [...(next ?? [])] : (next ?? null);
      paint();
    },
    setNote(text) {
      setText(noteNode, text);
      noteNode.hidden = !text;
    },
  };
}

/**
 * Radios or checkboxes shown as buttons. options: [{value, label, icon}] or strings.
 * clearable lets the chosen radio be tapped off.
 */
export function choiceRow({ legend, hideLegend = false, options, value, multiple = false, clearable = false, onChange }) {
  const name = uid('choice');
  const list = options.map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) }));
  let current = multiple ? [...(value ?? [])] : (value ?? null);
  const inputs = list.map((o) =>
    h('input', {
      type: multiple ? 'checkbox' : 'radio',
      name,
      class: 'vh',
      checked: multiple ? current.includes(o.value) : current === o.value,
    }),
  );
  inputs.forEach((input, i) => {
    const { value: own } = list[i];
    // A radio only reports "click" when it is tapped again, so clearable groups listen for that.
    input.addEventListener(clearable && !multiple ? 'click' : 'change', () => {
      if (multiple) current = list.filter((_, j) => inputs[j].checked).map((o) => o.value);
      else if (clearable && current === own) {
        input.checked = false;
        current = null;
      } else current = own;
      onChange?.(multiple ? [...current] : current);
    });
  });
  const el = h(
    'fieldset',
    { class: ['choices', multiple && 'multiple'] },
    h('legend', { class: hideLegend ? 'vh' : 'label', text: legend }),
    h(
      'div',
      { class: 'choice-list' },
      list.map((o, i) =>
        h(
          'label',
          { class: 'choice' },
          inputs[i],
          multiple ? icon('check', { size: 20, class: 'choice-check' }) : null,
          o.icon ? icon(o.icon, { size: 20 }) : null,
          h('span', { text: o.label }),
        ),
      ),
    ),
  );
  return {
    el,
    inputs,
    get value() {
      return multiple ? [...current] : current;
    },
    set value(next) {
      current = multiple ? [...(next ?? [])] : (next ?? null);
      inputs.forEach((input, i) => {
        input.checked = multiple ? current.includes(list[i].value) : current === list[i].value;
      });
    },
  };
}

// ---- fields ----

/** Label above, box, error below. Returns {el, input, value, setError(text)}. */
export function field({
  label,
  hideLabel = false,
  optional = false,
  value = '',
  placeholder,
  type = 'text',
  multiline = false,
  rows,
  maxLength,
  prefix,
  icon: name,
  clearable = false,
  attrs,
  onInput,
}) {
  const id = uid('field');
  const errorId = `${id}-error`;
  const input = h(multiline ? 'textarea' : 'input', {
    id,
    class: 'input',
    type: multiline ? null : type,
    rows: multiline ? (rows ?? 1) : null,
    maxlength: maxLength,
    placeholder,
    ...attrs,
  });
  input.value = value ?? '';
  const errorText = h('span');
  const error = h('p', { class: 'field-error', id: errorId, hidden: true }, icon('warning', { size: 20 }), errorText);
  const clear = clearable
    ? iconButton({
        icon: 'close',
        label: 'Clear',
        size: 20,
        class: 'field-clear',
        onClick: () => {
          input.value = '';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        },
      })
    : null;
  const sync = () => {
    if (clear) clear.hidden = !input.value;
    if (isThai(input.value)) input.lang = 'th';
    else input.removeAttribute('lang');
    // A one-row textarea grows with what is typed.
    if (multiline && !rows && input.isConnected) {
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight + 3}px`;
    }
  };
  input.addEventListener('input', () => {
    sync();
    onInput?.(input.value);
  });
  sync();
  const el = h(
    'div',
    { class: 'field' },
    h('label', { class: hideLabel ? 'vh' : 'label', for: id, text: optional ? `${label} (optional)` : label }),
    h(
      'div',
      { class: ['field-box', multiline && 'multiline', !multiline && !rows && 'single'] },
      name ? icon(name, { size: 20, class: 'field-icon' }) : null,
      prefix ? h('span', { class: 'field-prefix', 'aria-hidden': 'true', text: prefix }) : null,
      input,
      clear,
    ),
    error,
  );
  return {
    el,
    input,
    get value() {
      return input.value;
    },
    set value(next) {
      input.value = next ?? '';
      sync();
    },
    setError(text) {
      setText(errorText, text ?? '');
      error.hidden = !text;
      el.classList.toggle('invalid', !!text);
      input.setAttribute('aria-invalid', String(!!text));
      if (text) input.setAttribute('aria-describedby', errorId);
      else input.removeAttribute('aria-describedby');
    },
  };
}

export function checkbox({ label, checked = false, onChange }) {
  const input = h('input', { type: 'checkbox', class: 'check', checked, onChange: (e) => onChange?.(e.target.checked) });
  return { el: h('label', { class: 'check-line' }, input, h('span', { text: label })), input };
}

/** The line above a Save button when saving failed. */
export const formError = (text) => h('p', { class: 'form-error', role: 'alert' }, icon('warning', { size: 20 }), h('span', { text }));

// ---- rows ----

function rowText(place, meta, status, pending) {
  const name = h('span', { class: ['row-name', pending && 'pending'], text: pending ? 'Looking up the name' : place.name });
  const metaNode = h('span', { class: 'row-meta' });
  const statusNode = h('span', { class: 'row-status' });
  const set = (node, text) => {
    setText(node, text ?? '');
    node.hidden = !text;
  };
  set(metaNode, meta);
  set(statusNode, status);
  return { el: h('span', { class: 'row-text' }, name, metaNode, statusNode), name, metaNode, statusNode, set };
}

/**
 * placeRow({place, meta, status, keen, been, me, onOpen, onKeen(next), action, pending})
 * onKeen adds this phone's keen button; action puts another control there instead.
 * The element has .update({name, meta, status, keen, been}).
 */
export function placeRow({ place, meta, status, keen = [], been = false, me = 'a', onOpen, onKeen, action, pending = false }) {
  const state = { keen, been };
  const mine = me === 'b' ? 'spoon' : 'fork';
  const text = rowText(place, meta, status, pending);
  const markSlot = h('span', { class: 'row-mark' }, placeMark({ id: place.id, ...state }));
  const main = h(onOpen ? 'button' : 'div', { type: onOpen ? 'button' : null, class: 'row-main', onClick: onOpen ? () => onOpen(place) : null }, markSlot, text.el);
  const keenLabel = (name) => `Keen on ${name}`;
  let tapped = -Infinity; // when the keen button last did something
  const keenButton = onKeen
    ? h(
        'button',
        {
          type: 'button',
          class: 'keen-button',
          'aria-pressed': String(state.keen.includes(me)),
          'aria-label': keenLabel(place.name),
          onClick: (event) => {
            // A double tap must not put the mark on and straight off again.
            if (event.timeStamp - tapped < 500) return;
            tapped = event.timeStamp;
            const next = !state.keen.includes(me);
            row.update({ keen: next ? [...state.keen, me] : state.keen.filter((p) => p !== me) });
            onKeen(next, place);
          },
        },
        icon(mine, { size: 24 }),
      )
    : null;
  const row = h('li', { class: ['row', `row-${me}`], 'data-id': place.id }, main, keenButton, action);
  row.update = (changes) => {
    if (changes.name !== undefined) {
      place = { ...place, name: changes.name };
      setText(text.name, changes.name);
      text.name.classList.remove('pending');
      keenButton?.setAttribute('aria-label', keenLabel(changes.name));
    }
    if ('meta' in changes) text.set(text.metaNode, changes.meta);
    if ('status' in changes) text.set(text.statusNode, changes.status);
    if (changes.keen || changes.been !== undefined) {
      const added = (changes.keen ?? []).filter((p) => !state.keen.includes(p));
      Object.assign(state, { keen: changes.keen ?? state.keen, been: changes.been ?? state.been });
      const mark = placeMark({ id: place.id, ...state });
      for (const person of added) mark.querySelector(`.piece-${person}`)?.classList.add('lay');
      mount(markSlot, mark);
      keenButton?.setAttribute('aria-pressed', String(state.keen.includes(me)));
    }
  };
  return row;
}

/** A row that is one big checkbox. .input is the box. */
export function checkRow({ place, meta, status, keen = [], been = false, checked = false, disabled = false, onChange }) {
  const text = rowText(place, meta, status);
  const input = h('input', { type: 'checkbox', class: 'check', checked, disabled, onChange: (e) => onChange?.(e.target.checked, place) });
  const row = h(
    'li',
    { class: ['row', 'row-check', disabled && 'off'], 'data-id': place.id },
    h('label', { class: 'row-main' }, h('span', { class: 'row-mark' }, placeMark({ id: place.id, keen, been })), text.el, h('span', { class: 'row-box' }, input)),
  );
  row.input = input;
  return row;
}

export const rowList = (rows, { label } = {}) => h('ul', { class: 'rows', 'aria-label': label }, rows);

// ---- banners ----

export function banner({ icon: name = 'warning', text, action }) {
  return h(
    'div',
    { class: 'banner', role: 'status' },
    icon(name, { size: 20 }),
    h('p', { text }),
    action ? h('button', { type: 'button', class: 'button plain small', text: action.label, onClick: action.onClick }) : null,
  );
}

export const offlineBanner = () => banner({ icon: 'offline', text: 'Offline. You can read and spin, but not save.' });
/** when: "18:42" or "Sun 20 Dec". */
export const staleBanner = ({ when, onRetry }) =>
  banner({ icon: 'warning', text: `Could not refresh. This list is from ${when}.`, action: { label: 'Try again', onClick: onRetry } });
export const deadKeyBanner = ({ other, onHow }) =>
  banner({ icon: 'lock', text: `This private link has stopped working. Open the latest link from ${other}'s phone.`, action: { label: 'How', onClick: onHow } });

// ---- bars ----

/** One letter each, two when the first letters match. */
export function initials(a, b) {
  const take = (name, n) => Array.from(new Intl.Segmenter().segment(name ?? ''), (g) => g.segment).slice(0, n).join('');
  const same = take(a, 1).toLocaleUpperCase() === take(b, 1).toLocaleUpperCase();
  return [take(a, same ? 2 : 1), take(b, same ? 2 : 1)];
}

/** Opens Settings. .update({a, b, me}) */
export function peopleButton({ a, b, me, onClick }) {
  const state = { a: a || 'Fork', b: b || 'Spoon', me };
  const node = h('button', { type: 'button', class: 'people', onClick });
  node.update = (changes = {}) => {
    Object.assign(state, changes, { a: changes.a || state.a, b: changes.b || state.b });
    const [first, second] = initials(state.a, state.b);
    const side = (person, name, letters) =>
      h('span', { class: ['person', state.me === person && 'me'] }, icon(name, { size: 20 }), h('span', { text: letters }));
    mount(node, side('a', 'fork', first), side('b', 'spoon', second));
    const mine = state.me === 'a' ? state.a : state.me === 'b' ? state.b : null;
    node.setAttribute('aria-label', mine ? `Settings. This phone is ${mine}'s.` : 'Settings');
  };
  node.update();
  return node;
}

/** 52px bar: a tab title, or `left` in its place; the people button at right. */
export function topBar({ title, left, people }) {
  return h('header', { class: 'top-bar' }, left ?? h('h1', { class: 'title', text: title }), h('span', { class: 'spacer' }), people);
}

/** "9 places on the wheel" with a down arrow. .update(text) */
export function wheelCount({ text, onClick }) {
  const label = h('span', { text });
  const node = h('button', { type: 'button', class: 'wheel-count', onClick }, label, icon('down', { size: 20 }));
  node.update = (next) => setText(label, next);
  return node;
}

const TABS = [
  ['tonight', 'Tonight', 'wheel'],
  ['places', 'Places', 'places'],
  ['add', 'Add', 'add'],
  ['plans', 'Plans', 'calendar'],
  ['been', 'Been', 'been'],
];

/** Bottom bar, a left rail from 720. .setCurrent(id), .setDot(id, on, spoken) */
export function tabBar({ current = 'tonight', onSelect, onAdd, people }) {
  const buttons = new Map(
    TABS.map(([id, label, name]) => [
      id,
      h(
        'button',
        { type: 'button', class: ['tab', id === 'add' && 'tab-add'], onClick: () => (id === 'add' ? onAdd?.() : onSelect?.(id)) },
        h('span', { class: 'tab-icon' }, icon(name, { size: 24 })),
        h('span', { class: 'tab-label', text: label }),
      ),
    ]),
  );
  const nav = h('nav', { class: 'tabs', 'aria-label': 'Sections' }, [...buttons.values()], people ? h('div', { class: 'rail-people' }, people) : null);
  nav.setCurrent = (next) => {
    for (const [id, node] of buttons) {
      if (id === next) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    }
  };
  nav.setDot = (id, on, spoken) => {
    const node = buttons.get(id);
    node.classList.toggle('dotted', !!on);
    const label = TABS.find((t) => t[0] === id)[1];
    if (on && spoken) node.setAttribute('aria-label', `${label}, ${spoken}`);
    else node.removeAttribute('aria-label');
  };
  nav.setCurrent(current);
  return nav;
}

/**
 * The page frame: {el, main, panel, panelRest}. Screens go in main; panelRest is what the
 * side panel shows at 1080 and up when no sheet is open. Registers the panel for sheets.
 */
export function appShell({ tabs }) {
  const main = h('main', { class: 'main' });
  const panelRest = h('div', { class: 'panel-rest' });
  const panel = h('aside', { class: 'panel', 'aria-label': 'Details' }, panelRest);
  setSheetHost(panel);
  return { el: h('div', { class: 'app' }, tabs, main, panel), main, panel, panelRest };
}

// ---- blocks ----

export function emptyState({ mark, title, text, actions }) {
  return h(
    'div',
    { class: 'empty-state' },
    mark,
    title ? h('h2', { class: 'title', text: title }) : null,
    text ? h('p', { text }) : null,
    actions ? h('div', { class: 'stack' }, actions) : null,
  );
}

/** A section inside a sheet, with its heading. */
export const section = (title, ...children) => h('section', { class: 'section' }, title ? h('h3', { class: 'head', text: title }) : null, ...children);

/** Who is keen: two halves, fork left. Yours is a button. */
export function keenHalves({ a, b, me, keen = [], onToggle }) {
  const half = (person, name, cutlery) => {
    const on = keen.includes(person);
    if (person === me) {
      return h(
        'button',
        { type: 'button', class: ['button', on ? 'primary' : 'secondary', 'keen-half'], 'aria-pressed': String(on), onClick: () => onToggle?.(!on) },
        icon(cutlery, { size: 20 }),
        h('span', { text: on ? `${name} is keen` : "I'm keen" }),
      );
    }
    return h('p', { class: 'keen-half' }, icon(cutlery, { size: 20 }), h('span', { text: on ? `${name} is keen` : `${name}, not yet` }));
  };
  return h('div', { class: 'keen-halves' }, half('a', a || 'Fork', 'fork'), half('b', b || 'Spoon', 'spoon'));
}

/** rows: [{label, value, onClick}]. Lines without a value are left out. */
export function statList(rows) {
  return h(
    'dl',
    { class: 'stats' },
    rows
      .filter((r) => r.value !== null && r.value !== undefined && r.value !== '')
      .map((r) =>
        h(
          'div',
          null,
          h('dt', { text: r.label }),
          h('dd', null, r.onClick ? h('button', { type: 'button', class: 'stat-link', text: String(r.value), onClick: r.onClick }) : h('span', { text: String(r.value) })),
        ),
      ),
  );
}

/** A tall button for "Whose phone is this?". */
export const personTile = ({ person, name, onClick }) =>
  h('button', { type: 'button', class: 'person-tile', onClick }, icon(person === 'b' ? 'spoon' : 'fork', { size: 40 }), h('span', { text: name }));

// ---- winner ----

/**
 * The winner screen over `host`.
 * openWinner({place, meta, keenLine, lines, primary, pair, plain, people, onClose, pointerY, host, returnFocus}) -> {el, close()}
 */
export function openWinner({ place, meta, keenLine, lines = [], primary, pair = [], plain, people, onClose, pointerY, host = document.body, returnFocus, animate = true }) {
  let closed = false;
  const name = h('h2', { class: 'winner-name', text: place.name, tabindex: '-1' });
  const el = h(
    'section',
    { class: ['winner', 'on-plate', plateClass(place.id), animate && 'flood'], 'aria-label': `The pick: ${place.name}` },
    h('div', { class: 'winner-top' }, iconButton({ icon: 'close', label: 'Close', onClick: () => api.requestClose() }), people),
    h(
      'div',
      { class: 'winner-body' },
      name,
      meta ? h('p', { class: 'winner-meta', text: meta }) : null,
      keenLine ? h('p', { class: 'winner-keen', text: keenLine }) : null,
      lines.map((text) => h('p', { text })),
    ),
    h('div', { class: 'winner-actions' }, primary, pair.length ? buttonRow(...pair) : null, plain),
  );
  // What the winner lies over cannot be reached by Tab or a screen reader; the tab bar still can.
  let covered = [];
  const onKey = (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) api.requestClose();
  };
  const api = {
    el,
    /** ms: 200 when "Not tonight" closes the flood. */
    close(ms = 0) {
      if (closed) return;
      closed = true;
      removeEventListener('keydown', onKey);
      for (const node of covered) node.inert = false;
      const end = () => {
        el.remove();
        if (returnFocus?.isConnected) focus(returnFocus);
      };
      if (ms && !reducedMotion()) {
        el.classList.add('leaving');
        setTimeout(end, ms);
      } else end();
    },
    requestClose() {
      api.close(200);
      onClose?.();
    },
  };
  covered = [...host.children].filter((node) => !node.inert && !node.matches('.tabs, .panel, .app, .toast, .winner'));
  for (const node of covered) node.inert = true;
  host.append(el);
  const actions = el.querySelector('.winner-actions');
  el.classList.toggle('loose', actions.offsetHeight > el.clientHeight * 0.6);
  const top = el.getBoundingClientRect().top;
  if (pointerY !== undefined) el.style.setProperty('--pointer-y', `${Math.round(pointerY - top)}px`);
  addEventListener('keydown', onKey);
  focus(name);
  return api;
}

