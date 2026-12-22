// Edit place: every detail of one place, and the choice to make when the other phone got there first.
import { foldName, livePlaces, PENDING_NAME } from '../core.js';
import { focus, h, mount } from '../dom.js';
import { openSheet } from '../sheet.js';
import * as P from '../parts.js';
import { conflictChoices, otherOf, saveControl } from './form-kit.js';
import { CUISINES, mergeEdit, OCCASIONS, PRICES } from './wording.js';

const LABELS = {
  name: 'Name', area: 'Area', cuisines: 'Cuisine', price: 'Price each', occasions: 'Occasion', address: 'Address',
  phone: 'Phone', bookingUrl: 'Booking link', url: 'Maps link', note: 'Note',
};
const WEB_LINK = /^https?:\/\/\S+$/i;

// What the form holds for a record. A typed place's search link is ours, not something to edit.
const values = (place) => ({
  name: place.name === PENDING_NAME ? '' : place.name,
  area: place.area,
  cuisines: place.cuisines,
  price: place.price,
  occasions: place.occasions,
  address: place.address,
  phone: place.phone,
  bookingUrl: place.bookingUrl,
  url: place.source === 'typed' ? null : place.url,
  note: place.note,
});

const shown = (key, value) => {
  if (Array.isArray(value)) return value.join(', ');
  if (key === 'price') return value ? '฿'.repeat(value) : '';
  return value ?? '';
};

/** Extra values the list does not know are kept as chips of their own. */
export const withExtras = (list, chosen) => [...list, ...chosen.filter((v) => !list.includes(v))];

/** Matches stored tags to the listed spelling, so "date night" shows on "Date night". */
export const listed = (list, chosen) => chosen.map((v) => list.find((x) => foldName(x) === foldName(v)) ?? v);

