// The Been tab: scores still to give, a few numbers, and the history by month.
import { formatMonth, today } from '../dates.js';
import { h, mount } from '../dom.js';
import { placeMark } from '../mark.js';
import * as P from '../parts.js';
import { history, score, stats, waitingForReview } from '../stats.js';
import { keyed, redraw } from './form-kit.js';
import { peopleTopBar } from './tab-top.js';
import { visitCard } from './visit-card.js';
import { baht, shortDate } from './wording.js';

export function createBeen(ctx) {
  const top = peopleTopBar(ctx, 'Been');
  const body = h('div', { class: 'tab-body' });
  const el = h('div', { class: 'view view-been' }, top.el, body);
  // The numbers move to the side panel when the page has one (main.js may place this there).
  const rest = h('div', { class: 'been-rest' });
  let last;

  const placeOf = (id) => ctx.db().places.find((p) => p.id === id);

  function waiting(visit) {
    const place = placeOf(visit.placeId);
    return h(
      'li',
      { class: 'row' },
      keyed(
        h(
          'button',
          { type: 'button', class: 'row-main', onClick: () => ctx.openPlace(place.id) },
          h('span', { class: 'row-mark' }, placeMark({ id: place.id, been: true })),
          h('span', { class: 'row-text' }, h('span', { class: 'row-name', text: place.name }), h('span', { class: 'row-meta', text: shortDate(visit.date, ctx.now()) })),
        ),
        `wait-${visit.id}`,
      ),
      keyed(P.button({ label: 'Add yours', small: true, class: 'row-button', onClick: () => ctx.openReview(visit.id) }), `score-${visit.id}`),
    );
  }

  function numbers(db) {
    const s = stats(db, ctx.now());
    const open = (id) => () => ctx.openPlace(id);
    return P.statList([
      { label: 'Places tried', value: s.tried },
      { label: 'This year', value: s.thisYear },
      { label: 'Average spend, for two', value: s.spend === null ? null : baht(s.spend) },
      { label: 'Top rated', value: s.top && `${s.top.name}, ${score(s.top.average)}`, onClick: s.top && open(s.top.placeId) },
      { label: 'Where you go most', value: s.area && `${s.area.area}, ${s.area.count}` },
      { label: 'Where you disagree most', value: s.apart && `${s.apart.name}, ${s.apart.a} and ${s.apart.b}`, onClick: s.apart && open(s.apart.placeId) },
    ]);
  }

  function draw() {
    const db = ctx.db();
    const months = history(db);
    if (!months.length) {
      mount(rest);
      redraw(
        body,
        P.emptyState({
          mark: placeMark({ id: 'empty', colour: 0, been: true, size: 112 }),
          title: 'Nowhere yet',
          text: 'Places move here once you have been.',
          actions: keyed(P.button({ label: 'See your plans', onClick: () => ctx.go('plans') }), 'plans'),
        }),
      );
      return;
    }
    const todo = waitingForReview(db, ctx.me());
    const figures = h('section', { class: 'been-stats', 'aria-label': 'Numbers' }, numbers(db));
    mount(rest, numbers(db));
    redraw(
      body,
      todo.length ? h('section', null, h('h2', { class: 'head list-head', text: 'Waiting for your score' }), P.rowList(todo.map(waiting))) : null,
      figures,
      h(
        'div',
        { class: 'history' },
        months.map((month) =>
          h(
            'section',
            null,
            h('h2', { class: 'month', text: formatMonth(`${month.month}-01`) }),
            month.visits.map((visit) => visitCard(ctx, visit, { nth: true })),
          ),
        ),
      ),
    );
  }

  function update() {
    top.update();
    const db = ctx.db();
    if (!db) return;
    const next = JSON.stringify([db.visits, db.places, db.people, ctx.me(), today(ctx.now())]);
    if (next === last) return;
    last = next;
    draw();
  }

  update();
  return { el, rest, update, enter: update };
}
