// The chips row under the top bar, and the Filter sheet. Both edit the same per-phone filters.
import { h, mount } from '../dom.js';
import { openSheet } from '../sheet.js';
import { button, chip, chipGroup, chipRow, choiceRow } from '../parts.js';
import { baht, countOf, filterChips, inUse, isFiltered, leftOut, matching, PRICE_HINTS, sheetCount } from '../filters.js';

const toggle = (prefs, key, value) => (on) => prefs.setFilters({ [key]: on ? value : null });

/** first: chips placed before Filter. search: show the search text as a chip. */
export function filterChipRow(ctx, { first = [], search = false } = {}) {
  const { prefs } = ctx;
  const f = prefs.filters;
  // What is set from elsewhere comes straight after Filter, where it can be seen without scrolling.
  const on = [
    prefs.fromShortlist.length ? chip({ label: 'From the shortlist', solid: true, icon: 'close', onClick: () => (prefs.fromShortlist = []) }) : null,
    ...filterChips(f, ctx.name, { search }).map((c) =>
      chip({ label: c.label, solid: true, onClick: () => (c.key === 'q' ? prefs.setFilters(c.clear) : ctx.openFilters()) }),
    ),
  ].filter(Boolean);
  const clear = isFiltered(f) ? chip({ label: 'Clear', onClick: () => prefs.clearFilters() }) : null;
  const row = chipRow([
    ...first,
    chip({ label: 'Filter', icon: 'filter', count: sheetCount(f) || undefined, onClick: () => ctx.openFilters() }),
    ...on,
    on.length ? clear : null,
    chip({ label: 'Both keen', pressed: f.keen === 'both', onToggle: toggle(prefs, 'keen', 'both') }),
    chip({ label: 'New to us', pressed: f.been === 'new', onToggle: toggle(prefs, 'been', 'new') }),
    chip({ label: 'Been before', pressed: f.been === 'been', onToggle: toggle(prefs, 'been', 'been') }),
    // With only those three on, Clear waits at the end, so a tap on one does not move it away.
    on.length ? null : clear,
  ]);
  row.dataset.on = JSON.stringify(on.map((node) => node.textContent));
  return row;
}

/** Everything the row draws from, so it is rebuilt only when it would look different. */
export const chipsKey = (ctx) => JSON.stringify([ctx.prefs.filters, ctx.prefs.fromShortlist.length, ctx.name('a'), ctx.name('b')]);

const GROUPS = [
  { key: 'areas', legend: 'Area', pick: (p) => p.area, what: 'area' },
  { key: 'cuisines', legend: 'Cuisine', pick: (p) => p.cuisines, what: 'cuisine' },
  { key: 'prices', legend: 'Price each', pick: (p) => p.price, what: 'price' },
  { key: 'occasions', legend: 'Occasion', pick: (p) => p.occasions, what: 'occasion' },
];
const ORDER_LABELS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'name', label: 'By name' },
  { value: 'keen', label: 'Both keen first' },
];

export function openFilters(ctx) {
  const { prefs } = ctx;
  const places = () => (ctx.db()?.places ?? []).filter((p) => !p.removedAt);
  const body = h('div', { class: 'stack filter-groups' });
  const show = button({ label: 'Show places', kind: 'primary', onClick: () => sheet.close() });
  const clear = button({ label: 'Clear all', kind: 'plain', onClick: () => prefs.clearFilters() });
  let built = '';
  let groups = [];

  function options(group, chosen) {
    if (group.key === 'prices') {
      if (!places().some((p) => p.price) && !chosen.length) return [];
      return [1, 2, 3, 4].map((value) => ({ value, label: baht(value), hint: PRICE_HINTS[value] }));
    }
    const found = inUse(places(), group.pick).map(({ value, count }) => ({ value, label: value, count }));
    // A chosen value stays listed, so it can be taken off again.
    for (const value of chosen) if (!found.some((o) => o.value === value)) found.push({ value, label: value, count: 0 });
    return found;
  }

  function build() {
    const f = prefs.filters;
    const names = [ctx.name('a'), ctx.name('b')];
    const lists = GROUPS.map((g) => options(g, f[g.key]));
    const key = JSON.stringify([names, lists]);
    if (key === built) return;
    built = key;
    const keen = chipGroup({
      legend: 'Who is keen',
      options: [{ value: 'both', label: 'Both' }, { value: 'a', label: names[0] }, { value: 'b', label: names[1] }],
      value: f.keen,
      onChange: (value) => prefs.setFilters({ keen: value }),
    });
    const been = chipGroup({
      legend: 'Been',
      options: [{ value: 'new', label: 'New to us' }, { value: 'been', label: 'Been before' }],
      value: f.been,
      onChange: (value) => prefs.setFilters({ been: value }),
    });
    groups = [{ key: 'keen', part: keen }, { key: 'been', part: been }];
    GROUPS.forEach((g, i) => {
      if (!lists[i].length) return;
      const part = chipGroup({ legend: g.legend, multiple: true, options: lists[i], value: f[g.key], onChange: (value) => prefs.setFilters({ [g.key]: value }) });
      groups.push({ ...g, part });
    });
    const order = choiceRow({ legend: 'Order of the list', options: ORDER_LABELS, value: prefs.order, onChange: (value) => (prefs.order = value) });
    mount(body, groups.map((g) => g.part.el), order.el);
  }

  function update() {
    if (!ctx.db()) return;
    build();
    const f = prefs.filters;
    for (const g of groups) {
      g.part.value = f[g.key];
      if (g.what) g.part.setNote(leftOut(places(), f[g.key], g.pick, g.what));
    }
    const n = matching(ctx.db(), f).length;
    show.querySelector('.button-label').textContent = n ? `Show ${countOf(n)}` : 'Nothing matches';
    show.disabled = !n;
  }

  let stop = () => {};
  const sheet = openSheet({ title: 'Filter', content: body, foot: [clear, show], onClose: () => stop() });
  update();
  stop = ctx.watch(update);
  return sheet;
}
