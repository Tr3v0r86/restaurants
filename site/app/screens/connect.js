// Share one list: a GitHub token, the data repo, and the two names, on one screen.
import { focus, h } from '../dom.js';
import { ask, openSheet } from '../sheet.js';
import * as P from '../parts.js';
import { otherOf, saveControl, setAddress } from './form-kit.js';
import { sendLink } from './settings.js';

export const TOKEN_URL = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'Restaurants',
  description: 'Lets the restaurant list save to its data repo.',
  contents: 'write',
})}`;

/** Which field a refused connect belongs to, and what to say under it. */
export function connectProblem(error) {
  if (error.code === 'bad_input' && /repo/i.test(error.message)) return { field: 'repo', message: error.message };
  if (error.code === 'bad_input') return { field: 'token', message: error.message };
  if (error.code !== 'denied') return null;
  if (/read but not save/.test(error.message)) {
    return { field: 'token', message: 'This token can read the list but not save to it. Set Contents to Read and write.' };
  }
  if (error.status === 401) return { field: 'token', message: 'GitHub does not accept this token.' };
  if (error.status === 404) return { field: 'repo', message: 'This token cannot see that repo.' };
  return { field: 'token', message: 'GitHub does not accept this token, or it cannot see that repo.' };
}

/** openConnect(ctx) */
export function openConnect(ctx) {
  const known = ctx.db()?.people ?? { a: null, b: null };
  const askNames = !known.a || !known.b || !ctx.knowsMe();

  const repo = P.field({
    label: 'Data repo',
    value: ctx.state().repo ?? '',
    placeholder: 'name/restaurants-data',
    attrs: { autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' },
  });
  const token = P.field({
    label: 'Token',
    type: 'password',
    attrs: { autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' },
  });
  const show = P.button({
    label: 'Show',
    kind: 'plain',
    small: true,
    class: 'button-start',
    onClick: () => {
      const hidden = token.input.type === 'password';
      token.input.type = hidden ? 'text' : 'password';
      show.querySelector('.button-label').textContent = hidden ? 'Hide' : 'Show';
    },
  });

  const nameField = (label, value, icon) => P.field({ label, value: value ?? '', maxLength: 20, placeholder: 'Name', icon });
  const names = { a: nameField('Fork', known.a, 'fork'), b: nameField('Spoon', known.b, 'spoon') };
  const who = P.choiceRow({
    legend: 'Whose phone is this?',
    options: [{ value: 'a', label: 'Fork', icon: 'fork' }, { value: 'b', label: 'Spoon', icon: 'spoon' }],
    value: ctx.me(),
  });
  if (askNames) {
    for (const [i, person] of ['a', 'b'].entries()) {
      const label = who.el.querySelectorAll('.choice span')[i];
      const paint = () => (label.textContent = names[person].value.trim() || (person === 'a' ? 'Fork' : 'Spoon'));
      names[person].input.addEventListener('input', paint);
      paint();
    }
  }

  const connect = saveControl(ctx, { label: 'Connect', working: 'Checking', onClick: () => submit() });
  const steps = h(
    'ol',
    { class: 'steps' },
    h(
      'li',
      null,
      h('p', { class: 'strong', text: 'Make a GitHub token.' }),
      h('p', { text: 'It opens only your list, nothing else.' }),
      P.button({ label: 'Open GitHub', icon: 'link', href: TOKEN_URL }),
      h(
        'ul',
        { class: 'token-steps' },
        h('li', { text: 'Repository access: “Only select repositories”, then choose your data repo.' }),
        h('li', { text: 'Permissions: Contents, “Read and write”.' }),
        h('li', { text: 'Copy the token.' }),
      ),
    ),
    h('li', null, h('p', { class: 'strong', text: 'Fill these in.' }), repo.el, token.el, show),
    askNames
      ? h('li', null, h('p', { class: 'strong', text: 'Who is at the table?' }), h('div', { class: 'names' }, names.a.el, names.b.el), who.el)
      : null,
  );
  const form = h(
    'form',
    { class: 'form', novalidate: true, onSubmit: (event) => { event.preventDefault(); if (!connect.button.disabled) submit(); } },
    steps,
    connect.el,
  );

  let connected = false;
  const release = ctx.store.hold();
  const unsubscribe = ctx.store.subscribe(() => connect.paint());
  const sheet = openSheet({
    title: 'Share one list',
    content: form,
    isDirty: () => !connected && !!token.value,
    onClose: () => {
      release();
      unsubscribe();
    },
  });

  function checkNames() {
    if (!askNames) return true;
    const [a, b] = [names.a.value.trim(), names.b.value.trim()];
    const same = a && a.toLocaleLowerCase() === b.toLocaleLowerCase();
    names.a.setError(a ? null : 'Type both names.');
    names.b.setError(!b ? 'Type both names.' : same ? 'Use two different names.' : null);
    if (a && b && !same) return true;
    focus(names[a ? 'b' : 'a'].input, { preventScroll: false });
    return false;
  }

  async function submit() {
    repo.setError(repo.value.trim() ? null : 'Type the data repo, as owner/name.');
    token.setError(token.value.trim() ? null : 'Paste the token.');
    if (!repo.value.trim()) return focus(repo.input, { preventScroll: false });
    if (!token.value.trim()) return focus(token.input, { preventScroll: false });
    if (!checkNames()) return;
    const me = askNames ? who.value : ctx.me();
    let result;
    let refused = null;
    await connect.run(async () => {
      try {
        result = await ctx.store.connect({ repo: repo.value, token: token.value, me });
      } catch (error) {
        refused = connectProblem(error);
        if (!refused) throw error;
      }
    });
    if (refused) {
      const field = refused.field === 'repo' ? repo : token;
      field.setError(refused.message);
      return focus(field.input, { preventScroll: false });
    }
    if (!result) return;
    connected = true;
    setAddress(ctx.store.privateLink(me));

    const ok = await connect.run(async () => {
      if (result.canImport) {
        const answer = await ask({ title: 'Use the list on this phone?', primary: 'Yes, use it', other: 'No, use the shared one' });
        if (answer === 'primary') await ctx.act({ type: 'importLocal' });
      }
      const people = ctx.db().people;
      if (askNames && (!people.a || !people.b)) {
        await ctx.act({ type: 'setPeople', a: people.a ?? names.a.value.trim(), b: people.b ?? names.b.value.trim() });
      }
    });
    if (ok) finished();
  }

  function finished() {
    const other = otherOf(ctx);
    const name = ctx.name(other);
    const send = P.button({ label: 'Send the link', kind: 'primary', icon: 'share', onClick: () => sendLink(ctx, other) });
    sheet.setTitle(`${name} can join now`);
    sheet.setContent(
      h('p', { text: `Send ${name} this private link. Anyone who has it can see and change your list.` }),
      h('div', { class: 'stack' }, send, P.button({ label: 'Done', kind: 'plain', onClick: () => sheet.close() })),
    );
    sheet.scroll.scrollTop = 0;
    focus(send);
  }

  return sheet;
}
