// The Plans tab: what needs an answer, then what is coming up.
import { today, tonight } from '../dates.js';
import { directionsUrl } from '../filters.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { placeMark } from '../mark.js';
import * as P from '../parts.js';
import { needsAnswer, upcomingByDay } from '../stats.js';
import { keyed, oneAtATime, redraw, tap } from './form-kit.js';
import { peopleTopBar } from './tab-top.js';
import { bookingLine, dayHeading, longDate } from './wording.js';

export function createPlans(ctx) {
  const top = peopleTopBar(ctx, 'Plans');
  const body = h('div', { class: 'tab-body' });
  const el = h('div', { class: 'view view-plans' }, top.el, body);
  let last;
  let timer;

  const placeOf = (plan) => ctx.db().places.find((p) => p.id === plan.placeId);

  // One at a time: the list moves up under the finger, so a second tap would answer for the next plan.
  const once = oneAtATime();
  const fellThrough = (node, plan) =>
    once(node, () => tap(ctx, { type: 'editPlan', id: plan.id, rev: plan.rev, changes: { status: 'cancelled' } }, { toast: 'Marked as fell through' }));

  function asking(plan, first) {
    const place = placeOf(plan);
    const yes = () => ctx.wentTo({ placeId: place.id, planId: plan.id });
    return h(
      'div',
      { class: 'needs-answer' },
      h('h2', { class: 'row-name', text: `Did you go to ${place.name}?` }),
      h('p', { class: 'quiet', text: longDate(plan.date, ctx.now()) }),
      P.buttonRow(
        keyed(P.button({ label: 'Yes, we went', kind: first ? 'primary' : 'secondary', onClick: yes }), `yes-${plan.id}`),
        keyed(P.button({ label: 'No, it fell through', onClick: (event) => fellThrough(event.currentTarget, plan) }), `no-${plan.id}`),
      ),
    );
  }

  function row(plan) {
    const place = placeOf(plan);
    const where = plan.time ? [plan.time, place.area].filter(Boolean).join(', ') : ['Any time', place.area].filter(Boolean).join(', ');
    return h(
      'li',
      { class: 'row' },
      keyed(
        h(
          'button',
          { type: 'button', class: 'row-main', onClick: () => ctx.openPlace({ id: place.id, planId: plan.id }) },
          h('span', { class: 'row-mark' }, placeMark({ id: place.id, keen: place.keen, been: ctx.db().visits.some((v) => v.placeId === place.id && !v.removedAt) })),
          h(
            'span',
            { class: 'row-text' },
            h('span', { class: 'row-name', text: place.name }),
            h('span', { class: 'row-meta tabular', text: where }),
            h('span', { class: 'row-status', text: bookingLine(plan, (p) => ctx.name(p)) }),
          ),
        ),
        `plan-${plan.id}`,
      ),
      keyed(
        h(
          'a',
          { class: 'icon-button', href: directionsUrl(place), target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Directions to ${place.name}` },
          icon('directions'),
        ),
        `go-${plan.id}`,
      ),
    );
  }

  function draw() {
    const db = ctx.db();
    const asks = needsAnswer(db.plans, ctx.now());
    const days = upcomingByDay(db.plans, ctx.now());
    if (!asks.length && !days.length) {
      redraw(
        body,
        P.emptyState({
          title: 'Nothing planned',
          text: 'Spin the wheel or pick a place.',
          actions: [
            keyed(P.button({ label: 'Go to the wheel', kind: 'primary', onClick: () => ctx.go('tonight') }), 'wheel'),
            keyed(P.button({ label: 'See places', onClick: () => ctx.go('places') }), 'places'),
          ],
        }),
      );
      return;
    }
    redraw(
      body,
      asks.length ? h('section', { 'aria-label': 'Needs an answer' }, asks.map((plan, i) => asking(plan, i === 0))) : null,
      days.map((day) =>
        h('section', null, h('h2', { class: 'month', text: dayHeading(day.date, ctx.now()) }), P.rowList(day.plans.map(row))),
      ),
    );
  }

  function update() {
    top.update();
    const db = ctx.db();
    if (!db) return;
    const next = JSON.stringify([
      db.plans, db.places, db.people, ctx.me(), today(ctx.now()), tonight(ctx.now()),
      needsAnswer(db.plans, ctx.now()).map((p) => p.id),
    ]);
    if (next === last) return;
    last = next;
    draw();
  }

  update();
  return {
    el,
    update,
    enter() {
      update();
      clearInterval(timer);
      timer = setInterval(update, 60_000);
    },
    leave: () => clearInterval(timer),
  };
}
