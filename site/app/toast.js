// One message at a time, with at most one button.
import { h } from './dom.js';

let current = null;

export function hideToast() {
  current?.close();
}

/** toast('Removed Sorellina', {action: {label: 'Undo', onClick}, duration}) -> {el, close} */
export function toast(message, { action, duration = 6000 } = {}) {
  hideToast();
  // A modal dialog is above everything, so the toast has to live inside it.
  const host = [...document.querySelectorAll('dialog.sheet')].filter((d) => d.matches(':modal') && !d.classList.contains('closing')).at(-1) ?? document.body;
  let timer;
  let left = duration;
  let since = 0;
  const holds = new Set();

  const api = {
    el: null,
    close() {
      clearTimeout(timer);
      el.remove();
      if (current === api) current = null;
    },
  };
  const run = () => {
    since = Date.now();
    clearTimeout(timer);
    timer = setTimeout(api.close, left);
  };
  const hold = (why) => {
    if (!holds.size) {
      clearTimeout(timer);
      left = Math.max(2000, left - (Date.now() - since));
    }
    holds.add(why);
  };
  const release = (why) => {
    holds.delete(why);
    if (!holds.size) run();
  };

  const button = action
    ? h('button', {
        type: 'button',
        class: 'toast-action',
        text: action.label,
        onClick: () => {
          api.close();
          action.onClick?.();
        },
      })
    : null;
  // The status region is there before its text, so the text is read out.
  const text = h('p', { class: 'toast-text', role: 'status' });
  const el = h(
    'div',
    {
      class: 'toast',
      onPointerenter: () => hold('pointer'),
      onPointerleave: () => release('pointer'),
      onPointerdown: () => hold('touch'),
      onPointerup: () => release('touch'),
      onPointercancel: () => release('touch'),
      onFocusin: () => hold('focus'),
      onFocusout: () => release('focus'),
    },
    text,
    button,
  );
  api.el = el;
  host.append(el);
  setTimeout(() => {
    text.textContent = message;
    if (/[\u0E00-\u0E7F]/.test(message)) text.lang = 'th';
    // The room Tonight leaves it, also for one that moves out of a closing sheet.
    if (el.isConnected) document.documentElement.style.setProperty('--toast-room', `${el.offsetHeight + 12}px`);
  }, 30);
  current = api;
  run();
  return api;
}
