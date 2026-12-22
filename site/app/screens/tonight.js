// The first tab: chips, tonight's plan, and the wheel.
import { h, mount } from '../dom.js';
import { createWheel } from '../wheel.js';
import { placeMark } from '../mark.js';
import { toast } from '../toast.js';
import { button, chip, emptyState, peopleButton, topBar, wheelCount } from '../parts.js';
import { directionsUrl, wheelCountLabel, wheelSet } from '../filters.js';
import { clockTime, today, tonight, upcomingPlans } from '../dates.js';
import { chipsKey, filterChipRow } from './filter-sheet.js';
import { shortlistChip } from './shortlist.js';
import { wheelList } from './wheel-sheet.js';
import { showWinner } from './winner.js';

/** "Go" until 30 minutes after the time, or until 20:30 without one; then "We went". */
export function pinnedDue(plan, now) {
  const [hour, minute] = (plan.time ?? '20:00').split(':').map(Number);
  const due = Date.parse(`${plan.date}T00:00:00+07:00`) + (hour * 60 + minute + 30) * 60_000;
  return Number(new Date(now)) >= due;
}

export function createTonight(ctx) {
  const { prefs } = ctx;
  const count = wheelCount({ text: '', onClick: () => ctx.openWheelSheet() });
  const people = peopleButton({ onClick: () => ctx.openSettings({}) });
  const chips = h('div');
  const pinned = h('div');
  const nothing = emptyState({
    title: 'Nothing to choose from yet',
    text: 'Add the places you keep talking about.',
    actions: button({ label: 'Add places', kind: 'primary', onClick: () => ctx.openAdd({}) }),
  });
  const wheel = createWheel({ onState: spinState, onResult: result });
  const el = h('div', { class: 'view view-tonight' }, topBar({ left: count, people }), chips, pinned, wheel.el, nothing);
  const list = wheelList(ctx);
  const panel = h('div', { class: 'panel-wheel' }, h('h2', { class: 'sheet-title', text: 'On the wheel' }), list.el);

  let drawn = {};
  let release = null;
  let winner = null;
  let leaving = false;

  const changed = (part, value) => {
    const key = JSON.stringify(value);
    if (drawn[part] === key) return false;
    drawn[part] = key;
    return true;
  };

  function spinState(spinning) {
    ctx.spinning = spinning;
    if (spinning) release = ctx.store.hold();
    else {
      release?.();
      release = null;
    }
  }

  function result(chosen, { oneLeft }) {
    // Leaving the tab finishes the spin without a winner screen.
    if (leaving) return;
    winner?.close('away');
    const unhold = ctx.store.hold();
    ctx.setWinner(() => winner?.close('away'));
    winner = showWinner(ctx, {
      placeId: chosen.id,
      host: el.parentNode,
      pointerY: wheel.pointerY(),
      returnFocus: wheel.hub,
      oneLeft,
      onClose: () => {
        unhold();
        winner = null;
        ctx.setWinner(null);
        wheel.resetReadout();
      },
      onNotTonight: (place) => {
        prefs.setNotTonight(place.id, true);
        toast(`${place.name} is out until tomorrow`, { action: { label: 'Undo', onClick: () => prefs.setNotTonight(place.id, false) } });
        wheel.spin();
      },
    });
  }

  function readout(set) {
    const filtersOut = set.named.length && !set.listed.length;
    const idle = clockTime(ctx.now()) < '15:00' && clockTime(ctx.now()) >= '04:00' ? 'Where next?' : 'Where tonight?';
    const clear = () => button({ label: 'Clear filters', onClick: () => prefs.clearFilters() });
    const back = (label) =>
      button({
        label,
        onClick: () => {
          const ids = set.listed.map((p) => p.id);
          prefs.setNotTonight(ids, false);
          prefs.setTicked(ids, true);
        },
      });
    let state;
    if (filtersOut) state = { title: 'Nothing matches', text: 'No place fits all of these filters.', button: clear };
    else if (!set.on.length && set.out.length === set.listed.length) state = { title: 'That was all of them', text: 'You have said not tonight to every place.', button: () => back('Bring them back') };
    else if (!set.on.length) state = { title: 'The wheel is empty', text: 'Every place has been taken off.', button: () => back(`Put all ${set.listed.length} back`) };
    else if (set.on.length === 1) state = { title: set.on[0].name, text: 'The only one left.' };
    else state = { title: idle, text: 'Push the wheel or tap Spin.' };
    const { button: make, ...words } = state;
    if (changed('readout', [words, set.on.length, set.listed.length, set.out.length])) {
      wheel.setReadout({ ...words, action: make?.() ?? null });
    }
  }

  function pin(db) {
    const now = ctx.now();
    const todays = upcomingPlans(db.plans, now)
      .filter((p) => p.date === tonight(now))
      .map((plan) => ({ plan, place: db.places.find((p) => p.id === plan.placeId && !p.removedAt) }))
      .filter((x) => x.place);
    el.classList.toggle('has-pinned', todays.length > 0);
    const first = todays[0];
    const due = first && pinnedDue(first.plan, now);
    const been = first && db.visits.some((v) => v.placeId === first.place.id && !v.removedAt);
    if (!changed('pin', [first?.plan, first?.place, todays.length, due, been])) return;
    if (!first) return void mount(pinned);
    const { plan, place } = first;
    const words = ['Tonight', plan.time, plan.booked ? 'booked' : null].filter(Boolean).join(', ');
    const more = todays.length > 1 ? `, and ${todays.length - 1} more` : '';
    mount(
      pinned,
      h(
        'div',
        { class: 'pinned' },
        h(
          'button',
          { type: 'button', class: 'pinned-main', onClick: () => ctx.openPlace(place.id) },
          placeMark({ id: place.id, keen: place.keen, been }),
          h('span', { class: 'row-text' }, h('span', { class: 'row-name', text: place.name }), h('span', { text: words + more })),
        ),
        due
          ? button({ label: 'We went', icon: 'check', small: true, onClick: () => ctx.wentTo({ placeId: place.id, planId: plan.id }) })
          : button({ label: 'Go', icon: 'directions', small: true, href: directionsUrl(place) }),
      ),
    );
  }

  function update() {
    const db = ctx.db();
    if (!db) return;
    people.update({ a: ctx.name('a'), b: ctx.name('b'), me: ctx.me() });
    const set = wheelSet(db, prefs);
    count.update(wheelCountLabel(set.on.length, set.listed.length));
    const short = shortlistChip(ctx);
    if (changed('chips', [chipsKey(ctx), short])) {
      const row = chips.firstChild;
      const scrolled = row?.scrollLeft ?? 0;
      const held = row?.contains(document.activeElement) ? [...row.children].indexOf(document.activeElement) : -1;
      mount(chips, filterChipRow(ctx, { search: true, first: [chip({ ...short, onClick: () => ctx.openShortlist() })] }));
      // Back to the start when what is on has changed, so it is in view.
      chips.firstChild.scrollLeft = row?.dataset.on === chips.firstChild.dataset.on ? scrolled : 0;
      if (held >= 0) chips.firstChild.children[held]?.focus({ preventScroll: true });
    }
    pin(db);
    const empty = !set.named.length;
    nothing.hidden = !empty;
    wheel.el.hidden = empty;
    count.hidden = empty;
    chips.hidden = empty;
    wheel.setPlaces(set.on);
    readout(set);
    list.update();
    winner?.update();
  }

  return {
    el,
    panel,
    update,
    enter() {
      leaving = false;
    },
    leave() {
      leaving = true;
      winner?.close('away');
      if (wheel.spinning) wheel.finish();
    },
    /** The Bangkok day, so a new one redraws the words. */
    day: () => today(ctx.now()),
  };
}
