// Plan a place, or change the plan.
import { toastFor } from '../act.js';
import { tonight } from '../dates.js';
import { focus, h, mount, setText } from '../dom.js';
import { openSheet } from '../sheet.js';
import * as P from '../parts.js';
import { aboveKeyboard, conflictChoice, freeze, oneAtATime, otherOf, saveControl, saveProblem } from './form-kit.js';
import { dayChoices, longDate, mergeEdit, TIMES } from './wording.js';

const LABELS = { date: 'Day', time: 'Time', note: 'Note', booked: 'Booked', booker: 'Who is booking' };
const CANCELLED = 'This plan was cancelled, so your changes were not saved.';
const HAPPENED = 'This dinner has already happened, so the plan was not changed.';
const same = (a, b) => Object.keys(LABELS).every((key) => a[key] === b[key]);

/** openPlan(ctx, {placeId, planId, date}) */
export function openPlan(ctx, { placeId, planId, date } = {}) {
  let record = planId ? ctx.db().plans.find((p) => p.id === planId) : null;
  const id = record?.placeId ?? placeId;
  const place = ctx.db().places.find((p) => p.id === id);
  if (!place) return null;

  const pick = (plan) => ({ date: plan.date, time: plan.time, note: plan.note, booked: plan.booked, booker: plan.booker });
  let base = record ? pick(record) : { date: date ?? tonight(ctx.now()), time: null, note: null, booked: false, booker: null };

  const choices = dayChoices(ctx.now());
  const offered = (value) => choices.some((c) => c.value === value);
  const days = P.choiceRow({
    legend: 'Day',
    options: choices,
    value: base.date,
    onChange: () => {
      other.value = '';
      changedDay();
    },
  });
  // Four days are two rows of two, not three and one stretched across.
  if (choices.length === 4) for (const choice of days.el.querySelectorAll('.choice')) choice.style.flexBasis = '40%';
  const other = P.field({
    label: 'Another day',
    type: 'date',
    value: offered(base.date) ? '' : base.date,
    attrs: { min: tonight(ctx.now()) },
    onInput: (value) => {
      days.value = value ? (offered(value) ? value : null) : choices[0].value;
      changedDay();
    },
  });
  const chips = P.chipGroup({
    legend: 'Time (optional)',
    options: TIMES,
    value: base.time,
    onChange: () => (clock.value = ''),
  });
  const clock = P.field({
    label: 'Another time',
    type: 'time',
    value: base.time && !TIMES.includes(base.time) ? base.time : '',
    onInput: (value) => (chips.value = TIMES.includes(value) ? value : null),
  });
  const who = () => (booked.input.checked ? 'Who booked?' : 'Who is booking?');
  const booked = P.checkbox({ label: 'Booked', checked: base.booked, onChange: () => setText(legend, who()) });
  const booker = P.choiceRow({
    legend: 'Who is booking?',
    options: [
      { value: 'a', label: ctx.name('a') },
      { value: 'b', label: ctx.name('b') },
      { value: 'none', label: 'No one' },
    ],
    value: base.booker ?? 'none',
  });
  const legend = booker.el.querySelector('legend');
  setText(legend, who());
  const note = P.field({ label: 'Note', optional: true, multiline: true, value: base.note ?? '', maxLength: 1000, placeholder: 'Table outside, bring cash' });
  const sameDay = h('p', { class: 'quiet' });

  const chosenDate = () => other.value || days.value || choices[0].value;
  const mine = () => ({
    date: chosenDate(),
    time: clock.value || chips.value || null,
    note: note.value.trim() || null,
    booked: booked.input.checked,
    booker: booker.value === 'none' ? null : booker.value,
  });

  function changedDay() {
    other.setError(null);
    const day = chosenDate();
    const db = ctx.db();
    const names = db.plans
      .filter((p) => p.status === 'planned' && p.date === day && p.id !== record?.id && p.placeId !== id)
      .map((p) => db.places.find((x) => x.id === p.placeId)?.name)
      .filter(Boolean);
    setText(sameDay, names.length ? `You also have ${names.join(' and ')} that day.` : '');
    sameDay.hidden = !names.length;
  }
  changedDay();

  const newId = crypto.randomUUID(); // one per form, so pressing Save again cannot plan twice
  const top = h('div', { class: 'edit-conflict' });
  let clash = null;
  let sent = null; // what a save with an unknown outcome held
  let ended = false; // cancelled or gone to elsewhere: there is nothing left to edit
  const once = oneAtATime();
  const save = saveControl(ctx, { label: 'Save plan', onClick: () => submit() });
  const problem = h('div');
  const removeButton = record
    ? P.button({ label: 'Remove plan', kind: 'problem', onClick: (event) => once(event.currentTarget, removePlan) })
    : null;

  const form = h(
    'form',
    { class: 'form', novalidate: true, onSubmit: (event) => { event.preventDefault(); if (!save.button.disabled) submit(); } },
    top,
    days.el,
    other.el,
    chips.el,
    clock.el,
    booked.el,
    booker.el,
    note.el,
    sameDay,
    problem,
    removeButton,
  );

  const release = ctx.store.hold();
  const unsubscribe = ctx.store.subscribe(() => save.paint());
  const sheet = openSheet({
    title: record ? 'Change the plan' : `Plan ${place.name}`,
    content: form,
    foot: save.el, // always in reach, with what went wrong just above it
    isDirty: () => !ended && JSON.stringify(mine()) !== JSON.stringify(base),
    onClose: () => {
      release();
      unsubscribe();
      leaveKeyboard();
    },
  });

  const leaveKeyboard = aboveKeyboard(sheet);

  note.value = note.value; // a growing box can only measure itself once it is on screen

  function done() {
    sheet.close();
    ctx.openPlace(id);
  }

  function stop(plan) {
    ended = true;
    clash = null;
    mount(top, P.formError(plan.status === 'went' ? HAPPENED : CANCELLED));
    save.block(true);
    if (removeButton) removeButton.hidden = true;
    sheet.scroll.scrollTop = 0;
  }

  async function submit() {
    if (ended) return;
    const now = mine();
    if (now.date < tonight(ctx.now()) && now.date !== record?.date) {
      other.setError('That day has passed. Use We went instead.');
      return focus(other.input, { preventScroll: false });
    }
    let refused = null;
    let changes = null;
    if (record) {
      changes = mergeEdit(base, now, base).changes;
      for (const key of clash?.keepTheirs() ?? []) delete changes[key];
      if (!Object.keys(changes).length) return done();
    }
    // Nothing is called planned while something is still to be sorted out.
    const planned = (after) => after.status === 'planned' && toastFor({ type: 'savePlan' }, after, null, ctx.now()).toast;
    const saved = await save.run(async () => {
      try {
        if (record) {
          const { rev } = record;
          const after = await ctx.act(
            { type: 'editPlan', id: record.id, rev, changes },
            { toast: (result) => result.rev !== rev && planned(result) },
          );
          if (after.status !== 'planned') refused = after;
          return;
        }
        // After a lost answer this may be the earlier try, landed: the form's changes are then an edit of it.
        const after = await ctx.act(
          { type: 'savePlan', id: newId, placeId: id, ...now },
          { toast: (result) => (!sent || same(pick(result), now)) && planned(result) },
        );
        if (after.status !== 'planned' || (sent && !same(pick(after), now))) refused = after;
      } catch (error) {
        if (error.unconfirmed) sent = now;
        if (error.code !== 'conflict' || !error.current) throw error;
        refused = error.current;
      }
    });
    if (refused) return resolve(refused, now);
    if (saved) done();
  }

  function adopt(key, value) {
    if (key === 'date') {
      days.value = offered(value) ? value : null;
      other.value = offered(value) ? '' : value;
    } else if (key === 'time') {
      chips.value = TIMES.includes(value) ? value : null;
      clock.value = value && !TIMES.includes(value) ? value : '';
    } else if (key === 'note') note.value = value ?? '';
    else if (key === 'booked') booked.input.checked = value;
    else booker.value = value ?? 'none';
  }

  function resolve(current, now) {
    if (current.status !== 'planned') return stop(current);
    const theirs = pick(current);
    // My own earlier try, whose answer was lost, is what I have changed since.
    if (sent && (!record || same(theirs, sent))) base = sent;
    const say = (key, value) => {
      if (key === 'date') return longDate(value, ctx.now());
      if (key === 'booked') return value ? 'Yes' : 'No';
      if (key === 'booker') return value ? ctx.name(value) : 'No one';
      return value ?? '';
    };
    const choice = conflictChoice(ctx.name(otherOf(ctx)), {
      labels: LABELS, base, mine: now, theirs, kept: clash?.keepTheirs(), say, adopt,
    });
    setText(legend, who());
    record = current;
    base = theirs;
    changedDay();
    clash = choice;
    if (!clash) return submit();
    mount(top, clash.el);
    save.setLabel('Save this version');
    sheet.scroll.scrollTop = 0;
    focus(clash.el);
  }

  async function removePlan() {
    const current = ctx.db().plans.find((p) => p.id === record.id);
    mount(problem);
    const thaw = freeze(sheet.body, save.el);
    try {
      await ctx.act({ type: 'editPlan', id: current.id, rev: current.rev, changes: { status: 'cancelled' } });
      done();
    } catch (error) {
      const saved = ctx.db().plans.find((p) => p.id === record.id);
      if (saved && saved.status !== 'planned') return stop(saved);
      mount(problem, P.formError(saveProblem(error)));
    } finally {
      thaw();
    }
  }

  return sheet;
}
