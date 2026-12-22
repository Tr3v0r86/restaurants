// What the sheets and forms of these screens share: keeping them live, saving, and sharing.
import { announce, focus, h, mount, uid } from '../dom.js';
import { onSheetsChange, sheetsOpen } from '../sheet.js';
import { toast } from '../toast.js';
import * as P from '../parts.js';
import { mergeEdit } from './wording.js';

export const otherOf = (ctx) => (ctx.me() === 'b' ? 'a' : 'b');

export const isOffline = (ctx) => ctx.state().status === 'offline';

export const OFFLINE_REASON = 'You are offline. Your text is safe here.';

/** What to tell the user about a save that did not happen. */
export function saveProblem(error) {
  if (error.unconfirmed || error.code === 'bad_input') return error.message;
  if (error.code === 'offline') return 'Not saved. You are offline.';
  return `Not saved. ${error.message}`;
}

/**
 * Freezes parts of a form while it saves: what is typed then would be dropped when the sheet closes.
 * Returns a function that thaws them and gives the focus back.
 */
export function freeze(...nodes) {
  const held = document.activeElement;
  const parts = nodes.filter(Boolean);
  for (const node of parts) node.inert = true;
  return () => {
    for (const node of parts) node.inert = false;
    // Only a focus the freeze itself dropped: not one that has moved to another sheet.
    const dropped = [document.body, held?.closest('dialog')].includes(document.activeElement);
    if (dropped && parts.some((node) => node.contains(held))) focus(held);
  };
}

/**
 * A primary button with its error line above and its offline reason below.
 * run(fn) shows "Saving" with the sheet frozen, resolves true when fn succeeded, and otherwise leaves the
 * form as it is.
 */
export function saveControl(ctx, { label, onClick, working = 'Saving', kind = 'primary' }) {
  const button = P.button({ label, kind, onClick });
  const text = button.querySelector('.button-label');
  const problem = h('div', { class: 'save-problem' });
  const reason = h('p', { class: 'reason', id: uid('reason'), text: OFFLINE_REASON, hidden: true });
  const el = h('div', { class: 'with-reason' }, problem, button, reason);
  let busy = false;
  let blocked = false;
  const paint = () => {
    const off = isOffline(ctx);
    reason.hidden = !off;
    button.disabled = off || blocked;
    if (off) button.setAttribute('aria-describedby', reason.id);
    else button.removeAttribute('aria-describedby');
  };
  paint();
  return {
    el,
    button,
    paint,
    get busy() {
      return busy;
    },
    setLabel(next) {
      label = next;
      if (!busy) text.textContent = next;
    },
    /** Disables the button for a reason of the form's own, such as an empty box. */
    block(on) {
      blocked = !!on;
      paint();
    },
    clear: () => mount(problem),
    async run(fn, progress = working) {
      if (busy) return false;
      busy = true;
      mount(problem);
      text.textContent = label;
      P.setWorking(button, true, progress);
      const sheet = button.closest('dialog');
      const thaw = freeze(sheet?.querySelector('.sheet-body'), sheet?.querySelector('.sheet-foot'));
      try {
        await fn();
        return true;
      } catch (error) {
        P.setWorking(button, false);
        text.textContent = 'Try again';
        mount(problem, P.formError(saveProblem(error)));
        return false;
      } finally {
        busy = false;
        P.setWorking(button, false);
        paint();
        thaw();
      }
    },
  };
}

/**
 * Keeps a sheet's fixed foot above the on-screen keyboard, which phones lay over the page.
 * Returns a function that stops it.
 */
