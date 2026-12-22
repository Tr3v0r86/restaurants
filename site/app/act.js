// ctx.act: one change to the list, then the toast that goes with it, with Undo.
import { dayInSentence, tonight } from './dates.js';

const plannedFor = (date, now) => `Planned for ${date === tonight(now) ? 'tonight' : dayInSentence(date, now)}`;
const named = (db, id) => db?.places.find((p) => p.id === id)?.name ?? 'the place';

/**
 * The message and the way back for an action, from DESIGN section 8. {} when it has neither.
 * `before` is the db as it was; `result` is what the action returned.
 */
export function toastFor(action, result, before, now) {
  const { type } = action;
  // A retry of a save whose answer was lost is answered with the record as it is now. If it has moved
  // on since this action landed, Undo would overwrite what came after.
  const moved = result?.rev > (action.rev ?? 0) + 1;
  const offer = (toast, undo) => (moved ? { toast } : { toast, undo });
  if (type === 'savePlan') {
    return offer(plannedFor(result.date, now), { type: 'editPlan', id: result.id, rev: result.rev, changes: { status: 'cancelled' } });
  }
  if (type === 'editPlan') {
    const old = before?.plans.find((p) => p.id === action.id);
    if (!old) return {};
    const back = Object.fromEntries(Object.keys(action.changes).map((key) => [key, old[key]]));
    const undo = { type: 'editPlan', id: result.id, rev: result.rev, changes: back };
    // A second tap on the same change: its Undo would only "restore" what the first had done.
    if (action.changes.status && action.changes.status === old.status) return {};
    if (action.changes.status === 'cancelled') return offer('Plan removed', undo);
    if (action.changes.status) return {};
    return result.rev === old.rev ? {} : offer(plannedFor(result.date, now), undo);
  }
  if (type === 'removePlace') return offer(`Removed ${named(before, action.id)}`, { type: 'restorePlace', id: action.id });
  if (type === 'removeVisit') return offer('Visit removed', { type: 'restoreVisit', id: action.id });
  if (type === 'saveReview') return { toast: 'Review saved' };
  return {};
}

/**
 * act(action, {toast, undo}) -> the action's result. A failure is thrown, for the form to show.
 * toast: text, a function of the result, or false. undo: an action, a list of them, a function that
 * does it (or returns actions), or false. Both default to the table above.
 */
export function createAct({ store, show, openPlace, now }) {
  async function undoWith(undo, result) {
    try {
      const made = typeof undo === 'function' ? await undo(result) : undo;
      for (const action of [made].flat()) if (action?.type) await store.dispatch(action);
    } catch (error) {
      const twin = error.code === 'duplicate' ? error.current : null;
      if (twin?.name) show(`${twin.name} is already on the list`, { action: { label: 'Open', onClick: () => openPlace(twin.id) } });
      else show(`Not undone. ${error.message}`);
    }
  }

  return async function act(action, { toast, undo } = {}) {
    const before = store.getState().db;
    const result = await store.dispatch(action);
    if (toast === false) return result;
    const usual = toastFor(action, result, before, now());
    const message = typeof toast === 'function' ? toast(result) : (toast ?? usual.toast);
    if (!message) return result;
    const back = undo === undefined ? usual.undo : undo;
    show(message, back ? { action: { label: 'Undo', onClick: () => undoWith(back, result) } } : undefined);
    return result;
  };
}
