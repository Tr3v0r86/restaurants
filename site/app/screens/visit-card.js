// One visit with both reviews, fork left and spoon right. Used in Been and in the place sheet.
import { formatDate } from '../dates.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { placeColour, placeMark, ratingBadge } from '../mark.js';
import * as P from '../parts.js';
import { ordinal, verdict, visitNumber } from '../stats.js';
import { keyed } from './form-kit.js';
import { baht, longDate } from './wording.js';

const GO_BACK = { yes: 'Would go back', maybe: 'Might go back', no: 'Would not go back' };

function column(ctx, visit, person, covered) {
  const review = visit.reviews[person];
  const mine = person === ctx.me();
  const name = ctx.name(person);
  const edit =
    mine && review
      ? keyed(
          P.iconButton({ icon: 'edit', size: 20, label: `Edit your review of ${longDate(visit.date, ctx.now())}`, onClick: () => ctx.openReview(visit.id) }),
          `edit-${visit.id}`,
        )
      : null;
  let body;
  if (!review && mine) body = [keyed(P.button({ label: 'Add yours', small: true, onClick: () => ctx.openReview(visit.id) }), `add-${visit.id}`)];
  else if (!review) body = [h('p', { class: 'quiet', text: `Waiting for ${name}` })];
  else if (!mine && covered) body = [h('p', { class: 'quiet', text: 'Scored. Add yours to see.' })];
  else {
    body = [
      review.line ? h('p', { text: review.line }) : null,
      review.orderAgain ? h('p', { text: `Order again: ${review.orderAgain}` }) : null,
      review.goBack ? h('p', { class: 'small', text: GO_BACK[review.goBack] }) : null,
      edit,
    ];
  }
  const shown = review && (mine || !covered);
  return h(
    'div',
    { class: 'visit-col' },
    h(
      'p',
      { class: 'visit-who' },
      h('span', null, icon(person === 'a' ? 'fork' : 'spoon', { size: 20 }), h('span', { text: name })),
      shown ? h('span', null, h('span', { class: 'vh', text: ', score ' }), ratingBadge({ value: review.rating, colour: placeColour(visit.placeId) })) : null,
    ),
    body,
  );
}

/** named puts the place's name and mark at the top, as in Been. */
export function visitCard(ctx, visit, { named = true, nth = false } = {}) {
  const db = ctx.db();
  const place = db.places.find((p) => p.id === visit.placeId);
  const covered = !visit.reviews[ctx.me()];
  const number = nth ? visitNumber(db, visit) : 1;
  const date = [
    named ? formatDate(visit.date, ctx.now()) : longDate(visit.date, ctx.now()),
    visit.spend === null ? null : baht(visit.spend),
    number > 1 ? `${ordinal(number)} visit` : null,
  ]
    .filter(Boolean)
    .join(', ');
  const head = named
    ? keyed(
        h(
          'button',
          { type: 'button', class: 'visit-head', onClick: () => ctx.openPlace(place.id) },
          placeMark({ id: place.id, been: true }),
          h('span', { class: 'row-text' }, h('span', { class: 'row-name', text: place.name }), h('span', { class: 'visit-date', text: date })),
        ),
        `visit-${visit.id}`,
      )
    : h('p', { class: 'strong tabular', text: date });
  const seen = covered ? null : verdict(visit);
  return h(
    'article',
    { class: 'visit' },
    head,
    h('div', { class: 'visit-cols' }, column(ctx, visit, 'a', covered), column(ctx, visit, 'b', covered)),
    seen ? h('p', { class: 'verdict', text: seen === 'loved' ? 'You both loved it' : 'You disagree on this one' }) : null,
  );
}
