// A link was opened and is refused: ask for a new one, or carry on with a list on this phone.
import { h } from '../dom.js';
import { placeMark } from '../mark.js';
import { button, field, setWorking } from '../parts.js';
import { parseLink } from '../store.js';
import { freeze } from './form-kit.js';

export const WRONG_LINK = 'That link does not open this list. Check that you copied all of it.';

/** The private link inside whatever was pasted, or null. */
export function linkIn(text) {
  const at = String(text ?? '').indexOf('#');
  return at < 0 ? null : parseLink(String(text).slice(at).trim().split(/\s/)[0]);
}

/** open(link) -> Promise, throwing if refused. local() carries on without a link. */
export function createRefused({ open, local }) {
  const paste = field({ label: 'Or paste a new link here', attrs: { autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', inputmode: 'url' } });
  const primary = button({ label: 'Open the list', kind: 'primary', type: 'submit' });
  const form = h(
    'form',
    {
      class: 'stack locked-form',
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        const link = linkIn(paste.value);
        if (!link) return paste.setError(WRONG_LINK);
        paste.setError('');
        setWorking(primary, true, 'Checking');
        const thaw = freeze(paste.el, primary); // "Use this phone only" stays in reach
        try {
          await open(link);
        } catch (error) {
          paste.setError(error.code === 'offline' ? 'You are offline, so the link cannot be checked yet.' : error.code === 'busy' ? error.message : WRONG_LINK);
        } finally {
          setWorking(primary, false);
          thaw();
        }
      },
    },
    paste.el,
    primary,
    button({ label: 'Use this phone only', kind: 'plain', onClick: local }),
  );
  return h(
    'main',
    { class: 'locked' },
    placeMark({ id: 'refused', colour: 0, keen: ['a', 'b'], size: 112 }),
    h('h1', { class: 'title', text: 'This link has stopped working', tabindex: '-1' }),
    h('p', { text: 'Ask for a new private link, or carry on with a list kept only on this phone.' }),
    form,
  );
}
