// Settings: who holds the phone, names, sharing, saving from Google Maps, and your data.
import { serialize } from '../core.js';
import { clockTime, formatDate, today } from '../dates.js';
import { focus, h, mount } from '../dom.js';
import { ask, openSheet } from '../sheet.js';
import { toast } from '../toast.js';
import * as P from '../parts.js';
import { KEYS } from '../store.js';
import { copyText, keyed, otherOf, redraw, saveControl, setAddress, shareOrCopy, sheetsClosed } from './form-kit.js';

// The browser offers to install once, often before Settings is opened.
let installer = null;
globalThis.addEventListener?.('beforeinstallprompt', (event) => {
  event.preventDefault();
  installer = event;
});

export const platform = () => {
  const agent = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return 'iphone';
  return /Android/.test(agent) ? 'android' : 'other';
};

/** The other person's link, or the same link for another of your own devices. */
export function sendLink(ctx, person) {
  const url = ctx.store.privateLink(person);
  return shareOrCopy({ url }, 'Link copied');
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// What this phone held before it was connected, if it was ever changed.
export function oldList() {
  try {
    const text = localStorage.getItem(KEYS.db);
    return text && JSON.parse(text).seeded === false ? text : null;
  } catch {
    return null;
  }
}

/** openSettings(ctx, {part}). part: 'phone', 'names', 'link', 'share', 'home' or 'data'. */
export function openSettings(ctx, { part } = {}) {
  const parts = {};
  const holder = (key) => (parts[key] = h('section', { class: 'section', 'data-part': key }));
  const kinds = platform();
  let otherPhone = false; // showing the instructions for the other kind of phone

  // ---- names: built once, so a refresh cannot wipe what is being typed ----
  const stored = () => ctx.db()?.people ?? { a: null, b: null };
  let namesBase = { ...stored() };
  const fields = {
    a: P.field({ label: 'Fork', value: namesBase.a ?? '', maxLength: 20, placeholder: 'Name', icon: 'fork', attrs: { autocomplete: 'off' } }),
    b: P.field({ label: 'Spoon', value: namesBase.b ?? '', maxLength: 20, placeholder: 'Name', icon: 'spoon', attrs: { autocomplete: 'off' } }),
  };
  const typed = () => ['a', 'b'].some((p) => fields[p].value.trim() !== (namesBase[p] ?? ''));
  const saveNames = saveControl(ctx, { label: 'Save names', kind: 'secondary', onClick: () => submitNames() });
  async function submitNames() {
    const [a, b] = [fields.a.value.trim(), fields.b.value.trim()];
    fields.a.setError(a ? null : 'Type both names.');
    fields.b.setError(!b ? 'Type both names.' : a && a.toLocaleLowerCase() === b.toLocaleLowerCase() ? 'Use two different names.' : null);
    if (!a || !b) return focus(fields[a ? 'b' : 'a'].input);
    if (a.toLocaleLowerCase() === b.toLocaleLowerCase()) return focus(fields.b.input);
    const ok = await saveNames.run(() => ctx.act({ type: 'setPeople', a, b }));
    if (!ok) return;
    namesBase = { a, b };
    toast('Names saved');
  }

  function phonePart() {
    const me = ctx.me();
    const choice = P.choiceRow({
      legend: 'This phone',
      hideLegend: true,
      options: [{ value: 'a', label: ctx.name('a'), icon: 'fork' }, { value: 'b', label: ctx.name('b'), icon: 'spoon' }],
      value: me,
      onChange: async (value) => {
        await ctx.store.connect({ me: value });
        if (ctx.state().mode === 'github') setAddress(ctx.store.privateLink(value));
      },
    });
    choice.inputs.forEach((input, i) => keyed(input, `me-${i}`));
    return [h('h3', { class: 'head', text: 'This phone' }), h('p', { text: `This phone is ${ctx.name(me)}'s.` }), choice.el];
  }

  function linkPart() {
    const state = ctx.state();
    if (state.mode !== 'github') {
      return [
        h('h3', { class: 'head', text: 'Share one list' }),
        h('p', { text: 'This list is only on this phone.' }),
        keyed(P.button({ label: 'Connect', icon: 'link', onClick: () => ctx.openConnect() }), 'connect'),
      ];
    }
    const other = otherOf(ctx);
    return [
      h('h3', { class: 'head', text: 'Private link' }),
      h('p', { class: 'link-text', text: `Shared through ${state.repo}` }),
      state.error?.code === 'denied'
        ? h('p', { class: 'field-error', text: `This private link has stopped working. Open the latest link from ${ctx.name(other)}'s phone.` })
        : null,
      h('p', { class: 'quiet small', text: 'Anyone with this link can see and change your list.' }),
      keyed(P.button({ label: `Send ${ctx.name(other)}'s link`, icon: 'share', onClick: () => sendLink(ctx, other) }), 'send'),
      keyed(P.button({ label: 'Copy my link', icon: 'copy', onClick: () => copyText(ctx.store.privateLink(ctx.me()), 'Link copied') }), 'copy'),
      state.error?.code === 'denied' ? keyed(P.button({ label: 'Connect again', onClick: () => ctx.openConnect() }), 'connect') : null,
      keyed(P.button({ label: 'Forget this phone', kind: 'problem', onClick: forget }), 'forget'),
    ];
  }

  async function forget() {
    const answer = await ask({
      title: 'Forget this phone?',
      text: 'This phone will lose the list until you open your private link again.',
      primary: 'Keep it',
      other: 'Forget this phone',
    });
    if (answer !== 'other') return;
    const closed = sheetsClosed();
    sheet.close();
    setAddress(null);
    await closed;
    setAddress(null);
    await ctx.forgetPhone();
  }

  function installPart() {
    if (!installer) return h('p', { text: 'Open the browser menu and tap Add to Home screen.' });
    return keyed(
      P.button({
        label: 'Install',
        icon: 'download',
        onClick: async () => {
          const prompt = installer;
          installer = null;
          await prompt.prompt();
          draw();
        },
      }),
      'install',
    );
  }

  function sharePart() {
    const first = kinds === 'iphone' ? 'iphone' : 'android';
    const block = (kind) =>
      kind === 'iphone'
        ? [h('p', { text: 'In Google Maps tap Share, Copy link, then paste it here under Add.' })]
        : [h('p', { text: 'Install this app, then choose it when you tap Share in Google Maps.' }), installPart()];
    const second = first === 'iphone' ? 'android' : 'iphone';
    return [
      h('h3', { class: 'head', text: 'Save from Google Maps' }),
      block(first),
      otherPhone
        ? [h('p', { class: 'strong', text: second === 'iphone' ? 'On an iPhone' : 'On an Android phone' }), block(second)]
        : keyed(
            P.button({
              label: second === 'iphone' ? 'Using an iPhone?' : 'Using an Android phone?',
              kind: 'plain',
              class: 'button-start',
              onClick: () => {
                otherPhone = true;
                draw();
              },
            }),
            'other-phone',
          ),
    ];
  }

  function dataPart() {
    const state = ctx.state();
    const shared = state.mode === 'github';
    const when = state.lastSync
      ? today(state.lastSync) === today(ctx.now())
        ? clockTime(state.lastSync)
        : formatDate(today(state.lastSync), ctx.now())
      : null;
    const old = shared ? oldList() : null;
    return [
      h('h3', { class: 'head', text: 'Your data' }),
      keyed(P.button({ label: 'Download everything', icon: 'download', onClick: () => download('restaurants.json', serialize(ctx.db())) }), 'download'),
      old ? keyed(P.button({ label: 'Download this phone’s old list', onClick: () => download('restaurants-this-phone.json', old) }), 'download-old') : null,
      when ? h('p', { class: 'quiet small', text: `Last updated ${when}.` }) : null,
      shared ? h('p', { class: 'quiet small', text: 'Every change is saved in your data repo’s history.' }) : null,
    ];
  }

  const phone = holder('phone');
  const names = holder('names');
  mount(
    names,
    h('h3', { class: 'head', text: 'Names' }),
    h('form', { class: 'form', novalidate: true, onSubmit: (event) => { event.preventDefault(); submitNames(); } }, fields.a.el, fields.b.el, saveNames.el),
    h('p', { class: 'quiet small', text: 'Renaming keeps each person’s reviews. Do not swap the two names here.' }),
  );
  const link = holder('link');
  const share = holder('share');
  const home = kinds === 'iphone' ? holder('home') : null;
  if (home) {
    mount(home, h('h3', { class: 'head', text: 'Home Screen' }), h('p', { text: 'Tap Share in Safari, then Add to Home Screen. Do it from this page, so the icon keeps the private link.' }));
  }
  const data = holder('data');
  const root = h('div', { class: 'settings' }, phone, names, link, share, home, data);

  let last;
  function draw() {
    const people = stored();
    if (!typed() && (people.a !== namesBase.a || people.b !== namesBase.b)) {
      namesBase = { ...people };
      fields.a.value = people.a ?? '';
      fields.b.value = people.b ?? '';
    }
    saveNames.paint();
    redraw(phone, ...phonePart());
    redraw(link, ...linkPart().filter(Boolean));
    redraw(share, ...sharePart());
    redraw(data, ...dataPart().filter(Boolean));
  }
  const check = () => {
    const state = ctx.state();
    const next = JSON.stringify([stored(), ctx.me(), state.mode, state.repo, state.error?.code, state.status, state.lastSync?.slice(0, 16)]);
    if (next !== last) {
      last = next;
      draw();
    }
  };
  check();
  const unsubscribe = ctx.store.subscribe(check);

  const sheet = openSheet({ title: 'Settings', content: root, isDirty: typed, onClose: () => unsubscribe() });
  const target = part && parts[part];
  if (target) {
    requestAnimationFrame(() => {
      // The header stays in place, over the top of what scrolls.
      sheet.scroll.scrollTop = target.offsetTop - sheet.scroll.offsetTop - sheet.head.offsetHeight;
      focus(target.querySelector('h3'));
    });
  }
  return sheet;
}
