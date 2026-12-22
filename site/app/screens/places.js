// The list: search, the same filters as the wheel, and a row per place.
import { h, mount } from '../dom.js';
import { placeMark } from '../mark.js';
import { toast } from '../toast.js';
import { button, emptyState, field, peopleButton, placeRow, topBar } from '../parts.js';
import { hasName, isFiltered, matching, placeMeta, placeStatus, sortPlaces } from '../filters.js';
import { chipsKey, filterChipRow } from './filter-sheet.js';
import { openPlaceEdit } from './place-edit.js';

export function createPlaces(ctx) {
  const { prefs } = ctx;
  const people = peopleButton({ onClick: () => ctx.openSettings({}) });
  const search = field({
    label: 'Search places',
    hideLabel: true,
    placeholder: 'Search places',
    type: 'search',
    icon: 'search',
    clearable: true,
    attrs: { autocomplete: 'off', enterkeyhint: 'search' },
    onInput: (q) => prefs.setFilters({ q }),
  });
  const chips = h('div', { class: 'sticky' });
  const count = h('div', { class: 'count-line' });
  const list = h('ul', { class: 'rows', 'aria-label': 'Places' });
  const none = h('div');
  const note = h('p', { class: 'list-note' }, 'This list is only on this phone.', button({ label: 'Share it with someone', kind: 'plain', small: true, onClick: () => ctx.openConnect() }));
  const el = h('div', { class: 'view view-places' }, topBar({ title: 'Places', people }), h('div', { class: 'places-tools' }, h('div', { class: 'search' }, search.el), chips), count, list, none, note);

  const rows = new Map(); // id -> {row, kind, seen}
  let drawn = {};
  const changed = (part, value) => {
    const key = JSON.stringify(value);
    if (drawn[part] === key) return false;
    drawn[part] = key;
    return true;
  };

  async function keen(id, next) {
    try {
      if (await ctx.askNames()) await ctx.act({ type: 'setKeen', id, keen: next });
    } catch (error) {
      toast(`Not saved. ${error.message}`);
    }
    // Whatever happened, show what is saved.
    const entry = rows.get(id);
    if (entry) entry.seen = null;
    update();
  }

  function row(db, place) {
    const pending = !hasName(place) && place.lookup === 'pending';
    const data = {
      name: place.name,
      meta: pending ? 'Added just now' : placeMeta(place),
      status: placeStatus(db, place, { now: ctx.now(), name: ctx.name, me: ctx.me() }),
      keen: [...place.keen],
      been: db.visits.some((v) => v.placeId === place.id && !v.removedAt),
    };
    if (pending) data.status = '';
    const kind = `${ctx.me()} ${pending} ${place.lookup === 'failed'}`;
    const seen = JSON.stringify(data);
    let entry = rows.get(place.id);
    if (!entry || entry.kind !== kind) {
      const failed = place.lookup === 'failed';
      entry = {
        kind,
        seen,
        row: placeRow({
          place: { ...place },
          ...data,
          me: ctx.me(),
          pending,
          onOpen: () => ctx.openPlace(place.id),
          onKeen: failed || pending ? undefined : (next) => keen(place.id, next),
          action: failed ? button({ label: 'Name it', small: true, onClick: () => openPlaceEdit(ctx, { id: place.id, focus: 'name' }) }) : undefined,
        }),
      };
      rows.set(place.id, entry);
    } else if (entry.seen !== seen) {
      entry.seen = seen;
      const { name, ...rest } = data;
      entry.row.update(pending ? rest : { name, ...rest });
    }
    return entry.row;
  }

  function update() {
    const db = ctx.db();
    if (!db) return;
    people.update({ a: ctx.name('a'), b: ctx.name('b'), me: ctx.me() });
    const filters = prefs.filters;
    if (document.activeElement !== search.input && search.value !== filters.q) search.value = filters.q;
    else if (!filters.q && search.value.trim()) search.value = '';
    if (changed('chips', chipsKey(ctx))) {
      const old = chips.firstChild;
      const scrolled = old?.scrollLeft ?? 0;
      const held = old?.contains(document.activeElement) ? [...old.children].indexOf(document.activeElement) : -1;
      mount(chips, filterChipRow(ctx));
      // Back to the start when what is on has changed, so it is in view.
      chips.firstChild.scrollLeft = old?.dataset.on === chips.firstChild.dataset.on ? scrolled : 0;
      if (held >= 0) chips.firstChild.children[held]?.focus({ preventScroll: true });
    }
    const all = db.places.filter((p) => !p.removedAt);
    const found = sortPlaces(matching(db, filters), prefs.order);
    const filtered = isFiltered(filters);

    if (changed('count', [filtered && all.length > 0, found.length, all.length])) {
      mount(count, h('span', { text: `${found.length} of ${all.length} ${all.length === 1 ? 'place' : 'places'}`, role: 'status' }), button({ label: 'Clear', kind: 'plain', small: true, onClick: () => prefs.clearFilters() }));
      count.hidden = !filtered || !all.length;
    }

    const nodes = found.map((p) => row(db, p));
    if (nodes.length !== list.children.length || nodes.some((n, i) => list.children[i] !== n)) {
      const held = list.contains(document.activeElement) ? document.activeElement : null;
      list.replaceChildren(...nodes);
      if (held?.isConnected) held.focus({ preventScroll: true });
    }
    list.hidden = !nodes.length;

    const state = !all.length ? 'empty' : !found.length ? 'nomatch' : '';
    if (changed('none', [state, filters.q])) {
      if (state === 'empty') {
        mount(
          none,
          emptyState({
            mark: placeMark({ id: 'none', colour: 0, size: 112 }),
            title: 'No places yet',
            text: 'Paste a Google Maps link or just type a name.',
            actions: button({ label: 'Add places', kind: 'primary', onClick: () => ctx.openAdd({}) }),
          }),
        );
      } else if (state === 'nomatch') {
        const q = filters.q.trim();
        mount(
          none,
          emptyState({
            title: q ? `Nothing called “${q}”` : 'Nothing matches',
            text: q ? null : 'No place fits all of these filters.',
            actions: [
              q ? button({ label: `Add “${q}” as a new place`, kind: 'primary', onClick: () => ctx.openAdd({ text: q }) }) : null,
              button({ label: 'Clear filters', onClick: () => prefs.clearFilters() }),
            ],
          }),
        );
      } else mount(none);
    }
    note.hidden = ctx.state().mode !== 'local' || !all.length;
  }

  return {
    el,
    update,
    focusSearch: () => search.input.focus(),
  };
}