/** openPlaceEdit(ctx, {id, focus}) */
export function openPlaceEdit(ctx, args) {
  const id = typeof args === 'string' ? args : args?.id ?? args?.placeId;
  const place = ctx.db().places.find((p) => p.id === id);
  if (!place) return null;
  let record = place; // the version the form is based on
  let base = values(place);
  base = { ...base, cuisines: listed(CUISINES, base.cuisines), occasions: listed(OCCASIONS, base.occasions) };

  const text = (key, extra) => P.field({ label: LABELS[key], optional: key !== 'name', value: base[key] ?? '', ...extra });
  const fields = {
    name: text('name', { maxLength: 120 }),
    area: text('area', { maxLength: 60 }),
    address: text('address', { multiline: true, maxLength: 300 }),
    phone: text('phone', { type: 'tel', maxLength: 40 }),
    bookingUrl: text('bookingUrl', { type: 'url', attrs: { inputmode: 'url', autocapitalize: 'off' } }),
    url: text('url', { type: 'url', attrs: { inputmode: 'url', autocapitalize: 'off' } }),
    note: text('note', { multiline: true, maxLength: 1000 }),
  };
  const chips = {
    cuisines: P.chipGroup({ legend: 'Cuisine', multiple: true, options: withExtras(CUISINES, base.cuisines), value: base.cuisines }),
    price: P.chipGroup({ legend: 'Price each', options: PRICES.map(([value, label, hint]) => ({ value, label, hint })), value: base.price }),
    occasions: P.chipGroup({ legend: 'Occasion', multiple: true, options: withExtras(OCCASIONS, base.occasions), value: base.occasions }),
  };

  const mine = () => {
    const out = {};
    for (const key of Object.keys(LABELS)) {
      out[key] = chips[key] ? chips[key].value : fields[key].value.trim() || null;
    }
    out.name ??= '';
    // Chips come back in the order tapped; the same choice in another order is not a change.
    for (const key of ['cuisines', 'occasions']) {
      if (out[key].length === base[key].length && out[key].every((v) => base[key].includes(v))) out[key] = base[key];
    }
    return out;
  };

  const top = h('div', { class: 'edit-conflict' });
  let clash = null;
  const save = saveControl(ctx, { label: 'Save', onClick: () => submit() });

  const form = h(
    'form',
    { class: 'form', novalidate: true, onSubmit: (event) => { event.preventDefault(); if (!save.button.disabled) submit(); } },
    top,
    fields.name.el,
    fields.area.el,
    chips.cuisines.el,
    chips.price.el,
    chips.occasions.el,
    fields.address.el,
    fields.phone.el,
    fields.bookingUrl.el,
    fields.url.el,
    fields.note.el,
    save.el,
  );

  const release = ctx.store.hold();
  const unsubscribe = ctx.store.subscribe(() => save.paint());
  const sheet = openSheet({
    title: 'Edit place',
    content: form,
    isDirty: () => JSON.stringify(mine()) !== JSON.stringify(base),
    initialFocus: args?.focus === 'name' ? fields.name.input : undefined,
    onClose: () => {
      release();
      unsubscribe();
    },
  });

  // A growing box can only measure itself once it is on screen.
  for (const field of [fields.address, fields.note]) field.value = field.value;

  function check(now) {
    for (const field of Object.values(fields)) field.setError(null);
    const errors = [];
    const fail = (key, message) => {
      fields[key].setError(message);
      errors.push(key);
    };
    if (!now.name && record.name !== PENDING_NAME) fail('name', 'A place needs a name.');
    else if (now.name && foldName(now.name) !== foldName(base.name)) {
      const twin = livePlaces(ctx.db()).find((p) => p.id !== id && foldName(p.name) === foldName(now.name));
      if (twin) fail('name', `You already have a place called ${twin.name}.`);
    }
    for (const key of ['bookingUrl', 'url']) {
      if (now[key] && !WEB_LINK.test(now[key])) fail(key, 'That does not look like a web link.');
    }
    if (errors.length) focus(fields[errors[0]].input, { preventScroll: false });
    return !errors.length;
  }

  async function submit() {
    const now = mine();
    if (!check(now)) return;
    const theirsKept = clash?.keepTheirs() ?? new Set();
    const { changes } = mergeEdit(base, now, base);
    for (const key of theirsKept) delete changes[key];
    if (changes.name === '') delete changes.name;
    if (!Object.keys(changes).length) return sheet.close();
    let refused = null;
    const saved = await save.run(async () => {
      try {
        await ctx.act({ type: 'editPlace', id, rev: record.rev, changes });
      } catch (error) {
        if (error.code !== 'conflict' || !error.current) throw error;
        refused = error.current;
      }
    });
    if (refused) return resolve(refused, now);
    if (saved) sheet.close();
  }

  function resolve(current, now) {
    const theirs = values(current);
    theirs.cuisines = listed(CUISINES, theirs.cuisines);
    theirs.occasions = listed(OCCASIONS, theirs.occasions);
    const { clashes } = mergeEdit(base, now, theirs);
    // Fields I left alone take their new value, so saving again does not undo them.
    for (const key of Object.keys(LABELS)) {
      if (JSON.stringify(now[key]) !== JSON.stringify(base[key])) continue;
      if (chips[key]) chips[key].value = theirs[key];
      else fields[key].value = theirs[key] ?? '';
    }
    const lookedUp = record.lookup && !current.lookup;
    record = current;
    base = theirs;
    if (!clashes.length) {
      clash = null;
      return submit(); // they changed other things: nothing to choose
    }
    clash = conflictChoices(
      lookedUp ? 'Looked up' : ctx.name(otherOf(ctx)),
      clashes.map((key) => ({ key, label: LABELS[key], mine: shown(key, now[key]), theirs: shown(key, theirs[key]) })),
    );
    mount(top, clash.el);
    save.setLabel('Save this version');
    sheet.scroll.scrollTop = 0;
    focus(clash.el);
  }

  return sheet;
}
