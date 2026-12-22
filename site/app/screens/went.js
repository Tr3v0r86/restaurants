// "We went": save the visit, lay the fork and spoon together, then ask for the review.
import { tonight } from '../dates.js';
import { announce, h, mount } from '../dom.js';
import { finishMark, plateClass } from '../mark.js';
import { openSheet } from '../sheet.js';
import { toast } from '../toast.js';
import * as P from '../parts.js';
import { saveProblem, tap } from './form-kit.js';
import { openReview } from './review.js';

let going = false;

/** Says the visit is saved and can wait; Undo takes it back. undo is false when we did not make it. */
export function reviewLater(ctx, visitId, undo) {
  // Only the visit as it was made: a later edit or a score is not Undo's to take away.
  const untouched = () => {
    const visit = ctx.db().visits.find((v) => v.id === visitId);
    return visit?.rev === 1 && !visit.reviews.a && !visit.reviews.b;
  };
  const action = undo && untouched()
    ? {
        label: 'Undo',
        onClick: () =>
          untouched() ? tap(ctx, { type: 'removeVisit', id: visitId, rev: 1 }, { toast: false }) : toast('Not undone. The visit has changed.'),
      }
    : undefined;
  toast('Saved. You can review it later', { action });
}

/** wentTo(ctx, {placeId, planId}) */
export async function wentTo(ctx, { placeId, planId } = {}) {
  const db = ctx.db();
  const place = db.places.find((p) => p.id === placeId);
  if (!place || going) return;
  going = true;

  const today = tonight(ctx.now());
  // A plan for a later day stays: going today is another dinner. One whose time has passed is not later,
  // even in the small hours, when "tonight" still means yesterday.
  const started = (p) => p.date <= today || (p.time !== null && Date.parse(`${p.date}T${p.time}:00+07:00`) <= new Date(ctx.now()).getTime());
  const plan = db.plans.find((p) => p.id === planId && started(p));
  // Answering a plan sends no date: the other phone may have corrected the visit's.
  const action = { type: 'saveVisit', id: crypto.randomUUID(), placeId, planId: plan?.id ?? null, ...(!plan && { date: today }) };

  const drawing = finishMark({ id: placeId });
  const problem = h('div', { class: 'stack' });
  let closed = false;
  let visit = null;
  // The visit has this action's id only when the action made it: the other phone's visit is not ours to undo.
  const made = () => visit.id === action.id;
  const release = ctx.store.hold();
  const sheet = openSheet({
    label: `We went to ${place.name}`,
    className: 'sheet-finish',
    content: [drawing.el, problem],
    onClose: (reason) => {
      closed = true;
      going = false;
      release();
      // Closed by hand after the save: the review can wait.
      if (visit && reason !== 'done') reviewLater(ctx, visit.id, made());
    },
  });
  sheet.el.classList.add('on-plate', plateClass(placeId));
  sheet.el.addEventListener('click', (event) => {
    if (!event.target.closest('button')) drawing.skip();
  });

  async function attempt() {
    mount(problem);
    const played = drawing.play();
    try {
      visit = await ctx.act(action);
    } catch (error) {
      if (closed) return toast(saveProblem(error));
      drawing.part();
      mount(problem, P.formError(saveProblem(error)), P.button({ label: 'Try again', kind: 'primary', onClick: attempt }));
      return;
    }
    await played;
    if (closed) return reviewLater(ctx, visit.id, made());
    announce('Saved');
    const named = await ctx.askNames();
    if (closed) return;
    const fresh = made();
    sheet.close();
    if (named) openReview(ctx, visit.id, { fromWent: true, fresh });
    else reviewLater(ctx, visit.id, fresh);
  }

  attempt();
}
