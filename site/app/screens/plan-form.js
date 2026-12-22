// Plan a place, or change the plan.
import { tonight } from '../dates.js';
import { focus, h, mount, setText } from '../dom.js';
import { openSheet } from '../sheet.js';
import * as P from '../parts.js';
import { conflictChoices, otherOf, saveControl, saveProblem } from './form-kit.js';
import { dayChoices, longDate, mergeEdit, TIMES } from './wording.js';

const LABELS = { date: 'Day', time: 'Time', note: 'Note', booked: 'Booked', booker: 'Who is booking' };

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
  const save = saveControl(ctx, { label: 'Save plan', onClick: () => submit() });
  const problem = h('div');
  const removeButton = record
    ? P.button({ label: 'Remove plan', kind: 'problem', onClick: () => removePlan() })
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
    save.el,
    problem,
    removeButton,
  );

  const release = ctx.store.hold();
  const unsubscribe = ctx.store.subscribe(() => save.paint());
  const sheet = openSheet({
    title: record ? 'Change the plan' : `Plan ${place.name}`,
    content: form,
    isDirty: () => JSON.stringify(mine()) !== JSON.stringify(base),
    onClose: () => {
      release();
      unsubscribe();
    },
  });

  note.value = note.value; // a growing box can only measure itself once it is on screen

  function done() {
    sheet.close();
    ctx.openPlace(id);
  }

  async function submit() {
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
    const saved = await save.run(async () => {
      if (!record) {
        await ctx.act({ type: 'savePlan', id: newId, placeId: id, ...now });
        return;
      }
      try {
        await ctx.act({ type: 'editPlan', id: record.id, rev: record.rev, changes });
      } catch (error) {
        if (error.code !== 'conflict' || !error.current) throw error;
        refused = error.current;
      }
    });
    if (refused) return resolve(refused, now);
    if (saved) done();
  }

  function resolve(current, now) {
    const theirs = pick(current);
    const { clashes } = mergeEdit(base, now, theirs);
    // What I left alone takes its new value.
    if (now.date === base.date) {
      days.value = offered(theirs.date) ? theirs.date : null;
      other.value = offered(theirs.date) ? '' : theirs.date;
    }
    if (now.time === base.time) {
      chips.value = TIMES.includes(theirs.time) ? theirs.time : null;
      clock.value = theirs.time && !TIMES.includes(theirs.time) ? theirs.time : '';
    }
    if (now.note === base.note) note.value = theirs.note ?? '';
    if (now.booked === base.booked) booked.input.checked = theirs.booked;
    if (now.booker === base.booker) booker.value = theirs.booker ?? 'none';
    setText(legend, who());
    record = current;
    base = theirs;
    changedDay();
    if (!clashes.length) {
      clash = null;
      return submit();
    }
    const say = (key, value) => {
      if (key === 'date') return longDate(value, ctx.now());
      if (key === 'booked') return value ? 'Yes' : 'No';
      if (key === 'booker') return value ? ctx.name(value) : 'No one';
      return value ?? '';
    };
    clash = conflictChoices(
      ctx.name(otherOf(ctx)),
      clashes.map((key) => ({ key, label: LABELS[key], mine: say(key, now[key]), theirs: say(key, theirs[key]) })),
    );
    mount(top, clash.el);
    save.setLabel('Save this version');
    sheet.scroll.scrollTop = 0;
    focus(clash.el);
  }

  async function removePlan() {
    const current = ctx.db().plans.find((p) => p.id === record.id);
    mount(problem);
    try {
      await ctx.act({ type: 'editPlan', id: current.id, rev: current.rev, changes: { status: 'cancelled' } });
      done();
    } catch (error) {
      mount(problem, P.formError(saveProblem(error)));
    }
  }

  return sheet;
}