export function aboveKeyboard(sheet) {
  const view = globalThis.visualViewport;
  if (!view) return () => {};
  const fit = () => {
    const under = view.scale > 1.01 ? 0 : Math.round(innerHeight - view.height - view.offsetTop);
    const up = under > 80; // less is a toolbar sliding, not a keyboard
    sheet.el.style.marginBottom = up ? `${under}px` : '';
    sheet.el.style.maxHeight = up ? `${Math.round(view.height) - 8}px` : '';
    if (up && sheet.body.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
  };
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', fit);
  fit();
  return () => {
    view.removeEventListener('resize', fit);
    view.removeEventListener('scroll', fit);
  };
}

/** Runs a one-tap action; a failure is said in a toast, since there is no form to hold it. */
export async function tap(ctx, action, options) {
  try {
    return await ctx.act(action, options);
  } catch (error) {
    toast(saveProblem(error));
    return null;
  }
}

/**
 * "<name> changed this while you were editing", then Yours or theirs for each field both changed.
 * rows: [{key, label, mine, theirs}] as text. keepTheirs() is the set of keys to leave as saved.
 */
export function conflictChoices(who, rows) {
  const theirs = new Set();
  const owner = who === 'Looked up' ? 'Looked up' : `${who}'s`;
  const groups = rows.map((row) =>
    P.choiceRow({
      legend: row.label,
      options: [
        { value: 'mine', label: `Yours: ${row.mine || 'empty'}` },
        { value: 'theirs', label: `${owner}: ${row.theirs || 'empty'}` },
      ],
      value: 'mine',
      onChange: (value) => (value === 'theirs' ? theirs.add(row.key) : theirs.delete(row.key)),
    }).el,
  );
  const line = who === 'Looked up' ? 'This was looked up while you were editing.' : `${who} changed this while you were editing.`;
  const el = h('div', { class: 'conflict', tabindex: '-1' }, P.formError(line), groups);
  return { el, keepTheirs: () => theirs };
}

/**
 * A refused edit (DESIGN 14.8). base: what the form opened with; mine: what it holds now; theirs: what is
 * saved now. adopt(key, value) puts their value into a field I left alone, or chose to leave as theirs
 * last time (kept). Returns null when nothing is left to choose, else the choice to show, as
 * conflictChoices. Either way theirs is the form's new base.
 */
export function conflictChoice(who, { labels, base, mine, theirs, kept = new Set(), say, adopt }) {
  const now = { ...mine };
  for (const key of Object.keys(mine)) {
    if (!kept.has(key) && JSON.stringify(mine[key]) !== JSON.stringify(base[key])) continue;
    now[key] = base[key];
    if (JSON.stringify(theirs[key]) !== JSON.stringify(mine[key])) adopt(key, theirs[key]);
  }
  const { clashes } = mergeEdit(base, now, theirs);
  if (!clashes.length) return null;
  return conflictChoices(who, clashes.map((key) => ({ key, label: labels[key], mine: say(key, mine[key]), theirs: say(key, theirs[key]) })));
}

/**
 * For buttons that save without a form: once(node, fn) ignores every tap until the first has settled,
 * also on a button drawn again meanwhile.
 */
export function oneAtATime() {
  let busy = false;
  return async (node, fn) => {
    if (busy) return undefined;
    busy = true;
    node?.setAttribute('aria-disabled', 'true');
    try {
      return await fn();
    } finally {
      busy = false;
      node?.removeAttribute('aria-disabled');
    }
  };
}

/** Draws into `root` again, keeping the focus on the control with the same data-key. */
export function redraw(root, ...children) {
  const key = root.contains(document.activeElement) ? document.activeElement.closest('[data-key]')?.dataset.key : null;
  mount(root, ...children);
  if (key) focus(root.querySelector(`[data-key="${CSS.escape(key)}"]`));
}

export const keyed = (node, key) => {
  node.dataset.key = key;
  return node;
};

/**
 * Calls draw() now, and again when what signature() returns changes: on a store change, or once a
 * minute as plans fall due. Returns a function that stops it.
 */
export function live(ctx, signature, draw) {
  let last;
  const check = () => {
    const next = JSON.stringify(signature());
    if (next === last) return;
    last = next;
    draw();
  };
  check();
  const off = ctx.store.subscribe(check);
  const timer = setInterval(check, 60_000);
  return () => {
    off();
    clearInterval(timer);
  };
}

export async function copyText(text, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
    announce(done);
    return true;
  } catch {
    toast('This browser will not copy. Try another browser.');
    return false;
  }
}

/** The phone's share sheet, or a copy where there is none. data: {text} or {url}. */
export async function shareOrCopy(data, done) {
  if (navigator.share) {
    try {
      await navigator.share(data);
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  await copyText(data.url ?? data.text, done);
}

// ---- the address ----

let address; // the hash the address should keep, once we have set one

function apply() {
  if (address === undefined || location.hash === address) return;
  history.replaceState(history.state, '', `${location.pathname}${location.search}${address}`);
}

// Going back over a sheet's history entry would bring the old address with it.
globalThis.addEventListener?.('popstate', () => {
  apply();
  if (!sheetsOpen()) address = undefined;
});

/** Keeps the private link (or nothing) in the address, now and after the open sheets have closed. */
export function setAddress(link) {
  address = link ? new URL(link).hash : '';
  apply();
  if (!sheetsOpen()) address = undefined;
}

/** Resolves once no sheet is open and the history entry they used is gone. */
export function sheetsClosed() {
  return new Promise((resolve) => {
    let done = false;
    let stop = () => {};
    const finish = () => {
      if (done) return;
      done = true;
      stop();
      removeEventListener('popstate', finish);
      resolve();
    };
    const wait = () => {
      addEventListener('popstate', finish);
      setTimeout(finish, 600);
    };
    if (!sheetsOpen()) return wait();
    stop = onSheetsChange((count) => count || wait());
  });
}
