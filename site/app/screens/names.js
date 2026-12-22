// "Who is at the table?" and "Whose phone is this?", asked the first time they matter.
import { h, mount } from '../dom.js';
import { icon } from '../icons.js';
import { openSheet } from '../sheet.js';
import { button, field, formError, personTile, setWorking } from '../parts.js';
import { freeze } from './form-kit.js';

/** What is wrong with a pair of names, or ''. */
export function namesProblem(a, b) {
  if (!a.trim() || !b.trim()) return 'Type both names.';
  if (a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()) return 'Use two different names.';
  return '';
}

let asking = null;

/** Resolves true once both have names and this phone has a person; false if put aside. */
export function askNames(ctx) {
  const needNames = () => !ctx.db()?.people.a || !ctx.db()?.people.b;
  if (!ctx.db()) return Promise.resolve(false);
  if (!needNames() && ctx.knowsMe()) return Promise.resolve(true);
  asking ??= new Promise((resolve) => {
    let done = false;
    let typed = false;
    const body = h('div', { class: 'stack names-step' });
    const sheet = openSheet({
      title: needNames() ? 'Who is at the table?' : 'Whose phone is this?',
      content: body,
      isDirty: () => typed,
      onClose: () => {
        asking = null;
        resolve(done);
      },
    });

    const finish = () => {
      typed = false;
      done = true;
      sheet.close();
    };

    function whose() {
      typed = false;
      sheet.setTitle('Whose phone is this?');
      const tile = (person) =>
        personTile({
          person,
          name: ctx.name(person),
          onClick: async () => {
            await ctx.store.connect({ me: person });
            ctx.refresh();
            finish();
          },
        });
      mount(body, h('div', { class: 'who' }, tile('a'), tile('b')));
      body.querySelector('button').focus({ preventScroll: true });
    }

    function names() {
      const column = (person, label) => {
        const part = field({ label, value: ctx.db().people[person] ?? '', placeholder: 'Name', maxLength: 20, attrs: { autocomplete: 'off' }, onInput: () => (typed = true) });
        return { part, el: h('div', { class: 'name-col' }, icon(person === 'a' ? 'fork' : 'spoon', { size: 40 }), part.el) };
      };
      const a = column('a', 'Fork');
      const b = column('b', 'Spoon');
      const problem = h('div');
      const save = button({ label: 'Save names', kind: 'primary', type: 'submit' });
      const form = h(
        'form',
        {
          class: 'stack',
          novalidate: true,
          onSubmit: async (event) => {
            event.preventDefault();
            const wrong = namesProblem(a.part.value, b.part.value);
            mount(problem, wrong ? formError(wrong) : null);
            if (wrong) return;
            setWorking(save, true);
            const thaw = freeze(form);
            try {
              await ctx.act({ type: 'setPeople', a: a.part.value.trim(), b: b.part.value.trim() }, { toast: false });
              if (ctx.knowsMe()) finish();
              else whose();
            } catch (error) {
              setWorking(save, false);
              mount(problem, formError(`Not saved. ${error.message}`));
              save.querySelector('.button-label').textContent = 'Try again';
            } finally {
              thaw();
            }
          },
        },
        h('div', { class: 'names' }, a.el, b.el),
        h('p', { class: 'quiet', text: 'The fork or the spoon marks what each of you likes.' }),
        problem,
        save,
      );
      mount(body, form);
      a.part.input.focus({ preventScroll: true });
    }

    if (needNames()) names();
    else whose();
  });
  return asking;
}
