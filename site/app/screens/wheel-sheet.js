// "On the wheel": what the spin holds, with a tick per place. A sheet on phones, the resting side panel on wide screens.
import { h, mount } from '../dom.js';
import { openSheet } from '../sheet.js';
import { button, buttonRow, checkRow, rowList } from '../parts.js';
import { isFiltered, placeMeta, placeStatus, wheelSet } from '../filters.js';

export function wheelList(ctx) {
  const { prefs } = ctx;
  const line = h('p', { class: 'quiet' });
  const all = button({ label: 'Select all', onClick: () => tick(true) });
  const none = button({ label: 'Select none', onClick: () => tick(false) });
  const rows = h('div', { class: 'flush' });
  const hidden = h('p', { class: 'list-note' });
  const over = button({ label: 'Start over', kind: 'plain', onClick: () => prefs.startOver() });
  const el = h('div', { class: 'wheel-list' }, line, buttonRow(all, none), rows, hidden, over);
  let built = '';
  let hiddenBuilt = null;

  function tick(on) {
    const ids = wheelSet(ctx.db(), prefs).listed.map((p) => p.id);
    if (on) prefs.setNotTonight(ids, false);
    prefs.setTicked(ids, on);
  }

  function update() {
    const db = ctx.db();
    if (!db) return;
    const set = wheelSet(db, prefs);
    const on = new Set(set.on.map((p) => p.id));
    const skipped = new Set(set.out.map((p) => p.id));
    const n = set.listed.length;
    const lead = set.shortlist
      ? `${n} from the shortlist`
      : isFiltered(prefs.filters)
        ? `${n} ${n === 1 ? 'matches' : 'match'} your filters`
        : `${n} ${n === 1 ? 'place' : 'places'}`;
    line.textContent = `${lead}, ${set.on.length} ${set.on.length === 1 ? 'is' : 'are'} on the wheel. Only on this phone.`;

    const info = set.listed.map((p) => ({
      place: p,
      meta: placeMeta(p),
      status: skipped.has(p.id) ? 'Not tonight' : placeStatus(db, p, { now: ctx.now(), name: ctx.name, me: ctx.me() }),
      keen: p.keen,
      been: db.visits.some((v) => v.placeId === p.id && !v.removedAt),
      checked: on.has(p.id),
    }));
    const key = JSON.stringify(info.map((i) => [i.place.id, i.place.name, i.meta, i.status, i.keen, i.been, i.checked]));
    if (key !== built) {
      built = key;
      const held = el.contains(document.activeElement) ? document.activeElement.closest('[data-id]')?.dataset.id : null;
      mount(
        rows,
        rowList(
          info.map((i) =>
            checkRow({
              ...i,
              onChange: (checked) => {
                if (checked) prefs.setNotTonight(i.place.id, false);
                prefs.setTicked(i.place.id, checked);
              },
            }),
          ),
          { label: 'Places on the wheel' },
        ),
      );
      if (held) rows.querySelector(`[data-id="${CSS.escape(held)}"] input`)?.focus({ preventScroll: true });
    }
    if (hiddenBuilt !== set.hidden) {
      hiddenBuilt = set.hidden;
      mount(
        hidden,
        set.hidden ? `${set.hidden} more ${set.hidden === 1 ? 'is' : 'are'} hidden by filters.` : null,
        set.hidden ? button({ label: 'Clear filters', kind: 'plain', small: true, onClick: () => prefs.clearFilters() }) : null,
      );
      hidden.hidden = !set.hidden;
    }
  }
  return { el, update };
}

export function openWheelSheet(ctx) {
  const list = wheelList(ctx);
  let stop = () => {};
  const sheet = openSheet({ title: 'On the wheel', content: list.el, onClose: () => stop() });
  list.update();
  stop = ctx.watch(list.update);
  return sheet;
}
