// One person's score for one visit.
import { h, mount, setText } from '../dom.js';
import { placeColour, ratingInput } from '../mark.js';
import { openSheet } from '../sheet.js';
import * as P from '../parts.js';
import { otherOf, saveControl, saveProblem } from './form-kit.js';
import { visitCard } from './visit-card.js';
import { reviewLater } from './went.js';
import { longDate, parseSpend } from './wording.js';

/** openReview(ctx, visitId). fromWent: closing without saving says it can be done later. */
export async function openReview(ctx, args, { fromWent = false, fresh = false } = {}) {
  const visitId = typeof args === 'string' ? args : args?.visitId ?? args?.id;
  if (!fromWent && !(await ctx.askNames())) return null;
  const find = () => ctx.db().visits.find((v) => v.id === visitId);
  const visit = find();
  if (!visit || visit.removedAt) return null;
  const place = ctx.db().places.find((p) => p.id === visit.placeId);
  const me = ctx.me();
  const old = visit.reviews[me];
  const theirs = visit.reviews[otherOf(ctx)];

  const rating = ratingInput({ value: old?.rating ?? null, colour: placeColour(place.id), onChange: () => ratingError.replaceChildren() });
  const ratingError = h('div', { class: 'rating-problem' });
  const goBack = P.choiceRow({
    legend: 'Go back? (optional)',
    options: [{ value: 'yes', label: 'Yes' }, { value: 'maybe', label: 'Maybe' }, { value: 'no', label: 'No' }],
    value: old?.goBack ?? null,
    clearable: true,
  });
  const orderAgain = P.field({ label: 'What do we order again?', optional: true, value: old?.orderAgain ?? '', maxLength: 200 });
  const line = P.field({ label: 'Anything to remember?', optional: true, value: old?.line ?? '', maxLength: 200 });
  const spend = P.field({
    label: 'What did it cost, for both?',
    optional: true,
    prefix: '฿',
    value: visit.spend === null ? '' : String(visit.spend),
    attrs: { inputmode: 'numeric', autocomplete: 'off' },
  });

  const dateText = h('span', { text: `${ctx.name(me)}'s review, ${longDate(visit.date, ctx.now())}` });
  const date = P.field({
    label: 'Date of the visit',
    type: 'date',
    value: visit.date,
    onInput: (value) => value && setText(dateText, `${ctx.name(me)}'s review, ${longDate(value, ctx.now())}`),
  });
  date.el.hidden = true;
  const change = P.button({
    label: 'Change date',
    kind: 'plain',
    small: true,
    onClick: () => {
      date.el.hidden = false;
      change.hidden = true;
      date.input.focus();
    },
  });

  const mine = () => ({
    rating: rating.value,
    goBack: goBack.value,
    orderAgain: orderAgain.value.trim(),
    line: line.value.trim(),
    spend: spend.value.trim(),
    date: date.value,
  });
  const start = JSON.stringify(mine());
  let saved = false;
  let removed = false;

  const save = saveControl(ctx, { label: 'Save review', onClick: () => submit() });
  const removeProblem = h('div');
  const form = h(
    'form',
    { class: 'form', novalidate: true, onSubmit: (event) => { event.preventDefault(); if (!save.button.disabled) submit(); } },
    h('p', { class: 'quiet review-when' }, dateText, change),
    date.el,
    rating.el,
    ratingError,
    theirs && !old ? h('p', { class: 'quiet', text: `${ctx.name(otherOf(ctx))} has scored it. Save yours to see.` }) : null,
    goBack.el,
    orderAgain.el,
    line.el,
    spend.el,
    save.el,
    P.button({ label: 'Later', kind: 'plain', onClick: () => sheet.requestClose('later') }),
    removeProblem,
    fromWent ? null : P.button({ label: 'Remove this visit', kind: 'problem', icon: 'remove', onClick: () => remove() }),
  );

  const release = ctx.store.hold();
  const unsubscribe = ctx.store.subscribe(() => save.paint());
  const sheet = openSheet({
    title: `How was ${place.name}?`,
    content: form,
    isDirty: () => !saved && !removed && JSON.stringify(mine()) !== start,
    onClose: () => {
      release();
      unsubscribe();
      if (fromWent && !saved && !removed) reviewLater(ctx, visitId, fresh);
    },
  });

  // The date and the cost belong to the visit, so they are saved on it, against its latest version.
  async function saveVisitFields(changes) {
    try {
      await ctx.act({ type: 'editVisit', id: visitId, rev: find().rev, changes });
    } catch (error) {
      if (error.code !== 'conflict' || !error.current) throw error;
      await ctx.act({ type: 'editVisit', id: visitId, rev: error.current.rev, changes });
    }
  }

  async function submit() {
    const now = mine();
    const cost = parseSpend(now.spend);
    spend.setError(cost === undefined ? 'Type the cost as a whole number.' : null);
    date.setError(now.date ? null : 'Pick a date.');
    if (!now.rating) {
      mount(ratingError, P.formError('Tap the plate to give a score.'));
      return rating.focus();
    }
    if (cost === undefined) return spend.input.focus();
    if (!now.date) return date.input.focus();
    const changes = {};
    if (now.date !== visit.date) changes.date = now.date;
    if (now.spend !== (visit.spend === null ? '' : String(visit.spend))) changes.spend = cost;
    // The first time round, their score is uncovered here: that says it is saved.
    const reveal = !old && !!find().reviews[otherOf(ctx)];
    const ok = await save.run(async () => {
      if (Object.keys(changes).length) await saveVisitFields(changes);
      await ctx.act(
        { type: 'saveReview', visitId, rating: now.rating, line: now.line, orderAgain: now.orderAgain, goBack: now.goBack },
        reveal ? { toast: false } : undefined,
      );
    });
    if (!ok) return;
    saved = true;
    if (reveal) {
      const after = find();
      const done = P.button({ label: 'Done', kind: 'primary', onClick: () => sheet.close() });
      sheet.setTitle(place.name);
      sheet.setContent(visitCard(ctx, after, { named: false }), done);
      sheet.scroll.scrollTop = 0;
      done.focus({ preventScroll: true });
    } else sheet.close();
  }

  async function remove() {
    mount(removeProblem);
    try {
      await ctx.act({ type: 'removeVisit', id: visitId, rev: find().rev });
      removed = true;
      sheet.close();
    } catch (error) {
      mount(removeProblem, P.formError(saveProblem(error)));
    }
  }

  return sheet;
}
