// One person's score for one visit.
import { focus, h, mount, setText } from '../dom.js';
import { placeColour, ratingInput } from '../mark.js';
import { openSheet } from '../sheet.js';
import * as P from '../parts.js';
import { aboveKeyboard, conflictChoice, freeze, oneAtATime, otherOf, saveControl, saveProblem } from './form-kit.js';
import { visitCard } from './visit-card.js';
import { reviewLater } from './went.js';
import { longDate, mergeEdit, parseSpend } from './wording.js';

const LABELS = { date: 'Date of the visit', spend: 'Cost, for both' };
const fieldsOf = (visit) => ({ date: visit.date, spend: visit.spend });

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
  let record = visit; // the version the date and the cost are based on
  let base = fieldsOf(visit);
  let clash = null;
  let sent = null; // what a save with an unknown outcome held
  const top = h('div', { class: 'edit-conflict' });
  const once = oneAtATime();

  // The form is the person's it was opened for, though the phone may change hands under it.
  const stillTheirs = () => {
    if (ctx.me() === me) return;
    const who = ctx.name(me);
    throw Object.assign(new Error(`This is ${who}’s review. Set this phone back to ${who} in Settings to save it.`), { code: 'bad_input' });
  };

  const save = saveControl(ctx, { label: 'Save review', onClick: () => submit() });
  const removeProblem = h('div');
  const form = h(
    'form',
    { class: 'form', novalidate: true, onSubmit: (event) => { event.preventDefault(); if (!save.button.disabled) submit(); } },
    top,
    h('p', { class: 'quiet review-when' }, dateText, change),
    date.el,
    rating.el,
    ratingError,
    theirs && !old ? h('p', { class: 'quiet', text: `${ctx.name(otherOf(ctx))} has scored it. Save yours to see.` }) : null,
    goBack.el,
    orderAgain.el,
    line.el,
    spend.el,
    P.button({ label: 'Later', kind: 'plain', onClick: () => sheet.requestClose('later') }),
    removeProblem,
    fromWent ? null : P.button({ label: 'Remove this visit', kind: 'problem', icon: 'remove', onClick: (event) => once(event.currentTarget, remove) }),
  );

  const release = ctx.store.hold();
  const unsubscribe = ctx.store.subscribe(() => save.paint());
  const sheet = openSheet({
    title: `How was ${place.name}?`,
    content: form,
    foot: save.el, // the score is all it needs, so Save is there from the start
    isDirty: () => !saved && !removed && JSON.stringify(mine()) !== start,
    onClose: () => {
      release();
      unsubscribe();
      leaveKeyboard();
      if (fromWent && !saved && !removed) reviewLater(ctx, visitId, fresh);
    },
  });

  const leaveKeyboard = aboveKeyboard(sheet);
  // Save is in the foot, so what stops it may be out of sight.
  const show = (node) => node.scrollIntoView({ block: 'nearest' });

  async function submit() {
    const now = mine();
    const cost = parseSpend(now.spend);
    spend.setError(cost === undefined ? 'Type the cost as a whole number.' : null);
    date.setError(now.date ? null : 'Pick a date.');
    if (!now.rating) {
      mount(ratingError, P.formError('Tap the plate to give a score.'));
      rating.focus();
      return show(ratingError);
    }
    if (cost === undefined) {
      spend.input.focus();
      return show(spend.el);
    }
    if (!now.date) {
      date.input.focus();
      return show(date.el);
    }
    // The date and the cost belong to the visit, so they are saved on it, against the version on the form.
    const held = { date: now.date, spend: cost };
    const kept = clash?.keepTheirs() ?? new Set();
    const { changes } = mergeEdit(base, held, base);
    for (const key of kept) delete changes[key];
    let refused = null;
    // The first time round, their score is uncovered here: that says it is saved.
    const reveal = !old && !!find().reviews[otherOf(ctx)];
    const ok = await save.run(async () => {
      stillTheirs();
      if (Object.keys(changes).length) {
        try {
          record = await ctx.act({ type: 'editVisit', id: visitId, rev: record.rev, changes });
        } catch (error) {
          if (error.unconfirmed) sent = held;
          if (error.code !== 'conflict' || !error.current) throw error;
          refused = error.current;
          return;
        }
        base = fieldsOf(record);
        for (const key of kept) adopt(key, base[key]);
        clash = null;
        top.replaceChildren();
      }
      stillTheirs();
      await ctx.act(
        { type: 'saveReview', visitId, rating: now.rating, line: now.line, orderAgain: now.orderAgain, goBack: now.goBack },
        reveal ? { toast: false } : undefined,
      );
    });
    if (refused) return resolve(refused, held);
    if (!ok) return;
    saved = true;
    if (reveal) {
      const after = find();
      const done = P.button({ label: 'Done', kind: 'primary', onClick: () => sheet.close() });
      sheet.setTitle(place.name);
      sheet.setFoot();
      sheet.setContent(visitCard(ctx, after, { named: false }), done);
      sheet.scroll.scrollTop = 0;
      done.focus({ preventScroll: true });
    } else sheet.close();
  }

  function adopt(key, value) {
    if (key === 'spend') spend.value = value === null ? '' : String(value);
    else {
      date.input.value = value;
      setText(dateText, `${ctx.name(me)}'s review, ${longDate(value, ctx.now())}`);
    }
  }

  // The visit was changed elsewhere first: theirs is taken for what I left alone, the rest is asked.
  function resolve(current, held) {
    const theirs = fieldsOf(current);
    // What is saved may be my own earlier try, whose answer was lost.
    if (sent && theirs.date === sent.date && theirs.spend === sent.spend) base = sent;
    const choice = conflictChoice(ctx.name(otherOf(ctx)), {
      labels: LABELS,
      base,
      mine: held,
      theirs,
      kept: clash?.keepTheirs(),
      say: (key, value) => (key === 'date' ? longDate(value, ctx.now()) : value === null ? '' : String(value)),
      adopt,
    });
    record = current;
    base = theirs;
    clash = choice;
    if (!clash) return submit();
    mount(top, clash.el);
    save.setLabel('Save this version');
    sheet.scroll.scrollTop = 0;
    focus(clash.el);
  }

  async function remove() {
    mount(removeProblem);
    const thaw = freeze(sheet.body, save.el);
    try {
      await ctx.act({ type: 'removeVisit', id: visitId, rev: find().rev });
      removed = true;
      sheet.close();
    } catch (error) {
      mount(removeProblem, P.formError(saveProblem(error)));
    } finally {
      thaw();
    }
  }

  return sheet;
}
